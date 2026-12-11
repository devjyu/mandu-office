import { after } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { LlmApiError, type LlmMessage } from "@/lib/llm";
import { resolveChatAttachments, type AttachmentMeta } from "@/lib/chat-attachments";
import { insertLlmUsage, insertMessage, type LlmUsageRow } from "@/lib/supabase";
import {
  DEFAULT_ROOM,
  ROOMS,
  isRoomId,
  resolveAgentForMessage,
  roomForAgent,
  type AgentId,
  type ChatMessage,
  type DelegationTrace,
  type RoomId,
} from "@/lib/chat";
import { collectTraces, createDelegationContext } from "@/lib/delegation";
import { loadUserContext } from "@/agents/context";
import { buildPartialReply, runAgent, type UsageSink } from "@/agents/runtime";

export const maxDuration = 300;

// 비용·속도 최적화를 위해 모델 API에는 최근 20개 메시지만 전달한다.
const MAX_HISTORY = 20;
const MAX_MESSAGE_LENGTH = 20_000;

function parseMessages(body: unknown): ChatMessage[] | null {
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages)) return null;

  const valid = messages.every(
    (m) =>
      (m?.role === "user" || m?.role === "assistant") &&
      typeof m.content === "string" &&
      m.content.trim().length > 0 &&
      m.content.length <= MAX_MESSAGE_LENGTH,
  );
  if (!valid || messages.at(-1)?.role !== "user") return null;

  const recent = (messages as ChatMessage[]).slice(-MAX_HISTORY);
  // 대화는 user 메시지로 시작해야 한다.
  return recent
    .slice(recent.findIndex((m) => m.role === "user"))
    .map(({ role, content }) => ({ role, content }));
}

/** 요청 body의 room을 읽는다. 생략하면 총괄방(general), 잘못된 값이면 null. */
function parseRoom(body: unknown): RoomId | null {
  const room = (body as { room?: unknown } | null)?.room;
  if (room === undefined) return DEFAULT_ROOM;
  return isRoomId(room) ? room : null;
}

/** DB에 저장할 사용자 메시지. 첨부는 원본 대신 메타데이터만 저장한다. */
interface UserEntry {
  content: string;
  createdAt: string;
  attachmentsMeta: AttachmentMeta[];
}

/**
 * 사용자 메시지와 AI 응답을 messages 테이블에 각각 INSERT한다.
 * 첨부가 있으면 사용자 행에 attachments_meta로, 위임 내역이 있으면 AI 응답 행에 delegations로 함께 저장한다.
 * 위임 내역은 질문받은 에이전트의 방에도 대화로 남긴다(saveDelegatedExchanges).
 * 저장 실패가 이미 만들어진 응답(예: 생성된 PR URL)을 가리지 않도록 로그만 남긴다.
 */
async function saveExchange(
  user: UserEntry,
  reply: string,
  agent: AgentId,
  room: RoomId,
  delegations?: DelegationTrace[],
): Promise<void> {
  let replyId: string | null;
  try {
    // 순서가 뒤바뀌지 않도록 사용자 메시지를 먼저 저장한다.
    await insertMessage({
      role: "user",
      agent: null,
      content: user.content,
      room,
      created_at: user.createdAt,
      // 첨부가 없으면 컬럼을 보내지 않는다. (attachments_meta 마이그레이션 전 DB와 호환)
      ...(user.attachmentsMeta.length > 0 ? { attachments_meta: user.attachmentsMeta } : {}),
    });
    replyId = await insertMessage({
      role: "assistant",
      agent,
      content: reply,
      room,
      ...(delegations ? { delegations } : {}),
    });
  } catch (error) {
    console.error("[api/chat] 대화 저장 실패", error);
    return;
  }
  if (delegations) await saveDelegatedExchanges(delegations, agent, room, replyId);
}

/**
 * 성공한 위임마다 질문받은 에이전트의 방에 (물어본 에이전트의 질문, 그 에이전트의 답) 두 행을 저장한다.
 * 그래서 만두방에는 위임 카드만 남고, 전체 대화는 호두방 같은 그 에이전트의 방에 쌓여 거기서 이어서 물을 수 있다.
 * - 질문 행은 role 'user', agent = 물어본 에이전트(사용자가 보낸 행은 agent가 null이라 구분된다).
 * - 두 행 모두 parent_id로 원래 방의 답변 행을 가리킨다.
 * - 만두가 질문받은 경우(전문 에이전트 → 만두)와 같은 방 안의 위임은 저장하지 않는다. 만두방이 섞이지 않게 하기 위해서다.
 */
