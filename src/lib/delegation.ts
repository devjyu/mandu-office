/**
 * 에이전트 간 협업(ask_agent)에 쓰는 상수·검증·트레이스 도우미.
 * 서버와 클라이언트가 함께 import할 수 있도록 서버 전용 모듈에 의존하지 않는다.
 */
import {
  AGENT_NAMES,
  DELEGATION_STATUSES,
  isCollabTarget,
  type CollabTarget,
  type DelegationStatus,
  type DelegationTrace,
} from "@/lib/chat";

/**
 * 위임 깊이. 사용자가 부른 에이전트(0) → 질문받은 에이전트(1)까지만 허용하고,
 * 질문받은 에이전트는 다시 묻지 못한다(만두 → 메리 → 호두 같은 중첩 금지).
 */
export const MAX_DELEGATION_DEPTH = 1;
/** 한 요청에서 할 수 있는 위임 최대 건수 */
export const MAX_DELEGATIONS_PER_REQUEST = 5;
/** 만두가 하위 에이전트에게 보내는 지시(brief) 최대 길이 */
export const MAX_BRIEF_LENGTH = 1_500;
/** DB에 저장하는 트레이스 답변 최대 길이 */
export const MAX_TRACE_REPLY_LENGTH = 4_000;
/** 만두에게 돌려주는 하위 답변 최대 길이 */
export const MAX_REPLY_TO_MANDU_LENGTH = 3_000;

/** 요청 전체 제한 시간(밀리초). runAgentLoop의 기존 제한과 같다. */
export const REQUEST_DEADLINE_MS = 240_000;
/** 만두가 위임 결과를 정리하는 최종 호출을 위해 남겨 두는 시간 */
export const FINAL_ANSWER_RESERVE_MS = 60_000;
/** 하위 에이전트 한 명에게 허용하는 최대 시간 */
export const SUBAGENT_TIMEOUT_MS = 90_000;
/** 위임에 쓸 수 있는 시간이 이보다 적으면 새 위임을 거부한다 */
export const MIN_DELEGATION_BUDGET_MS = 15_000;

/** 저장·표시에 쓰는 트레이스 항목 수 상한(비정상 데이터 방어) */
const MAX_PARSED_TRACES = MAX_DELEGATIONS_PER_REQUEST * 2;

/** 길이를 max 이하로 줄이고, 잘렸다면 끝에 '…'을 붙인다. 서러게이트 쌍이 깨지지 않게 코드 포인트 단위로 자른다. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${Array.from(text).slice(0, Math.max(0, max - 1)).join("")}…`;
}

export type AskAgentParse =
  | { ok: true; agent: CollabTarget; brief: string }
  | { ok: false; error: string };

/** ask_agent 도구 입력을 검증한다. allowed는 묻는 에이전트가 물어볼 수 있는 상대다. */
export function parseAskAgentInput(
  input: Record<string, unknown>,
  allowed: readonly CollabTarget[],
): AskAgentParse {
  if (!isCollabTarget(input.agent) || !allowed.includes(input.agent)) {
    return {
      ok: false,
      error: `agent는 ${allowed.map((id) => `${id}(${AGENT_NAMES[id]})`).join(", ")} 중 하나여야 합니다.`,
    };
  }
  const brief = typeof input.brief === "string" ? input.brief.trim() : "";
  if (!brief) {
    return { ok: false, error: "brief는 비어 있지 않은 문자열이어야 합니다." };
  }
  if (brief.length > MAX_BRIEF_LENGTH) {
    return {
      ok: false,
      error: `brief는 ${MAX_BRIEF_LENGTH}자 이하로 요약해야 합니다.`,
    };
  }
  return { ok: true, agent: input.agent, brief };
}

/** 트레이스 한 건을 저장 가능한 형태로 만든다(길이 제한, 시간 정규화). */
export function createTrace(input: {
  agent: CollabTarget;
  brief: string;
  reply: string;
  status: DelegationStatus;
  ms: number;
}): DelegationTrace {
  const ms = Number.isFinite(input.ms) ? Math.max(0, Math.round(input.ms)) : 0;
  return {
    agent: input.agent,
    brief: truncate(input.brief, MAX_BRIEF_LENGTH),
    reply: truncate(input.reply, MAX_TRACE_REPLY_LENGTH),
    status: input.status,
    ms,
  };
}

