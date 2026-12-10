import Anthropic from "@anthropic-ai/sdk";
import { runInParallel } from "./parallel";
import {
  exhaustedMessage,
  formatTextAttachment,
  LlmApiError,
  REFUSED_MESSAGE,
  TRUNCATED_NOTICE,
  tokenCount,
  userAttachments,
  type AgentRunParams,
  type LlmMessage,
} from "./types";

const MAX_TOKENS = 32_000;
/** 남은 시간이 이보다 짧으면 새 요청을 시작하지 않는다. (retry.ts의 값과 같다) */
const MIN_ATTEMPT_MS = 5_000;

const TIMEOUT_MESSAGE = "Claude API 응답 시간 초과";

/**
 * 마감 시간(AbortSignal.timeout) 또는 SDK 타임아웃으로 요청이 끊겼을 때 던진다.
 * LlmApiError를 상속하므로 route는 기존처럼 502와 함께 message를 내려 준다.
 * status가 없어 재시도 가능 오류로 취급되지 않는다. (이미 마감이 지났으므로 대체 모델도 쓰지 않는다)
 */
export class LlmTimeoutError extends LlmApiError {
  constructor() {
    super("Claude");
    this.name = "LlmTimeoutError";
    this.message = TIMEOUT_MESSAGE;
  }
}

/** 요청이 abort로 끝났는지 본다. SDK는 signal abort를 APIUserAbortError로 감싸 던진다. */
function isAbortError(error: unknown): boolean {
  return (
    error instanceof Anthropic.APIUserAbortError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

/** AbortSignal.timeout이 남기는 reason(TimeoutError)인지 본다. */
function isTimeoutReason(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "TimeoutError";
}

/** signal.reason을 로그용 문자열로 바꾼다. */
function describeReason(reason: unknown): string {
  if (reason === undefined) return "(없음)";
  if (reason instanceof Error) return `${reason.name}: ${reason.message}`;
  return String(reason);
}

/**
 * 대화 기록을 Messages API 형식으로 바꾼다.
 * 첨부가 없으면 기존처럼 content를 문자열로 보내고, 있으면 첨부 블록 뒤에 본문 텍스트 블록을 둔다.
 * (Anthropic 권장: 이미지 등 첨부를 질문보다 앞에 둔다)
 */
export function toClaudeMessages(history: LlmMessage[]): Anthropic.MessageParam[] {
  return history.map((message) => {
    const attachments = userAttachments(message);
    if (attachments.length === 0) return { role: message.role, content: message.content };

    const blocks: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = attachments.map(
      (attachment) =>
        attachment.kind === "image"
          ? {
              type: "image",
              source: { type: "base64", media_type: attachment.mime, data: attachment.data },
            }
          : { type: "text", text: formatTextAttachment(attachment.name, attachment.text) },
    );
    // 빈 text 블록은 API가 거절하므로 본문이 있을 때만 붙인다.
    if (message.content.trim()) blocks.push({ type: "text", text: message.content });
    return { role: message.role, content: blocks };
  });
}

export async function runClaude({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
  deadline,
  onUsage,
}: AgentRunParams): Promise<string> {
  const client = new Anthropic();
  const runStartedAt = Date.now();
  const messages: Anthropic.MessageParam[] = toClaudeMessages(history);
  const claudeTools: Anthropic.Tool[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
  // 도구가 없으면 tools/tool_choice를 보내지 않는다. (빈 배열을 보내면 API가 거절할 수 있다)
  const hasTools = claudeTools.length > 0;

  // 도구 실행은 최대 maxRounds번, 마지막 한 번은 최종 답변용 호출이다.
  for (let round = 0; ; round++) {
    const toolsExhausted = round === maxRounds;

    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) {
      throw new Error("Claude 요청을 보낼 시간이 부족합니다.");
    }

    const attemptStartedAt = Date.now();
    const signal = AbortSignal.timeout(remaining);

    let response: Anthropic.Message;
    try {
      // 파일 전체를 담는 create_pr는 출력이 길 수 있어 스트리밍으로 받는다.
      response = await client.messages
        .stream(
          {
            model,
            max_tokens: MAX_TOKENS,
            system,
            messages,
            ...(hasTools && { tools: claudeTools }),
            ...(hasTools &&
              toolsExhausted && { tool_choice: { type: "none" as const } }),
          },
          { signal },
        )
        .finalMessage();
    } catch (error) {
      const sdkTimeout = error instanceof Anthropic.APIConnectionTimeoutError;
      if (sdkTimeout || isAbortError(error)) {
        // 마감(AbortSignal.timeout)에 걸린 것인지, 다른 이유의 abort인지 가릴 수 있게 시간 정보를 남긴다.
        const now = Date.now();
        const timedOut = sdkTimeout || isTimeoutReason(signal.reason);
        console.error("[llm/claude] 요청 중단", {
          model,
          round,
          timedOut,
          errorName: error instanceof Error ? error.name : typeof error,
          signalAborted: signal.aborted,
          signalReason: describeReason(signal.reason),
          elapsedMs: now - attemptStartedAt,
          totalElapsedMs: now - runStartedAt,
          remainingAtStartMs: remaining,
          remainingNowMs: deadline - now,
        });
        if (timedOut) throw new LlmTimeoutError();
      }
      if (error instanceof Anthropic.APIError) {
        console.error("[llm/claude]", error);
        throw new LlmApiError("Claude", error.status ?? undefined);
      }
      throw error;
    }

    onUsage?.({
      provider: "claude",
      model,
      inputTokens: tokenCount(
        response.usage?.input_tokens,
        response.usage?.cache_creation_input_tokens,
        response.usage?.cache_read_input_tokens,
      ),
      outputTokens: tokenCount(response.usage?.output_tokens),
    });

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();

    // 잘리거나 거절된 응답의 도구 호출은 입력이 불완전할 수 있어 실행하지 않는다.
    if (response.stop_reason === "max_tokens") {
      return `${text}\n\n${TRUNCATED_NOTICE}`.trim();
    }
    if (String(response.stop_reason) === "refusal") {
      return REFUSED_MESSAGE;
    }
    if (response.stop_reason !== "tool_use" || toolsExhausted) {
      return text || exhaustedMessage(maxRounds);
    }

    // 모델에 따라 thinking 블록이 포함되므로 content를 그대로 돌려보낸다.
    messages.push({ role: "assistant", content: response.content });

    // 한 라운드의 도구 호출은 동시에 실행하고, 결과는 호출 순서대로 돌려보낸다.
    const toolUses = response.content.filter(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
    );
    const outputs = await runInParallel(toolUses, (block) =>
      executeTool({
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      }),
    );
    const results: Anthropic.ToolResultBlockParam[] = toolUses.map((block, index) => ({
      type: "tool_result",
      tool_use_id: block.id,
      content: outputs[index].content,
      ...(outputs[index].isError && { is_error: true }),
    }));
    messages.push({ role: "user", content: results });
  }
}
