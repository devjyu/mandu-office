import {
  exhaustedMessage,
  LlmApiError,
  REFUSED_MESSAGE,
  TRUNCATED_NOTICE,
  type AgentRunParams,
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

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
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
}

async function callOpenAI(body: Record<string, unknown>): Promise<OpenAIResponse> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY가 설정되지 않았습니다.");

  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[llm/openai]", response.status, detail.slice(0, 500));
    throw new LlmApiError("OpenAI", response.status);
  }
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

export async function runOpenAI({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
}: AgentRunParams): Promise<string> {
  const messages: OpenAIMessage[] = [
    { role: "system", content: system },
    ...history.map(({ role, content }) => ({ role, content })),
  ];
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
    const data = await callOpenAI({
      model,
      messages,
      max_completion_tokens: MAX_TOKENS,
      ...(openaiTools.length > 0 && {
        tools: openaiTools,
        tool_choice: toolsExhausted ? "none" : "auto",
      }),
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

    for (const call of toolCalls) {
      const input = parseArguments(call.function?.arguments);
      const output = input
        ? await executeTool({ id: call.id, name: call.function.name, input })
        : {
            content: "도구 인자를 JSON 객체로 해석하지 못했습니다.",
            isError: true,
          };
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        // OpenAI 도구 결과에는 오류 플래그가 없어 본문 앞에 표시한다.
        content: output.isError ? `오류: ${output.content}` : output.content,
      });
    }
  }
}
