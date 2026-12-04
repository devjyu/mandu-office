"use client";

import { useSyncExternalStore } from "react";
import {
  AGENT_LABELS,
  DEV_TAG,
  DUBU_TAG,
  HODU_TAG,
  KANU_TAG,
  MANDU_TAG,
  MERRY_TAG,
  PIXIE_TAG,
  UYU_TAG,
  type AgentId,
} from "@/lib/chat";
import type { AgentPresence } from "./OfficeMap";

export type AlertKind = "busy" | "error";

export interface AlertItem {
  id: AgentId;
  kind: AlertKind;
}

export interface OfficeDashboardBarProps {
  /** 미완료 보드 할 일 개수. 음수나 NaN은 0으로 취급한다 */
  pendingTaskCount: number;
  /** busy / error 에이전트만 골라서 배지로 보여 준다. idle은 무시한다 */
  presence: Partial<Record<AgentId, AgentPresence>>;
  /** 할 일 배지 탭. 부모가 우측 패널을 ✅ 보드 탭으로 전환한다 */
  onClickTasks: () => void;
  /** 상태 배지 탭. tag는 "#카누"처럼 뒤 공백 없이 전달한다 */
  onSelectAgent?: (tag: string, agent: AgentId) => void;
  className?: string;
}

/** 배지 표시 순서의 기준. OfficeMap의 MAP_ORDER와 같은 고정 순서다. */
const MAP_ORDER = [
  "mandu",
  "dev",
  "pixie",
  "merry",
  "kanu",
  "dubu",
  "hodu",
  "uyu",
] as const satisfies readonly AgentId[];

const AGENT_TAG: Record<AgentId, string> = {
  dev: DEV_TAG,
  pixie: PIXIE_TAG,
  mandu: MANDU_TAG,
  merry: MERRY_TAG,
  kanu: KANU_TAG,
  dubu: DUBU_TAG,
  hodu: HODU_TAG,
  uyu: UYU_TAG,
};

/** 날짜 갱신 주기(ms). 자정을 넘겨도 날짜가 바뀌게 한다. */
const DATE_REFRESH_MS = 60_000;

/** 데스크톱(md 이상)에서 보여 주는 배지 최대 개수 */
const DESKTOP_PILL_LIMIT = 3;

/** AGENT_LABELS("✨ 픽시")를 첫 공백에서 이모지와 이름으로 나눈다. */
function splitLabel(id: AgentId): { emoji: string; name: string } {
  const label = AGENT_LABELS[id];
  const index = label.indexOf(" ");
  if (index < 0) return { emoji: label, name: label };
  return { emoji: label.slice(0, index), name: label.slice(index + 1) };
}

/** error 먼저, 그다음 busy. 각 그룹 안에서는 MAP_ORDER 고정 순서. idle은 제외한다. */
export function summarizeAlerts(
  presence: Partial<Record<AgentId, AgentPresence>>,
): AlertItem[] {
  const errors: AlertItem[] = [];
  const busies: AlertItem[] = [];
  for (const id of MAP_ORDER) {
    const status = presence[id]?.status;
    if (status === "error") errors.push({ id, kind: "error" });
    else if (status === "busy") busies.push({ id, kind: "busy" });
  }
  return [...errors, ...busies];
}

