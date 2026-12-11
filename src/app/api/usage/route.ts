import { isAuthenticated } from "@/lib/auth";
import { kstDay } from "@/lib/chat";
import { parsePriceOverrides } from "@/lib/llm/pricing";
import { getLlmUsageDaily } from "@/lib/supabase";
import {
  DEFAULT_MONTHLY_API_BUDGET_KRW,
  DEFAULT_USD_KRW_RATE,
  positiveNumber,
  summarizeUsage,
} from "@/lib/usage-summary";

/**
 * GET /api/usage → 오늘·이번 달 모델 사용량과 추정 비용(원), 에이전트별 내역.
 * 한국 시간 기준으로 이번 달 1일부터 집계한다.
 */
export async function GET() {
  if (!(await isAuthenticated())) {
    return Response.json({ error: "인증이 필요합니다." }, { status: 401 });
  }

  const today = kstDay();
  const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+09:00`).toISOString();

  try {
    const rows = await getLlmUsageDaily(monthStart);
    return Response.json(
      summarizeUsage(rows, {
        today,
        usdKrwRate: positiveNumber(process.env.USD_KRW_RATE, DEFAULT_USD_KRW_RATE),
        budgetKrw: positiveNumber(
          process.env.MONTHLY_API_BUDGET_KRW,
          DEFAULT_MONTHLY_API_BUDGET_KRW,
        ),
        overrides: parsePriceOverrides(process.env.LLM_PRICES),
      }),
    );
  } catch (error) {
    console.error("[api/usage GET]", error);
    // 잠금을 푼 사용자에게만 보이므로, 원인을 바로 알 수 있게 Supabase 오류 문구를 함께 돌려준다(키는 들어 있지 않다).
    const detail = error instanceof Error ? error.message.slice(0, 300) : undefined;
    return Response.json(
      { error: "사용량을 불러오지 못했습니다.", ...(detail ? { detail } : {}) },
      { status: 502 },
    );
  }
}
