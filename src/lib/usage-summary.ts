/**
 * 크레딧 헤더에 보여 줄 사용량 요약. llm_usage_daily 행에 모델 단가를 곱해 원화로 바꾼다.
 * 서버(/api/usage)가 계산하고, 클라이언트는 타입만 가져다 쓴다.
 */
import { costUsd, findPrice, type ModelPrice } from "@/lib/llm/pricing";

/** 기본 환율(원/달러). USD_KRW_RATE로 바꾼다. 비용은 어디까지나 추정치다. */
export const DEFAULT_USD_KRW_RATE = 1_450;
/** 기본 월 API 예산(원). 전체 예산 10만 원에서 Claude Pro 구독(약 3만 원)을 뺀 값. MONTHLY_API_BUDGET_KRW로 바꾼다. */
export const DEFAULT_MONTHLY_API_BUDGET_KRW = 70_000;

export interface UsageDailyInput {
  day: string;
  agent: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  calls: number;
}

export interface UsageTotals {
  costKrw: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface AgentUsage extends UsageTotals {
  agent: string;
}

export interface UsageSummary {
  /** 한국 날짜 'YYYY-MM-DD' */
  today: string;
  todayTotals: UsageTotals;
  monthTotals: UsageTotals;
  /** 월 API 예산(원) */
  budgetKrw: number;
  /** 이번 달 에이전트별 합계. 비용 큰 순 */
  agents: AgentUsage[];
  /** 단가표에 없어 비용 0으로 계산된 모델 */
  unpricedModels: string[];
}

function emptyTotals(): UsageTotals {
  return { costKrw: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
}

function add(totals: UsageTotals, costKrw: number, row: UsageDailyInput): void {
  totals.costKrw += costKrw;
  totals.inputTokens += row.input_tokens;
  totals.outputTokens += row.output_tokens;
  totals.calls += row.calls;
}

/** 환경변수의 양수 값을 읽는다. 비었거나 잘못되면 기본값. */
export function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** rows는 이번 달 1일(한국 시간) 이후의 행이다. */
export function summarizeUsage(
  rows: UsageDailyInput[],
  options: {
    today: string;
    usdKrwRate: number;
    budgetKrw: number;
    overrides?: Record<string, ModelPrice[]>;
  },
): UsageSummary {
  const todayTotals = emptyTotals();
  const monthTotals = emptyTotals();
  const byAgent = new Map<string, AgentUsage>();
  const unpriced = new Set<string>();

  for (const row of rows) {
    const price = findPrice(row.model, row.day, options.overrides);
    if (!price) unpriced.add(row.model);
    const costKrw = price
      ? costUsd(price, row.input_tokens, row.output_tokens) * options.usdKrwRate
      : 0;

    add(monthTotals, costKrw, row);
    if (row.day === options.today) add(todayTotals, costKrw, row);

    let agent = byAgent.get(row.agent);
    if (!agent) {
      agent = { agent: row.agent, ...emptyTotals() };
      byAgent.set(row.agent, agent);
    }
    add(agent, costKrw, row);
  }

  return {
    today: options.today,
    todayTotals,
    monthTotals,
    budgetKrw: options.budgetKrw,
    agents: [...byAgent.values()].sort(
      (a, b) => b.costKrw - a.costKrw || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens),
    ),
    unpricedModels: [...unpriced].sort(),
  };
}