/** KST 기준 "12.4 (금)" 형식의 날짜 */
export function formatKstDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(now);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("month")}.${value("day")} (${value("weekday")})`;
}

/** 탭이 다시 보일 때와 60초마다 날짜를 다시 읽게 한다. */
function subscribeDate(onStoreChange: () => void): () => void {
  const timer = setInterval(onStoreChange, DATE_REFRESH_MS);
  document.addEventListener("visibilitychange", onStoreChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onStoreChange);
  };
}

function getDateSnapshot(): string {
  return formatKstDate(new Date());
}

/** 서버에서는 빈 문자열로 두어 hydration 불일치를 피한다. */
function getServerDateSnapshot(): string {
  return "";
}

const PILL_FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

interface AgentPillProps {
  alert: AlertItem;
  /** 표시 방식 클래스. 첫 배지는 항상 보이고, 나머지는 md 이상에서만 보인다. */
  display: string;
  onSelectAgent?: (tag: string, agent: AgentId) => void;
}

/** busy / error 상태 배지. onSelectAgent가 있을 때만 버튼이 된다. */
function AgentPill({ alert, display, onSelectAgent }: AgentPillProps) {
  const { id, kind } = alert;
  const { emoji, name } = splitLabel(id);
  const isError = kind === "error";
  const statusText = isError ? "오류" : "작업중";

  const pill = (
    <span
      className={`flex h-7 min-w-0 max-w-[9.5rem] items-center gap-1.5 rounded-full border bg-floor px-2.5 text-[12px] font-medium text-foreground ${
        isError ? "border-status-error" : "border-wall"
      }`}
    >
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${
          isError ? "bg-status-error" : "bg-status-busy status-busy"
        }`}
      />
      <span className="truncate">
        <span aria-hidden="true">{emoji}</span> {name} {statusText}
      </span>
    </span>
  );

  if (!onSelectAgent) {
    return (
      <div
        className={`${display} h-11 min-w-0 shrink items-center rounded-full px-0.5`}
      >
        {pill}
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-label={`${name} ${isError ? "오류" : "작업 중"}, 멘션하기`}
      // 입력창 포커스가 빠져 키보드가 내려가지 않게 한다.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelectAgent(AGENT_TAG[id], id)}
      className={`${display} h-11 min-w-0 shrink touch-manipulation items-center rounded-full px-0.5 [-webkit-tap-highlight-color:transparent] active:scale-95 motion-reduce:active:scale-100 ${PILL_FOCUS}`}
    >
      {pill}
    </button>
  );
}

export default function OfficeDashboardBar({
  pendingTaskCount,
  presence,
  onClickTasks,
  onSelectAgent,
  className,
}: OfficeDashboardBarProps) {
  const date = useSyncExternalStore(
    subscribeDate,
    getDateSnapshot,
    getServerDateSnapshot,
  );

  const alerts = summarizeAlerts(presence);
  const pills = alerts.slice(0, DESKTOP_PILL_LIMIT);
  // 모바일은 배지 1개만 보이고, md 이상은 최대 3개가 보인다.
  const mobileExtra = alerts.length - 1;
  const desktopExtra = alerts.length - DESKTOP_PILL_LIMIT;

  const taskCount =
    Number.isFinite(pendingTaskCount) && pendingTaskCount > 0
      ? Math.floor(pendingTaskCount)
      : 0;

  return (
    <div
      className={`flex h-full min-w-0 items-center gap-2 px-3 lg:gap-3 lg:px-4${className ? ` ${className}` : ""}`}
    >
      <div className="flex shrink-0 flex-col leading-tight md:flex-row md:items-baseline md:gap-2">
        <p className="whitespace-nowrap text-[14px] font-semibold text-foreground lg:text-base">
          <span aria-hidden="true">🥟</span> 만두 오피스
        </p>
        <p className="min-h-[1em] whitespace-nowrap text-[11px] text-muted md:text-xs lg:text-[13px]">
          {date}
        </p>
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-end gap-0.5">
        {alerts.length === 0 ? (
          <span className="flex min-w-0 items-center gap-1.5 truncate text-[12px] text-muted">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-status-idle"
            />
            모두 대기 중
          </span>
        ) : (
          <>
            {pills.map((alert, index) => (
              <AgentPill
                key={alert.id}
                alert={alert}
                display={index === 0 ? "inline-flex" : "hidden md:inline-flex"}
                onSelectAgent={onSelectAgent}
              />
            ))}
            {mobileExtra > 0 && (
              <span className="shrink-0 whitespace-nowrap px-1 text-[11px] text-muted md:hidden">
                외 {mobileExtra}명
              </span>
            )}
            {desktopExtra > 0 && (
              <span className="hidden shrink-0 whitespace-nowrap px-1 text-[11px] text-muted md:inline">
                외 {desktopExtra}명
              </span>
            )}
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onClickTasks}
        aria-label={`미완료 할 일 ${taskCount}건, 보드 열기`}
        className={`inline-flex h-11 shrink-0 touch-manipulation items-center rounded-full px-0.5 [-webkit-tap-highlight-color:transparent] active:scale-95 motion-reduce:active:scale-100 ${PILL_FOCUS}`}
      >
        <span
          className={`flex h-8 min-w-14 items-center justify-center gap-1 rounded-full px-3 text-[13px] font-semibold tabular-nums ${
            taskCount > 0
              ? "bg-accent text-[#3b2f2a]"
              : "border border-wall bg-floor text-muted"
          }`}
        >
          <span aria-hidden="true">✅</span>{" "}
          {taskCount > 99 ? "99+" : taskCount}건
        </span>
      </button>
    </div>
  );
}