async function saveDelegatedExchanges(
  traces: DelegationTrace[],
  asker: AgentId,
  room: RoomId,
  parentId: string | null,
): Promise<void> {
  for (const trace of traces) {
    if (trace.status !== "ok" || trace.agent === "mandu") continue;
    const targetRoom = roomForAgent(trace.agent);
    if (targetRoom === room) continue;
    try {
      await insertMessage({
        role: "user",
        agent: asker,
        content: trace.brief,
        room: targetRoom,
        parent_id: parentId,
      });
      await insertMessage({
        role: "assistant",
        agent: trace.agent,
        content: trace.reply,
        room: targetRoom,
        parent_id: parentId,
      });
    } catch (error) {
      console.error(`[api/chat] ${targetRoom} 방에 위임 대화 저장 실패`, error);
    }
  }
}

/**
 * 이 요청의 모델 호출 사용량을 모았다가, 응답을 보낸 뒤(after) llm_usage에 한 번에 저장한다.
 * after는 오류로 끝난 요청에서도 실행되므로 실패한 호출의 사용량도 남는다.
 */
function recordUsageAfterResponse(room: RoomId): UsageSink {
  const rows: LlmUsageRow[] = [];
  after(async () => {
    try {
      await insertLlmUsage(rows);
    } catch (error) {
      console.error("[api/chat] 사용량 저장 실패", error);
    }
  });
  return (agent, usage) => {
    rows.push({
      agent,
      provider: usage.provider,
      model: usage.model,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      room,
    });
  };
}

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return Response.json({ error: "인증이 필요합니다." }, { status: 401 });
  }

  const receivedAt = new Date().toISOString();
  const body = await request.json().catch(() => null);

  const room = parseRoom(body);
  if (!room) {
    return Response.json(
      { error: `room은 ${ROOMS.join(", ")} 중 하나여야 합니다.` },
      { status: 400 },
    );
  }

  const parsedHistory = parseMessages(body);
  if (!parsedHistory) {
    return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  }

  // 첨부는 마지막 사용자 메시지(이번 요청)에만 붙는다. 이전 메시지의 첨부는 다시 보내지 않는다.
  const resolved = resolveChatAttachments(
    (body as { attachments?: unknown } | null)?.attachments,
  );
  if (!resolved.ok) {
    return Response.json({ error: resolved.error }, { status: 400 });
  }

  const userContent = parsedHistory[parsedHistory.length - 1].content;
  const history: LlmMessage[] =
    resolved.attachments.length > 0
      ? [
          ...parsedHistory.slice(0, -1),
          { role: "user", content: userContent, attachments: resolved.attachments },
        ]
      : parsedHistory;
  const user: UserEntry = {
    content: userContent,
    createdAt: receivedAt,
    attachmentsMeta: resolved.meta,
  };
  const agent = resolveAgentForMessage(userContent, room);
  const prUrls: string[] = [];
  // 요청 단위 위임 상태. 만두와 하위 에이전트가 deadline을 공유한다.
  const delegation = createDelegationContext();
  const onUsage = recordUsageAfterResponse(room);

  try {
    const context = await loadUserContext();
    let reply = await runAgent(history, agent, context, prUrls, delegation, onUsage);
    const missing = prUrls.filter((url) => !reply.includes(url));
    if (missing.length > 0) reply += `\n\nPR: ${missing.join("\n")}`;
    const delegations = collectTraces(delegation);
    await saveExchange(user, reply, agent, room, delegations);
    return Response.json({
      reply,
      agent,
      room,
      ...(delegations ? { delegations } : {}),
    });
  } catch (error) {
    console.error("[api/chat]", error);
    // PR을 만든 뒤 실패했다면 URL을 알려야 중복 PR을 만들지 않는다.
    if (prUrls.length > 0) {
      const reply = `PR은 생성됐지만 마무리 답변을 받지 못했어요.\n${prUrls.join("\n")}`;
      await saveExchange(user, reply, agent, room);
      return Response.json({ reply, agent, room });
    }
    // 위임 결과를 받은 뒤 만두의 마무리 호출이 실패했다면, 받은 답변이라도 전달한다.
    const delegations = collectTraces(delegation);
    const partial = delegations ? buildPartialReply(delegations) : null;
    if (delegations && partial) {
      await saveExchange(user, partial, agent, room, delegations);
      return Response.json({ reply: partial, agent, room, delegations });
    }
    const detail =
      error instanceof LlmApiError
        ? `${error.message}. 서버 로그를 확인해 주세요.`
        : "응답 생성에 실패했습니다. 서버 로그를 확인해 주세요.";
    return Response.json({ error: detail }, { status: 502 });
  }
}
