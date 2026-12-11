/**
 * 모델별 토큰 단가와 비용 추정. 크레딧 헤더(/api/usage)가 llm_usage 합계에 곱해 쓴다.
 * 서버와 클라이언트가 함께 import할 수 있도록 다른 모듈에 의존하지 않는다.
 *
 * 단가는 표준 요금(캐시·배치 할인 없음, 짧은 프롬프트 구간)의 1M 토큰당 달러다. 2026-12-11 기준.
 * - Claude: Anthropic 모델 표(2026-11-03 갱신본)
 * - OpenAI: https://developers.openai.com/api/docs/pricing
 * - Gemini: https://aistudio.google.com/docs/pricing
 * 표에 없는 모델은 LLM_PRICES 환경변수로 더하거나 덮어쓴다. 그래도 없으면 비용 0으로 두고 '가격 미등록'으로 표시한다.
 */

export interface ModelPrice {
  /** 입력 1M 토큰당 달러 */
  input: number;
  /** 출력 1M 토큰당 달러 */
  output: number;
  /** 이 한국 날짜('YYYY-MM-DD')부터 적용. 없으면 처음부터. */
  since?: string;
}

/**
 * 모델 id 접두사별 단가. 가장 긴 접두사가 이긴다(gpt-5.4-mini가 gpt-5.4보다 먼저).
 * 같은 접두사에 since가 다른 항목을 여러 개 두면 그날 적용되는 가장 최근 항목을 쓴다.
 */
export const MODEL_PRICES: Record<string, ModelPrice[]> = {
  // Claude
  "claude-fable-5-2": [{ input: 8, output: 40 }],
  "claude-fable-5-1": [{ input: 10, output: 50 }],
  "claude-fable-5": [{ input: 10, output: 50 }],
  "claude-opus-5-5": [{ input: 4, output: 20 }],
  "claude-opus-5": [{ input: 5, output: 25 }],
  "claude-opus-4": [{ input: 5, output: 25 }],
  "claude-sonnet-5-5": [{ input: 2, output: 10 }],
  "claude-sonnet-5": [{ input: 2, output: 10 }],
  "claude-sonnet-4": [{ input: 3, output: 15 }],
  // 100K 토큰 이하 프롬프트 기준. 넘으면 0.50 / 2.50
  "claude-haiku-5-5": [{ input: 0.1, output: 0.5 }],
  "claude-haiku-4-5": [{ input: 1, output: 5 }],
  // OpenAI
  "gpt-6.2-astra": [{ input: 8, output: 40 }],
  "gpt-6.2-sol": [{ input: 2, output: 10 }],
  "gpt-6-astra": [{ input: 10, output: 50 }],
  "gpt-6.1-sol": [{ input: 2, output: 10 }],
  "gpt-6.1-terra": [{ input: 1, output: 5 }],
  "gpt-6-luna": [{ input: 0.1, output: 0.5 }],
  "gpt-6-sol": [{ input: 2, output: 10 }],
  "gpt-5.6-sol": [{ input: 5, output: 30 }],
  "gpt-5.6-terra": [{ input: 2, output: 12 }],
  "gpt-5.6-luna": [{ input: 0.2, output: 1.2 }],
  "gpt-5.5-pro": [{ input: 30, output: 180 }],
  "gpt-5.5": [{ input: 5, output: 30 }],
  "gpt-5.4-pro": [{ input: 30, output: 180 }],
  "gpt-5.4-mini": [{ input: 0.75, output: 4.5 }],
  "gpt-5.4-nano": [{ input: 0.2, output: 1.25 }],
  "gpt-5.4": [{ input: 2.5, output: 15 }],
  "gpt-5.2-pro": [{ input: 21, output: 168 }],
  "gpt-5.2": [{ input: 1.75, output: 14 }],
  "gpt-5.1": [{ input: 1.25, output: 10 }],
  "gpt-4.1-mini": [{ input: 0.4, output: 1.6 }],
  "gpt-4.1": [{ input: 2, output: 8 }],
  "gpt-4o-mini": [{ input: 0.15, output: 0.6 }],
  "gpt-4o": [{ input: 2.5, output: 10 }],
  // Gemini
  "gemini-4-carbon": [{ input: 4, output: 20 }],
  "gemini-4-neon": [{ input: 3, output: 15 }],
  "gemini-4-hydrogen": [{ input: 1.5, output: 7.5 }],
  "gemini-4-argon": [{ input: 4, output: 20 }],
  // 3.8·3.6 Flash는 2027-01-01부터 인상된다.
  "gemini-3.8-flash": [
    { input: 0.75, output: 3.75 },
    { input: 1.5, output: 7.5, since: "2027-01-01" },
  ],
  "gemini-3.6-flash": [
    { input: 0.75, output: 3.75 },
    { input: 1.5, output: 7.5, since: "2027-01-01" },
  ],
  "gemini-3.5-flash-lite": [{ input: 0.3, output: 2.5 }],
  "gemini-3.1-flash-lite": [{ input: 0.25, output: 1.5 }],
  "gemini-3.1-pro": [{ input: 2, output: 12 }],
  "gemini-3-flash": [{ input: 0.5, output: 3 }],
  "gemini-2.5-flash-lite": [{ input: 0.1, output: 0.4 }],
};

/** 모델 id에서 앞의 provider 접두사('openai:')와 'models/'를 떼고 소문자로 바꾼다. */
function normalizeModel(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/^(claude|openai|gemini):/, "")
    .replace(/^models\//, "");
}

/**
 * LLM_PRICES 환경변수(JSON)를 읽는다. 형식: {"모델 id 접두사": [입력 달러, 출력 달러], ...}
 * 형식이 틀린 항목은 버린다.
 */
export function parsePriceOverrides(raw: string | undefined): Record<string, ModelPrice[]> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const result: Record<string, ModelPrice[]> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!Array.isArray(value) || value.length !== 2) continue;
    const [input, output] = value;
    if (typeof input !== "number" || typeof output !== "number") continue;
    if (!(input >= 0) || !(output >= 0)) continue;
    result[normalizeModel(key)] = [{ input, output }];
  }
  return result;
}

/** day(한국 날짜)에 적용되는 단가. 표에 없으면 null. overrides가 기본 표보다 우선한다. */
export function findPrice(
  model: string,
  day: string,
  overrides: Record<string, ModelPrice[]> = {},
): ModelPrice | null {
  const id = normalizeModel(model);
  const table = { ...MODEL_PRICES, ...overrides };
  let bestKey: string | null = null;
  for (const key of Object.keys(table)) {
    if (id.startsWith(key) && (bestKey === null || key.length > bestKey.length)) {
      bestKey = key;
    }
  }
  if (bestKey === null) return null;
  const applicable = table[bestKey]
    .filter((price) => !price.since || price.since <= day)
    .sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
  return applicable.at(-1) ?? null;
}

/** 토큰 수와 단가로 달러 비용을 계산한다. */
export function costUsd(price: ModelPrice, inputTokens: number, outputTokens: number): number {
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}
