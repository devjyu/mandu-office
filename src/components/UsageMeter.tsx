"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AGENT_LABELS, type AgentId } from "@/lib/chat";
import type { UsageSummary } from "@/lib/usage-summary";

const KRW = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const COMPACT = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 });

/** 원 단위 금액. 1원 미만이면 "1원 미만"으로 보여 준다. */
export function formatKrw(value: number): string {
  if (value > 0 && value < 1) return "1원 미만";
  return `${KRW.format(Math.round(value))}원`;
}

/** 예산 대비 사용률(0~1 이상). 예산이 0 이하면 0. */
export function budgetRatio(used: number, budget: number): number {
  return budget > 0 ? Math.max(0, used / budget) : 0;
}

function agentLabel(agent: string): string {
  return Object.prototype.hasOwnProperty.call(AGENT_LABELS, agent)
    ? AGENT_LABELS[agent as AgentId]
    : agent;
}

/** 이번 달 사용률 막대 색: 80% 이상 주의, 100% 이상 초과 */
function barColor(ratio: number): string {
  if (ratio >= 1) return "bg-status-error";
  if (ratio >= 0.8) return "bg-status-busy";
  return "bg-accent";
}

/**
 * 헤더의 크레딧 표시. 오늘 사용액과 이번 달 예산 대비 막대를 보여 주고,
 * 누르면 에이전트별 내역이 펼쳐진다. 금액은 토큰 수 × 모델 단가 × 환율로 계산한 추정치다.
 */
export default function UsageMeter({
  summary,
  error,
}: {
  summary: UsageSummary | null;
  error: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // 바깥을 누르거나 Esc를 누르면 닫는다.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!summary) {
    return (
      <span className="hidden shrink-0 text-[12px] text-muted sm:inline">
        {error ? "사용량 확인 실패" : "사용량 확인 중…"}
      </span>
    );
  }

  const month = summary.monthTotals.costKrw;
  const ratio = budgetRatio(month, summary.budgetKrw);
  const percent = Math.round(ratio * 100);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`API 사용액: 오늘 ${formatKrw(summary.todayTotals.costKrw)}, 이번 달 ${formatKrw(month)}, 예산의 ${percent}%. 에이전트별 내역 보기`}
        onClick={() => setOpen((value) => !value)}
        className="flex h-11 touch-manipulation items-center rounded-full px-0.5 [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-95 motion-reduce:active:scale-100"
      >
        <span className="flex h-8 items-center gap-2 rounded-full border border-wall bg-floor px-2.5 text-[12px] font-medium tabular-nums">
          <span aria-hidden="true">💳</span>
          <span className="hidden sm:inline text-muted">오늘</span>
          <span>{formatKrw(summary.todayTotals.costKrw)}</span>
          <span aria-hidden="true" className="relative h-1.5 w-10 overflow-hidden rounded-full bg-wall sm:w-16">
            <span
              className={`absolute inset-y-0 left-0 rounded-full ${barColor(ratio)}`}
              style={{ width: `${Math.min(100, percent)}%` }}
            />
          </span>
          <span className="hidden text-muted md:inline">{percent}%</span>
        </span>
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="에이전트별 API 사용 내역"
          className="absolute right-0 top-full z-50 mt-1 w-[min(320px,calc(100vw-1.5rem))] rounded-2xl border border-border bg-surface p-3 text-sm shadow-lg"
        >
          <p className="font-semibold">이번 달 API 사용액(추정)</p>
          <p className="mt-1 text-muted tabular-nums">
            {formatKrw(month)} / 예산 {formatKrw(summary.budgetKrw)} ({percent}%)
          </p>
          <p className="text-muted tabular-nums">
            오늘 {formatKrw(summary.todayTotals.costKrw)} · 호출 {summary.todayTotals.calls}회
          </p>
          {summary.agents.length === 0 ? (
            <p className="mt-3 text-muted">이번 달 기록이 아직 없어요.</p>
          ) : (
            <table className="mt-3 w-full text-[13px] tabular-nums">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="pb-1 font-medium">에이전트</th>
                  <th className="pb-1 text-right font-medium">토큰</th>
                  <th className="pb-1 text-right font-medium">금액</th>
                </tr>
              </thead>
              <tbody>
                {summary.agents.map((row) => (
                  <tr key={row.agent} className="border-t border-border">
                    <td className="py-1">{agentLabel(row.agent)}</td>
                    <td className="py-1 text-right text-muted">
                      {COMPACT.format(row.inputTokens + row.outputTokens)}
                    </td>
                    <td className="py-1 text-right">{formatKrw(row.costKrw)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {summary.unpricedModels.length > 0 && (
            <p className="mt-2 text-xs text-status-error">
              가격 미등록(0원으로 계산): {summary.unpricedModels.join(", ")}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            토큰 수 × 모델 단가 × 환율로 계산한 추정치예요. Claude Pro 구독료는 빠져 있어요.
          </p>
        </div>
      )}
    </div>
  );
}
