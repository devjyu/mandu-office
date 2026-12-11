"use client";

import { useEffect, useRef } from "react";
import { ROOMS, ROOM_EMOJIS, ROOM_NAMES, type RoomId } from "@/lib/chat";

export interface RoomTabsProps {
  room: RoomId;
  onChangeRoom: (room: RoomId) => void;
  /** 방별 안 읽은 답변 수 */
  unread: Partial<Record<RoomId, number>>;
  /** 응답 대기 중이라 방 전환을 막을 때 true */
  disabled?: boolean;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";

/**
 * 에이전트별 대화방 목록. 가로로 스크롤되는 칩이고, 안 읽은 답변 수를 배지로 보여 준다.
 * 고른 방이 바뀌면 그 칩이 보이도록 스크롤한다(맵에서 캐릭터를 눌러 방을 연 경우).
 */
export default function RoomTabs({ room, onChangeRoom, unread, disabled }: RoomTabsProps) {
  const refs = useRef<Partial<Record<RoomId, HTMLButtonElement | null>>>({});

  useEffect(() => {
    refs.current[room]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [room]);

  return (
    <div className="shrink-0 border-b border-wall bg-surface">
      <div
        role="group"
        aria-label="대화방 선택"
        // 모바일은 한 줄 가로 스크롤, 데스크톱은 줄바꿈해서 모든 방과 안 읽은 배지가 보이게 한다.
        className="flex gap-1.5 overflow-x-auto overscroll-x-contain px-3 py-2 [scrollbar-width:none] lg:flex-wrap lg:overflow-visible [&::-webkit-scrollbar]:hidden"
      >
        {ROOMS.map((id) => {
          const on = id === room;
          const count = unread[id] ?? 0;
          return (
            <button
              key={id}
              ref={(node) => {
                refs.current[id] = node;
              }}
              type="button"
              aria-pressed={on}
              aria-label={`${ROOM_NAMES[id]}방${count > 0 ? `, 안 읽은 답변 ${count}건` : ""}`}
              disabled={disabled && !on}
              // 입력창 포커스가 빠져 키보드가 내려가지 않게 한다.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!on) onChangeRoom(id);
              }}
              className={`relative flex h-9 shrink-0 touch-manipulation items-center gap-1 rounded-full border px-3 text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 [-webkit-tap-highlight-color:transparent] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-40 ${FOCUS_RING} ${
                on
                  ? "border-accent bg-accent text-white"
                  : "border-border bg-surface text-foreground"
              }`}
            >
              <span aria-hidden="true">{ROOM_EMOJIS[id]}</span>
              {ROOM_NAMES[id]}
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className={`min-w-5 rounded-full px-1.5 text-[11px] leading-5 tabular-nums ${
                    on ? "bg-white text-accent" : "bg-status-error text-white"
                  }`}
                >
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {disabled && <p className="sr-only">응답 중에는 대화방을 바꿀 수 없어요</p>}
    </div>
  );
}
