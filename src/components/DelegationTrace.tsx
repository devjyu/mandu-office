import { Fragment } from "react";
import Linkified from "@/components/Linkified";
import {
  AGENT_LABELS,
  type DelegationStatus,
  type DelegationTrace,
} from "@/lib/chat";

const STATUS_LABEL: Record<DelegationStatus, string> = {
  ok: "완료",
  error: "오류",
  timeout: "시간 초과",
};

const STATUS_ICON: Record<DelegationStatus, string> = {
  ok: "✓",
  error: "✕",
  timeout: "⏱",
};

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

/** 요약 줄용 상태 아이콘. 아이콘만으로 뜻이 전달되도록 aria-label을 붙인다. */
function StatusIcon({ status }: { status: DelegationStatus }) {
  return (
    <span role="img" aria-label={STATUS_LABEL[status]}>
      {STATUS_ICON[status]}
    </span>
  );
}

/**
 * 응답한 에이전트가 다른 에이전트에게 물어본(ask_agent) 과정을 접고 펼쳐서 보여 준다.
 * 네이티브 <details>라서 별도 상태 없이 접근성이 기본으로 따라온다. 기본은 접힘.
 */
export default function DelegationTraces({
  traces,
}: {
  traces: DelegationTrace[];
}) {
  if (traces.length === 0) return null;

  // 같은 에이전트·같은 상태는 요약줄에 한 번만 보여 준다.
  // 같은 에이전트가 성공과 실패를 섞어 냈다면 상태별로 각각 보인다.
  const entries = Array.from(
    new Map(
      traces.map((trace) => [`${trace.agent}:${trace.status}`, trace] as const),
    ).values(),
  );
  const failed = traces.filter((trace) => trace.status !== "ok").length;

  return (
    <details className="mt-1.5 w-full max-w-[85%] rounded-xl border border-border bg-surface text-sm">
      <summary className="min-h-10 cursor-pointer px-3 py-2 text-muted [overflow-wrap:anywhere]">
        🔀 위임 {traces.length}건 ·{" "}
        {entries.map((trace, index) => (
          <Fragment key={`${trace.agent}:${trace.status}`}>
            {index > 0 && ", "}
            <span className={trace.status === "ok" ? "" : "text-red-500"}>
              {AGENT_LABELS[trace.agent]} <StatusIcon status={trace.status} />
            </span>
          </Fragment>
        ))}
        {failed > 0 && (
          <span className="text-red-500"> · {failed}건 실패</span>
        )}
      </summary>
      <ol className="flex flex-col gap-3 border-t border-border px-3 py-3">
        {traces.map((trace, index) => {
          const ok = trace.status === "ok";
          return (
            <li key={index} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <span className="font-semibold">
                  → {AGENT_LABELS[trace.agent]}에게
                </span>
                <span className={ok ? "" : "text-red-500"}>
                  <span aria-hidden="true">{STATUS_ICON[trace.status]} </span>
                  {STATUS_LABEL[trace.status]}
                </span>
                <span>{formatSeconds(trace.ms)}</span>
              </div>
              <p className="whitespace-pre-wrap leading-5 text-muted [overflow-wrap:anywhere]">
                {trace.brief}
              </p>
              <p
                className={`whitespace-pre-wrap leading-5 [overflow-wrap:anywhere] ${
                  ok ? "" : "text-red-500"
                }`}
              >
                <span aria-hidden="true">← </span>
                <Linkified text={trace.reply} />
              </p>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
