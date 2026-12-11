import { describe, expect, it } from "vitest";
import { costUsd, findPrice, parsePriceOverrides } from "@/lib/llm/pricing";
import { positiveNumber, summarizeUsage, type UsageDailyInput } from "@/lib/usage-summary";

describe("모델 단가", () => {
  it("가장 긴 접두사를 고른다", () => {
    expect(findPrice("gpt-5.4-mini", "2026-12-11")).toEqual({ input: 0.75, output: 4.5 });
    expect(findPrice("gpt-5.4", "2026-12-11")).toEqual({ input: 2.5, output: 15 });
    expect(findPrice("claude-opus-5-5", "2026-12-11")).toEqual({ input: 4, output: 20 });
    expect(findPrice("claude-opus-5", "2026-12-11")).toEqual({ input: 5, output: 25 });
  });

  it("provider 접두사와 대소문자를 무시한다", () => {
    expect(findPrice("gemini:Gemini-3.1-Pro-Preview", "2026-12-11")).toEqual({ input: 2, output: 12 });
    expect(findPrice("models/gemini-3.5-flash-lite", "2026-12-11")).toEqual({ input: 0.3, output: 2.5 });
  });

  it("적용 날짜가 있는 단가는 그날부터 바뀐다", () => {
    expect(findPrice("gemini-3.8-flash", "2026-12-31")).toEqual({ input: 0.75, output: 3.75 });
    expect(findPrice("gemini-3.8-flash", "2027-01-01")).toMatchObject({ input: 1.5, output: 7.5 });
  });

  it("모르는 모델은 null, 환경변수로 더할 수 있다", () => {
    expect(findPrice("my-local-model", "2026-12-11")).toBeNull();
    const overrides = parsePriceOverrides('{"my-local-model": [1, 2], "bad": [1], "neg": [-1, 2]}');
    expect(overrides).toEqual({ "my-local-model": [{ input: 1, output: 2 }] });
    expect(findPrice("my-local-model-v2", "2026-12-11", overrides)).toEqual({ input: 1, output: 2 });
    expect(parsePriceOverrides("not json")).toEqual({});
    expect(parsePriceOverrides(undefined)).toEqual({});
  });

  it("1M 토큰당 단가로 달러를 계산한다", () => {
    expect(costUsd({ input: 2, output: 10 }, 500_000, 100_000)).toBeCloseTo(2);
  });
});

describe("사용량 요약", () => {
  const rows: UsageDailyInput[] = [
    { day: "2026-12-10", agent: "mandu", provider: "openai", model: "gpt-5.4-mini", input_tokens: 1_000_000, output_tokens: 0, calls: 10 },
    { day: "2026-12-11", agent: "mandu", provider: "openai", model: "gpt-5.4-mini", input_tokens: 0, output_tokens: 1_000_000, calls: 5 },
    { day: "2026-12-11", agent: "hodu", provider: "claude", model: "claude-sonnet-5-5", input_tokens: 100_000, output_tokens: 10_000, calls: 2 },
    { day: "2026-12-11", agent: "kanu", provider: "gemini", model: "unknown-model", input_tokens: 50, output_tokens: 5, calls: 1 },
  ];
  const summary = summarizeUsage(rows, { today: "2026-12-11", usdKrwRate: 1_000, budgetKrw: 70_000 });

  it("오늘과 이번 달 합계를 원화로 낸다", () => {
    // 만두: 0.75 + 4.5 달러, 호두: 0.2 + 0.1 달러
    expect(summary.monthTotals.costKrw).toBeCloseTo(5_550);
    expect(summary.todayTotals.costKrw).toBeCloseTo(4_800);
    expect(summary.todayTotals.calls).toBe(8);
    expect(summary.monthTotals.inputTokens).toBe(1_100_050);
  });

  it("에이전트별로 비용 큰 순서로 묶는다", () => {
    expect(summary.agents.map((row) => row.agent)).toEqual(["mandu", "hodu", "kanu"]);
    expect(summary.agents[0].calls).toBe(15);
  });

  it("단가가 없는 모델은 0원으로 두고 따로 알린다", () => {
    expect(summary.unpricedModels).toEqual(["unknown-model"]);
    expect(summary.agents[2].costKrw).toBe(0);
  });

  it("환경변수 숫자는 양수만 받는다", () => {
    expect(positiveNumber("1400", 1)).toBe(1400);
    expect(positiveNumber("", 7)).toBe(7);
    expect(positiveNumber("-3", 7)).toBe(7);
    expect(positiveNumber("abc", 7)).toBe(7);
    expect(positiveNumber(undefined, 7)).toBe(7);
  });
});
