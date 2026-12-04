"use client";

import {
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { RoomId } from "@/lib/chat";

export type PanelTab = "chat" | "board";

export interface OfficePanelProps {
  tab: PanelTab;
  onChangeTab: (tab: PanelTab) => void;
  room: RoomId;
  onChangeRoom: (room: RoomId) => void;
  /** 응답 대기 중 등 방 전환을 막아야 할 때 true */
  roomDisabled?: boolean;
  /** 💬 회의실 탭 내용. 항상 마운트된다 */
  chat: ReactNode;
  /** ✅ 보드 탭 내용. 항상 마운트된다 */
  board: ReactNode;
  className?: string;
}

/** 탭 표시 순서. 방향키 이동의 기준이다. */
const PANEL_TABS = ["chat", "board"] as const satisfies readonly PanelTab[];

const TAB_LABEL: Record<PanelTab, { emoji: string; name: string }> = {
  chat: { emoji: "💬", name: "회의실" },
  board: { emoji: "✅", name: "보드" },
};

/** 회의실 서브 토글 표시 순서 */
const ROOM_ORDER = ["general", "dev"] as const satisfies readonly RoomId[];

const ROOM_LABEL: Record<RoomId, { emoji: string; name: string }> = {
  general: { emoji: "🥟", name: "총괄" },
  dev: { emoji: "🧑‍💻", name: "개발" },
};

/**
 * 탭 바에서 키를 눌렀을 때 이동할 탭을 돌려준다.
 * ArrowLeft / ArrowRight는 양 끝에서 반대쪽으로 순환하고, Home / End는 처음 / 끝으로 간다.
 * 처리하지 않는 키는 null이다.
 */
export function getNextPanelTab(
  current: PanelTab,
  key: string,
): PanelTab | null {
  const last = PANEL_TABS.length - 1;
  const index = PANEL_TABS.indexOf(current);
  switch (key) {
    case "ArrowLeft":
      return PANEL_TABS[index <= 0 ? last : index - 1];
    case "ArrowRight":
      return PANEL_TABS[index >= last ? 0 : index + 1];
    case "Home":
      return PANEL_TABS[0];
    case "End":
      return PANEL_TABS[last];
    default:
      return null;
  }
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-accent";

export default function OfficePanel({
  tab,
  onChangeTab,
  room,
  onChangeRoom,
  roomDisabled,
  chat,
  board,
  className,
}: OfficePanelProps) {
  const uid = useId();
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<PanelTab, HTMLButtonElement | null>>({
    chat: null,
    board: null,
  });

  const tabId = (id: PanelTab) => `${uid}-tab-${id}`;
  const panelId = (id: PanelTab) => `${uid}-panel-${id}`;
  const hintId = `${uid}-room-hint`;
  const isRoomLocked = roomDisabled === true;

  /**
   * 탭을 바꾼다. 전환 전에 포커스 중인 요소(입력창 등)를 blur해서
   * hidden 처리되는 패널 안에 포커스가 남지 않게 한다.
   * 포커스가 탭 바 버튼에 있을 때는 그대로 둬서 키보드 사용자가 위치를 잃지 않게 한다.
   */
  const selectTab = (next: PanelTab) => {
    if (next === tab) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !tablistRef.current?.contains(active)
    ) {
      active.blur();
    }
    onChangeTab(next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = getNextPanelTab(tab, event.key);
    if (next === null) return;
    event.preventDefault();
    if (next === tab) return;
    selectTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      className={`flex h-full min-h-0 flex-col${className ? ` ${className}` : ""}`}
    >
      <div
        ref={tablistRef}
        role="tablist"
        aria-label="패널 전환"
        className="flex h-11 shrink-0 border-b border-wall bg-surface"
      >
        {PANEL_TABS.map((id) => {
          const active = id === tab;
          const { emoji, name } = TAB_LABEL[id];
          return (
            <button
              key={id}
              ref={(node) => {
                tabRefs.current[id] = node;
              }}
              type="button"
              role="tab"
              id={tabId(id)}
              aria-selected={active}
              aria-controls={panelId(id)}
              tabIndex={active ? 0 : -1}
              onClick={() => selectTab(id)}
              onKeyDown={handleTabKeyDown}
              className={`relative h-11 flex-1 touch-manipulation text-[14px] font-semibold transition-colors duration-150 [-webkit-tap-highlight-color:transparent] active:bg-floor motion-reduce:transition-none focus-visible:-outline-offset-2 ${FOCUS_RING} ${
                active
                  ? "text-foreground after:absolute after:inset-x-6 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-accent"
                  : "text-muted"
              }`}
            >
              <span aria-hidden="true">{emoji}</span> {name}
            </button>
          );
        })}
      </div>

      {tab === "chat" && (
        <div className="flex h-11 shrink-0 items-center border-b border-wall bg-surface px-3">
          <div
            role="group"
            aria-label="대화방 선택"
            aria-describedby={isRoomLocked ? hintId : undefined}
            className="flex h-8 w-full rounded-full border border-wall bg-floor p-0.5"
          >
            {ROOM_ORDER.map((id) => {
              const on = id === room;
              const { emoji, name } = ROOM_LABEL[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  disabled={isRoomLocked && !on}
                  // 입력창 포커스가 빠져 키보드가 내려가지 않게 한다.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (!on) onChangeRoom(id);
                  }}
                  className={`relative flex h-full flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold transition-colors duration-150 [-webkit-tap-highlight-color:transparent] before:absolute before:inset-x-0 before:-inset-y-[9px] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-offset-1 ${FOCUS_RING} disabled:opacity-40 ${
                    on
                      ? "bg-surface text-foreground shadow-sm ring-1 ring-wall"
                      : "text-muted"
                  }`}
                >
                  <span aria-hidden="true">{emoji}</span>
                  {name}
                  {on && isRoomLocked && (
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full bg-status-busy status-busy"
                    />
                  )}
                </button>
              );
            })}
          </div>
          {isRoomLocked && (
            <p id={hintId} className="sr-only">
              응답 중에는 대화방을 바꿀 수 없어요
            </p>
          )}
        </div>
      )}

      {/* 두 슬롯은 항상 마운트해 입력 중인 글과 진행 중인 요청을 유지한다. */}
      <div
        role="tabpanel"
        id={panelId("chat")}
        aria-labelledby={tabId("chat")}
        className={`min-h-0 flex-1 flex-col ${tab === "chat" ? "flex" : "hidden"}`}
      >
        {chat}
      </div>
      <div
        role="tabpanel"
        id={panelId("board")}
        aria-labelledby={tabId("board")}
        className={`min-h-0 flex-1 flex-col ${tab === "board" ? "flex" : "hidden"}`}
      >
        {board}
      </div>
    </div>
  );
}