function isStatus(value: unknown): value is DelegationStatus {
  return (
    typeof value === "string" &&
    (DELEGATION_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * DB나 API 응답에서 읽은 값을 트레이스 배열로 검증한다.
 * 형식이 맞지 않는 항목은 버리고, 남는 항목이 없으면 undefined를 돌려준다.
 */
export function parseDelegations(value: unknown): DelegationTrace[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const traces: DelegationTrace[] = [];
  for (const item of value.slice(0, MAX_PARSED_TRACES)) {
    if (!item || typeof item !== "object") continue;
    const { agent, brief, reply, status, ms } = item as Record<string, unknown>;
    if (!isCollabTarget(agent)) continue;
    if (typeof brief !== "string" || typeof reply !== "string") continue;
    if (!isStatus(status)) continue;
    traces.push({
      agent,
      brief,
      reply,
      status,
      ms: typeof ms === "number" && Number.isFinite(ms) ? Math.max(0, ms) : 0,
    });
  }
  return traces.length > 0 ? traces : undefined;
}

/** 한 요청 동안 위임 상태를 추적하는 컨텍스트. 요청마다 새로 만든다. */
export interface DelegationContext {
  /** 현재 에이전트의 위임 깊이. 만두는 0이다. */
  depth: number;
  /** 지금까지 예약한 위임 건수 */
  count: number;
  /** 호출 순서(슬롯)대로 채워지는 트레이스. 아직 끝나지 않은 슬롯은 비어 있다. */
  traces: (DelegationTrace | undefined)[];
  /** 요청 전체의 마감 시각(Date.now() 기준 밀리초). 만두와 하위 에이전트가 함께 쓴다. */
  deadline: number;
}

export function createDelegationContext(
  deadline: number = Date.now() + REQUEST_DEADLINE_MS,
): DelegationContext {
  return { depth: 0, count: 0, traces: [], deadline };
}

export type ReserveResult =
  | { ok: true; slot: number; timeoutMs: number }
  | { ok: false; error: string };

/**
 * 위임 한 건을 예약한다. 깊이·건수·남은 시간을 검사하고, 통과하면 슬롯 번호와
 * 하위 에이전트에 허용할 시간을 돌려준다. 예약은 동기적으로 이뤄지므로 병렬 호출에서도 건수가 정확하다.
 */
export function reserveDelegation(
  ctx: DelegationContext,
  now: number = Date.now(),
): ReserveResult {
  if (ctx.depth >= MAX_DELEGATION_DEPTH) {
    return {
      ok: false,
      error: "위임받은 에이전트는 다른 에이전트에게 다시 위임할 수 없습니다.",
    };
  }
  if (ctx.count >= MAX_DELEGATIONS_PER_REQUEST) {
    return {
      ok: false,
      error: `한 요청에서 위임은 최대 ${MAX_DELEGATIONS_PER_REQUEST}건까지 가능합니다. 지금까지 받은 결과로 직접 답하세요.`,
    };
  }
  const timeoutMs = Math.min(
    SUBAGENT_TIMEOUT_MS,
    ctx.deadline - now - FINAL_ANSWER_RESERVE_MS,
  );
  if (timeoutMs < MIN_DELEGATION_BUDGET_MS) {
    return {
      ok: false,
      error: "남은 시간이 부족해 위임할 수 없습니다. 지금까지 받은 결과로 직접 답하세요.",
    };
  }
  const slot = ctx.count;
  ctx.count += 1;
  return { ok: true, slot, timeoutMs };
}

/** 예약한 슬롯에 완료된 트레이스를 기록한다. */
export function recordTrace(
  ctx: DelegationContext,
  slot: number,
  trace: DelegationTrace,
): void {
  ctx.traces[slot] = trace;
}

/** 완료된 트레이스만 호출 순서대로 모은다. 없으면 undefined. */
export function collectTraces(
  ctx: DelegationContext,
): DelegationTrace[] | undefined {
  const done = ctx.traces.filter(
    (trace): trace is DelegationTrace => trace !== undefined,
  );
  return done.length > 0 ? done : undefined;
}
