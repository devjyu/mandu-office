import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runGemini } from "./gemini";
import { runOpenAI } from "./openai";
import { tokenCount, type AgentRunParams, type LlmUsage } from "./types";

describe("tokenCount", () => {
  it("숫자만 더하고 빠진 값·음수·NaN은 0으로 본다", () => {
    expect(tokenCount(10, undefined, 5)).toBe(15);
    expect(tokenCount(null, -3, Number.NaN, "7")).toBe(0);
  });
});

describe("어댑터의 토큰 사용량 알림", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("OPENAI_API_KEY", "test-openai");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function params(usages: LlmUsage[]): AgentRunParams {
    return {
      model: "test-model",
      system: "SYS",
      history: [{ role: "user", content: "질문" }],
      tools: [],
      maxRounds: 1,
      executeTool: async () => ({ content: "" }),
      deadline: Date.now() + 60_000,
      onUsage: (usage) => usages.push(usage),
    };
  }

  it("OpenAI는 prompt_tokens·completion_tokens를 알린다", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: "stop", message: { content: "답" } }],
        usage: { prompt_tokens: 120, completion_tokens: 30 },
      }),
    );
    const usages: LlmUsage[] = [];
    await runOpenAI(params(usages));
    expect(usages).toEqual([
      { provider: "openai", model: "test-model", inputTokens: 120, outputTokens: 30 },
    ]);
  });

  it("Gemini는 생각 토큰을 출력에 더해 알린다", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        candidates: [{ finishReason: "STOP", content: { parts: [{ text: "답" }] } }],
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 40, thoughtsTokenCount: 15 },
      }),
    );
    const usages: LlmUsage[] = [];
    await runGemini(params(usages));
    expect(usages).toEqual([
      { provider: "gemini", model: "test-model", inputTokens: 200, outputTokens: 55 },
    ]);
  });

  it("응답에 usage가 없으면 0으로 알린다", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ choices: [{ finish_reason: "stop", message: { content: "답" } }] }),
    );
    const usages: LlmUsage[] = [];
    await runOpenAI(params(usages));
    expect(usages).toEqual([
      { provider: "openai", model: "test-model", inputTokens: 0, outputTokens: 0 },
    ]);
  });
});
