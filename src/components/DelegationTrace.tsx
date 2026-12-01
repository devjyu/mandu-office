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

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

/**
 * 만두가 하위 에이전트에게 위임한 과정을 접고 펼쳐서 보여 준다.
 * 네이티브 <details>라서 별도 상태 없이 접근성이 기본으로 따라온다. 기본은 접힘.
 */
export default function DelegationTraces({
  traces,
}: {
  traces: DelegationTrace[];
}) {
  if (traces.length === 0) return null;

  // 같은 에이전트에게 여러 번 맡겼어도 요약줄에는 한 번만 보여 준다.
  const names = Array.from(
    new Set(traces.map((trace) => AGENT_LABELS[trace.agent])),
  );
  const failed = traces.filter((trace) => trace.status !== "ok").length;

  return (
    <details className="mt-1.5 w-full max-w-[85%] rounded-xl border border-border bg-surface text-sm">
      <summary className="min-h-10 cursor-pointer px-3 py-2 text-muted [overflow-wrap:anywhere]">
        🔀 위임 {traces.length}건 · {names.join(", ")}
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
