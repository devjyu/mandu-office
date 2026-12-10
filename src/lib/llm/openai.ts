import { runInParallel } from "./parallel";
import { fetchWithRetry } from "./retry";
import {
  exhaustedMessage,
  formatTextAttachment,
  REFUSED_MESSAGE,
  TRUNCATED_NOTICE,
  tokenCount,
  userAttachments,
  type AgentRunParams,
  type LlmMessage,
} from "./types";

const API_URL = "https://api.openai.com/v1/chat/completions";
// 모델별 출력 한도를 넘으면 요청이 거절될 수 있어 보수적으로 잡는다.
const MAX_TOKENS = 8_192;
const REQUEST_TIMEOUT_MS = 120_000;

interface OpenAIToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

export type OpenAIContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  /** 멀티파트 배열은 user 메시지에만 쓴다. */
  content: string | null | OpenAIContentPart[];
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

interface OpenAIResponse {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      refusal?: string | null;
      tool_calls?: OpenAIToolCall[];
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * Chat Completions는 일부 모델(예: gpt-6-luna)에서 함수 도구와 reasoning_effort를 함께 쓰면 400을 반환한다.
 * 기본은 "none"으로 보낸다. OPENAI_REASONING_EFFORT로 바꿀 수 있고, "omit"이면 파라미터를 보내지 않는다.
 * (reasoning_effort를 지원하지 않는 모델로 바꿀 때 "omit"을 쓴다)
 */
function reasoningEffortParam(): { reasoning_effort?: string } {
  const raw = process.env.OPENAI_REASONING_EFFORT?.trim();
  if (raw?.toLowerCase() === "omit") return {};
  return { reasoning_effort: raw || "none" };
}

async function callOpenAI(
  body: Record<string, unknown>,
  deadline: number,
): Promise<OpenAIResponse> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY가 설정되지 않았습니다.");

  const response = await fetchWithRetry({
    provider: "OpenAI",
    tag: "openai",
    url: API_URL,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    deadline,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  return (await response.json()) as OpenAIResponse;
}

/** 도구 인자(JSON 문자열)를 객체로 해석한다. 해석할 수 없으면 null. */
function parseArguments(raw: string | undefined): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 대화 기록을 Chat Completions 형식으로 바꾼다.
 * 첨부가 없으면 기존처럼 content를 문자열로 보내고, 있으면 첨부 파트 뒤에 본문 텍스트 파트를 둔다.
 */
export function toOpenAIMessages(system: string, history: LlmMessage[]): OpenAIMessage[] {
  return [
    { role: "system", content: system },
    ...history.map((message): OpenAIMessage => {
      const attachments = userAttachments(message);
      if (attachments.length === 0) return { role: message.role, content: message.content };

      const parts: OpenAIContentPart[] = attachments.map((attachment) =>
        attachment.kind === "image"
          ? {
              type: "image_url",
              image_url: { url: `data:${attachment.mime};base64,${attachment.data}` },
            }
          : { type: "text", text: formatTextAttachment(attachment.name, attachment.text) },
      );
      if (message.content.trim()) parts.push({ type: "text", text: message.content });
      return { role: message.role, content: parts };
    }),
  ];
}

export async function runOpenAI({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
  deadline,
  onUsage,
}: AgentRunParams): Promise<string> {
  const messages = toOpenAIMessages(system, history);
  const openaiTools = tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));

  // 도구 실행은 최대 maxRounds번, 마지막 한 번은 최종 답변용 호출이다.
  for (let round = 0; ; round++) {
    const toolsExhausted = round === maxRounds;
    const data = await callOpenAI(
      {
        model,
        messages,
        max_completion_tokens: MAX_TOKENS,
        ...(openaiTools.length > 0 && {
          tools: openaiTools,
          tool_choice: toolsExhausted ? "none" : "auto",
          ...reasoningEffortParam(),
        }),
      },
      deadline,
    );

    onUsage?.({
      provider: "openai",
      model,
      inputTokens: tokenCount(data.usage?.prompt_tokens),
      // completion_tokens에 추론 토큰이 포함된다.
      outputTokens: tokenCount(data.usage?.completion_tokens),
    });

    const choice = data.choices?.[0];
    if (!choice) throw new Error("OpenAI 응답에 choices가 없습니다.");
    const message = choice.message;
    const text = (message?.content ?? "").trim();

    // 잘리거나 거절된 응답의 도구 호출은 입력이 불완전할 수 있어 실행하지 않는다.
    if (choice.finish_reason === "length") {
      return `${text}\n\n${TRUNCATED_NOTICE}`.trim();
    }
    if (choice.finish_reason === "content_filter" || message?.refusal) {
      return REFUSED_MESSAGE;
    }

    const toolCalls = message?.tool_calls ?? [];
    if (toolCalls.length === 0 || toolsExhausted) {
      return text || exhaustedMessage(maxRounds);
    }

    messages.push({
      role: "assistant",
      content: message?.content ?? null,
      tool_calls: toolCalls,
    });

    // 한 라운드의 도구 호출은 동시에 실행하고, 결과는 호출 순서대로 돌려보낸다.
    const outputs = await runInParallel(toolCalls, async (call) => {
      const input = parseArguments(call.function?.arguments);
      if (!input) {
        return {
          content: "도구 인자를 JSON 객체로 해석하지 못했습니다.",
          isError: true,
        };
      }
      return executeTool({ id: call.id, name: call.function.name, input });
    });
    toolCalls.forEach((call, index) => {
      const output = outputs[index];
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        // OpenAI 도구 결과에는 오류 플래그가 없어 본문 앞에 표시한다.
        content: output.isError ? `오류: ${output.content}` : output.content,
      });
    });
  }
}
