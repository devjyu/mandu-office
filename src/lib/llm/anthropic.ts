import Anthropic from "@anthropic-ai/sdk";
import {
  exhaustedMessage,
  LlmApiError,
  REFUSED_MESSAGE,
  TRUNCATED_NOTICE,
  type AgentRunParams,
} from "./types";

const MAX_TOKENS = 32_000;

export async function runClaude({
  model,
  system,
  history,
  tools,
  maxRounds,
  executeTool,
}: AgentRunParams): Promise<string> {
  const client = new Anthropic();
  const messages: Anthropic.MessageParam[] = [...history];
  const claudeTools: Anthropic.Tool[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));

  // 도구 실행은 최대 maxRounds번, 마지막 한 번은 최종 답변용 호출이다.
  for (let round = 0; ; round++) {
    const toolsExhausted = round === maxRounds;
    let response: Anthropic.Message;
    try {
      // 파일 전체를 담는 create_pr는 출력이 길 수 있어 스트리밍으로 받는다.
      response = await client.messages
        .stream({
          model,
          max_tokens: MAX_TOKENS,
          system,
          messages,
          tools: claudeTools,
          ...(toolsExhausted && { tool_choice: { type: "none" as const } }),
        })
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

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use") {
        const output = await executeTool({
          id: block.id,
          name: block.name,
          input: (block.input ?? {}) as Record<string, unknown>,
        });
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: output.content,
          ...(output.isError && { is_error: true }),
        });
      }
    }
    messages.push({ role: "user", content: results });
  }
}
