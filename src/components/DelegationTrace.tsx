import Linkified from "@/components/Linkified";
import {
  AGENT_LABELS,
  AGENT_NAMES,
  ROOM_LABELS,
  roomForAgent,
  type DelegationStatus,
  type DelegationTrace,
  type RoomId,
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

/** 카드 접힌 줄에 보여 줄 답변 요약: 첫 줄(빈 줄 제외)만, 길면 자른다. 화면에서 한 줄로 말줄임 처리된다. */
export function summarizeReply(reply: string): string {
  const line = reply
    .split("\n")
    .map((part) => part.replace(/^[#>*\-\s]+/, "").trim())
    .find((part) => part.length > 0);
  if (!line) return "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/**
 * 다른 에이전트에게 물어본(ask_agent) 결과를 한 건당 한 줄 카드로 보여 준다.
 * 펼치면 전달한 질문과 받은 답 전체가 보이고, 그 에이전트의 방으로 가서 이어서 물을 수 있다.
 * 네이티브 <details>라서 별도 상태 없이 접근성이 기본으로 따라온다. 기본은 접힘.
 */
function DelegationCard({
  trace,
  currentRoom,
  onOpenRoom,
}: {
  trace: DelegationTrace;
  currentRoom: RoomId;
  onOpenRoom?: (room: RoomId) => void;
}) {
  const ok = trace.status === "ok";
  const targetRoom = roomForAgent(trace.agent);
  // 같은 방이거나 만두에게 물은 경우(만두방에는 위임 대화를 남기지 않는다)는 방 이동 버튼을 숨긴다.
  const canOpen = onOpenRoom && ok && targetRoom !== currentRoom && trace.agent !== "mandu";
  const summary = ok ? summarizeReply(trace.reply) : STATUS_LABEL[trace.status];

  return (
    <details className="group w-full rounded-xl border border-border bg-surface text-sm">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true">🔀</span>
        <span className="shrink-0 font-semibold">{AGENT_LABELS[trace.agent]}</span>
        <span
          role="img"
          aria-label={STATUS_LABEL[trace.status]}
          className={ok ? "text-accent" : "text-red-500"}
        >
          {STATUS_ICON[trace.status]}
        </span>
        <span className={`min-w-0 flex-1 truncate ${ok ? "text-muted" : "text-red-500"}`}>
          {summary}
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-xs text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-2 border-t border-border px-3 py-3">
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
          <span className="font-semibold">→ {AGENT_NAMES[trace.agent]}에게 전달한 질문</span>
          <span>{formatSeconds(trace.ms)}</span>
        </div>
        <p className="whitespace-pre-wrap leading-5 text-muted [overflow-wrap:anywhere]">
          {trace.brief}
        </p>
        <p
          className={`whitespace-pre-wrap leading-5 [overflow-wrap:anywhere] ${ok ? "" : "text-red-500"}`}
        >
          <span aria-hidden="true">← </span>
          <Linkified text={trace.reply} />
        </p>
        {canOpen && (
          <button
            type="button"
            onClick={() => onOpenRoom(targetRoom)}
            className="mt-1 h-9 self-start rounded-full border border-border bg-floor px-3 text-xs font-semibold active:opacity-60"
          >
            {ROOM_LABELS[targetRoom]}에서 이어서 묻기 →
          </button>
        )}
      </div>
    </details>
  );
}

export default function DelegationTraces({
  traces,
  currentRoom,
  onOpenRoom,
}: {
  traces: DelegationTrace[];
  currentRoom: RoomId;
  onOpenRoom?: (room: RoomId) => void;
}) {
  if (traces.length === 0) return null;
  return (
    <ul aria-label={`위임 ${traces.length}건`} className="mt-1.5 flex w-full max-w-[85%] flex-col gap-1.5">
      {traces.map((trace, index) => (
        <li key={index}>
          <DelegationCard trace={trace} currentRoom={currentRoom} onOpenRoom={onOpenRoom} />
        </li>
      ))}
    </ul>
  );
}
