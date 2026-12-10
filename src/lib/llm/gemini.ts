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

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// 모델별 출력 한도를 넘으면 요청이 거절될 수 있어 보수적으로 잡는다.
const MAX_TOKENS = 8_192;
const REQUEST_TIMEOUT_MS = 120_000;

/** 안전 정책 등으로 응답이 막힌 종료 사유 */
const BLOCKED_FINISH_REASONS: ReadonlySet<string> = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

// 모델이 돌려준 part를 그대로 다시 보내야 하므로(예: thought signature) 알 수 없는 필드를 허용한다.
export interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  [key: string]: unknown;
}

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { role?: string; parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

async function callGemini(
  model: string,
  body: Record<string, unknown>,
  deadline: number,
): Promise<GeminiResponse> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY가 설정되지 않았습니다.");

  const modelPath = encodeURIComponent(model.replace(/^models\//, ""));
  const response = await fetchWithRetry({
    provider: "Gemini",
    tag: "gemini",
    url: `${API_BASE}/${modelPath}:generateContent`,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
    deadline,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  return (await response.json()) as GeminiResponse;
}

/**
 * 대화 기록을 generateContent의 contents 형식으로 바꾼다.
 * 첨부가 있으면 첨부 파트 뒤에 본문 텍스트 파트를 둔다.
 */
export function toGeminiContents(history: LlmMessage[]): GeminiContent[] {
  return history.map((message) => {
    const role = message.role === "assistant" ? "model" : "user";
    const attachments = userAttachments(message);
    if (attachments.length === 0) return { role, parts: [{ text: message.content }] };

    const parts: GeminiPart[] = attachments.map((attachment) =>
      attachment.kind === "image"
        ? { inlineData: { mimeType: attachment.mime, data: attachment.data } }
        : { text: formatTextAttachment(attachment.name, attachment.text) },
    );
    if (message.content.trim()) parts.push({ text: message.content });
    return { role, parts };
  });
}

export async function runGemini({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
  deadline,
  onUsage,
}: AgentRunParams): Promise<string> {
  const contents = toGeminiContents(history);
  const functionDeclarations = tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));

  // 도구 실행은 최대 maxRounds번, 마지막 한 번은 최종 답변용 호출이다.
  for (let round = 0; ; round++) {
    const toolsExhausted = round === maxRounds;
    const data = await callGemini(
      model,
      {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: MAX_TOKENS },
        ...(functionDeclarations.length > 0 && {
          tools: [{ functionDeclarations }],
          toolConfig: {
            functionCallingConfig: { mode: toolsExhausted ? "NONE" : "AUTO" },
          },
        }),
      },
      deadline,
    );

    onUsage?.({
      provider: "gemini",
      model,
      inputTokens: tokenCount(data.usageMetadata?.promptTokenCount),
      // 생각(thinking) 토큰도 출력 요금으로 청구된다.
      outputTokens: tokenCount(
        data.usageMetadata?.candidatesTokenCount,
        data.usageMetadata?.thoughtsTokenCount,
      ),
    });

    const candidate = data.candidates?.[0];
    if (!candidate) {
      if (data.promptFeedback?.blockReason) return REFUSED_MESSAGE;
      throw new Error("Gemini 응답에 candidates가 없습니다.");
    }
    const parts = candidate.content?.parts ?? [];
    const text = parts
      .filter((part) => typeof part.text === "string" && !part.thought)
      .map((part) => part.text)
      .join("")
      .trim();
    const finishReason = candidate.finishReason ?? "";

    // 잘리거나 막힌 응답의 도구 호출은 입력이 불완전할 수 있어 실행하지 않는다.
    if (finishReason === "MAX_TOKENS") {
      return `${text}\n\n${TRUNCATED_NOTICE}`.trim();
    }
    if (BLOCKED_FINISH_REASONS.has(finishReason)) return REFUSED_MESSAGE;
    if (finishReason === "MALFORMED_FUNCTION_CALL") {
      throw new Error("Gemini가 잘못된 형식의 도구 호출을 만들었습니다.");
    }

    const calls = parts.filter((part) => part.functionCall);
    if (calls.length === 0 || toolsExhausted) {
      return text || exhaustedMessage(maxRounds);
    }

    // 모델 응답을 그대로 이어 붙여 thought signature 같은 부가 필드를 보존한다.
    contents.push({ role: "model", parts });

    // 한 라운드의 도구 호출은 동시에 실행하고, 결과는 호출 순서대로 돌려보낸다.
    const outputs = await runInParallel(calls, (part, index) => {
      const call = part.functionCall!;
      return executeTool({
        id: call.id ?? `${call.name}-${round}-${index}`,
        name: call.name,
        input: call.args ?? {},
      });
    });
    const responseParts: GeminiPart[] = calls.map((part, index) => {
      const call = part.functionCall!;
      const output = outputs[index];
      return {
        functionResponse: {
          ...(call.id && { id: call.id }),
          name: call.name,
          response: output.isError
            ? { error: output.content }
            : { output: output.content },
        },
      };
    });
    contents.push({ role: "user", parts: responseParts });
  }
}
