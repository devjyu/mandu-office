"use client";

import { useId, useState } from "react";
import Linkified from "@/components/Linkified";
import {
  AGENT_LABELS,
  type DelegationStatus,
  type DelegationTrace as Trace,
} from "@/lib/chat";

const STATUS_LABEL: Record<DelegationStatus, string> = {
  ok: "완료",
  error: "실패",
  timeout: "시간 초과",
};

const STATUS_ICON: Record<DelegationStatus, string> = {
  ok: "✓",
  error: "✕",
  timeout: "⏱",
};

/** 밀리초를 '3.2초' 형태로 바꾼다. */
function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

/**
 * 만두가 다른 에이전트에게 위임한 과정을 접고 펼쳐 보여 준다.
 * 기본은 접힌 상태이며, 접힌 줄에는 건수와 에이전트별 결과만 요약한다.
 */
export default function DelegationTrace({ traces }: { traces: Trace[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (traces.length === 0) return null;

  return (
    <div className="mt-1.5 w-full max-w-[85%] text-xs">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-start gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-left text-muted active:opacity-60"
      >
        <span aria-hidden="true" className="shrink-0">
          {open ? "▾" : "▸"}
        </span>
        <span className="flex flex-wrap gap-x-2 gap-y-0.5">
          <span className="font-medium">위임 {traces.length}건</span>
          {traces.map((trace, index) => (
            <span
              key={index}
              className={trace.status === "ok" ? "" : "text-red-500"}
            >
              {AGENT_LABELS[trace.agent]}{" "}
              <span aria-hidden="true">{STATUS_ICON[trace.status]}</span>
              <span className="sr-only">{STATUS_LABEL[trace.status]}</span>
            </span>
          ))}
        </span>
      </button>

      {open && (
        <ul id={panelId} className="mt-1.5 flex flex-col gap-2">
          {traces.map((trace, index) => {
            const failed = trace.status !== "ok";
            return (
              <li
                key={index}
                className="rounded-lg border border-border bg-surface px-3 py-2"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {AGENT_LABELS[trace.agent]}
                  </span>
                  <span className={failed ? "text-red-500" : "text-muted"}>
                    {STATUS_ICON[trace.status]} {STATUS_LABEL[trace.status]} ·{" "}
                    {formatSeconds(trace.ms)}
                  </span>
                </div>
                <p className="text-muted">만두의 요청</p>
                <p className="mb-1.5 leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <Linkified text={trace.brief} />
                </p>
                <p className="text-muted">받은 답변</p>
                <p
                  className={`leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] ${
                    failed ? "text-red-500" : ""
                  }`}
                >
                  <Linkified text={trace.reply} />
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
