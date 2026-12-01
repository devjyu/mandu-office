import Anthropic from "@anthropic-ai/sdk";
import { runInParallel } from "./parallel";
import {
  exhaustedMessage,
  LlmApiError,
  REFUSED_MESSAGE,
  TRUNCATED_NOTICE,
  type AgentRunParams,
} from "./types";

const MAX_TOKENS = 32_000;
/** 남은 시간이 이보다 짧으면 새 요청을 시작하지 않는다. (retry.ts의 값과 같다) */
const MIN_ATTEMPT_MS = 5_000;

export async function runClaude({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
  deadline,
}: AgentRunParams): Promise<string> {
  const client = new Anthropic();
  const messages: Anthropic.MessageParam[] = [...history];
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
          { signal: AbortSignal.timeout(remaining) },
        )
        .finalMessage();
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        console.error("[llm/claude]", error);
        throw new LlmApiError("Claude", error.status ?? undefined);
      }
      throw error;
    }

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
