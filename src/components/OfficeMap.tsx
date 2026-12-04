"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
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

export type AgentStatus = "idle" | "busy" | "error";

export interface AgentPresence {
  status: AgentStatus;
  /** 말풍선 문구. 없으면 표시 안 함. 14자 안팎 권장(넘으면 말줄임) */
  bubble?: string;
  /** true면 MANDU MEETING에 앉는다. 다중 위임 시 부모가 계산해서 넘긴다 */
  inMeeting?: boolean;
}

export interface OfficeMapProps {
  /** 없는 에이전트는 { status: "idle" }로 취급 */
  presence: Partial<Record<AgentId, AgentPresence>>;
  /** 캐릭터 탭 시 호출. tag는 "#픽시"처럼 뒤 공백 없이 전달 */
  onSelectAgent: (tag: string, agent: AgentId) => void;
  className?: string;
}

export type AgentPlace = "desk" | "rest" | "meeting";

/** 맵에 표시하는 순서. 데스크는 행 우선(2열)으로 배치한다. 재정렬하면 오탭이 생기니 고정한다. */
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

/** 회의실 좌석(6석, 행 우선 2×3). dev와 pixie는 좌석이 없어 데스크에 남는다. */
const MEETING_SEATS = [
  "mandu",
  "merry",
  "kanu",
  "dubu",
  "hodu",
  "uyu",
] as const satisfies readonly AgentId[];

const SEAT_IDS: readonly AgentId[] = MEETING_SEATS;

/** 대기 중인 에이전트가 머무는 곳. "desk"로 바꾸면 자리에서 대기한다. */
const IDLE_PLACE: "rest" | "desk" = "rest";

/** 탭 확인 말풍선 표시 시간(ms) */
const TAP_BUBBLE_MS = 1200;

/** 말풍선 동시 노출 상한 */
const MOBILE_BUBBLE_LIMIT = 2;
const DESKTOP_BUBBLE_LIMIT = 4;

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

const STATUS_TEXT: Record<AgentStatus, string> = {
  idle: "대기 중",
  busy: "응답 중",
  error: "오류",
};

const PLACE_TEXT: Record<AgentPlace, string> = {
  desk: "데스크",
  rest: "휴식 방석",
  meeting: "회의실",
};

/**
 * 에이전트가 어디에 있는지 정한다. 우선순위: 회의실 > 데스크(busy, error) > 대기 장소.
 * agent를 넘기면 회의 좌석이 없는 에이전트(dev, pixie)의 inMeeting은 무시한다.
 */
export function getPlace(p?: AgentPresence, agent?: AgentId): AgentPlace {
  if (p?.inMeeting && (agent === undefined || SEAT_IDS.includes(agent))) {
    return "meeting";
  }
  if (p && (p.status === "busy" || p.status === "error")) return "desk";
  return IDLE_PLACE;
}

/** AGENT_LABELS("✨ 픽시")를 첫 공백에서 이모지와 이름으로 나눈다. */
function splitLabel(id: AgentId): { emoji: string; name: string } {
  const label = AGENT_LABELS[id];
  const index = label.indexOf(" ");
  if (index < 0) return { emoji: label, name: label };
  return { emoji: label.slice(0, index), name: label.slice(index + 1) };
}

function rugStyle(id: AgentId): CSSProperties {
  return {
    "--rug": `var(--rug-${id})`,
    "--glow": `var(--rug-${id})`,
  } as CSSProperties;
}

interface BubbleInfo {
  text: string;
  rank: number;
}

/** 말풍선 후보를 우선순위(탭 확인 > error > busy)로 줄 세운다. */
function pickBubbles(
  presence: OfficeMapProps["presence"],
  tappedId: AgentId | null,
): Map<AgentId, BubbleInfo> {
  const candidates: {
    id: AgentId;
    text: string;
    priority: number;
    order: number;
  }[] = [];
  MAP_ORDER.forEach((id, order) => {
    const p = presence[id];
    if (id === tappedId) {
      candidates.push({ id, text: `${AGENT_TAG[id]} 추가`, priority: 0, order });
    } else if (p?.bubble && p.status === "error") {
      candidates.push({ id, text: p.bubble, priority: 1, order });
    } else if (p?.bubble && p.status === "busy") {
      candidates.push({ id, text: p.bubble, priority: 2, order });
    }
  });
  candidates.sort((a, b) => a.priority - b.priority || a.order - b.order);
  return new Map(
    candidates.map(
      (candidate, rank) =>
        [candidate.id, { text: candidate.text, rank }] as const,
    ),
  );
}

/** 말풍선 가시성. 모바일 2개, 데스크톱 4개까지만 보인다. */
function bubbleVisibility(rank: number): string {
  if (rank < MOBILE_BUBBLE_LIMIT) return "block";
  if (rank < DESKTOP_BUBBLE_LIMIT) return "hidden lg:block";
  return "hidden";
}

type BubbleV = "above" | "below";
type BubbleH = "start" | "center" | "end";

/** 가장자리에서 잘리지 않도록 위치에 따라 말풍선 방향과 정렬을 정한다. */
function bubblePos(
  place: AgentPlace,
  id: AgentId,
): { v: BubbleV; h: BubbleH } {
  if (place === "desk") {
    const index = MAP_ORDER.findIndex((agent) => agent === id);
    return { v: index < 2 ? "below" : "above", h: index % 2 === 0 ? "start" : "center" };
  }
  if (place === "rest") {
    const index = MAP_ORDER.findIndex((agent) => agent === id);
    const last = MAP_ORDER.length - 1;
    return {
      v: "above",
      h: index === 0 ? "start" : index === last ? "end" : "center",
    };
  }
  const seat = SEAT_IDS.indexOf(id);
  return {
    v: seat < 2 ? "below" : "above",
    h: seat % 2 === 1 ? "end" : "center",
  };
}

const BUBBLE_V: Record<BubbleV, string> = {
  above: "bottom-full mb-1.5",
  below: "top-full mt-1.5",
};

const BUBBLE_H: Record<BubbleH, string> = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
};

const TAIL_V: Record<BubbleV, string> = {
  above: "-bottom-[3px] border-b border-r",
  below: "-top-[3px] border-l border-t",
};

const TAIL_H: Record<BubbleH, string> = {
  start: "left-[19px] lg:left-[25px]",
  center: "left-1/2 -translate-x-1/2",
  end: "right-[19px] lg:right-[25px]",
};

const DOT_STYLE: Record<AgentStatus, string> = {
  idle: "size-2.5 bg-status-idle lg:size-3",
  busy: "size-2.5 bg-status-busy status-busy lg:size-3",
  error:
    "size-3.5 bg-status-error text-[9px] font-bold leading-none text-white lg:size-4",
};

/** 상태 점. 색 외에 error는 `!` 모양도 함께 쓴다. */
function StatusDot({
  status,
  position,
}: {
  status: AgentStatus;
  position: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`absolute grid place-items-center rounded-full ring-2 ring-floor ${position} ${DOT_STYLE[status]}`}
    >
      {status === "error" ? "!" : null}
    </span>
  );
}

/** 러그 배경층. 투명도는 이 층에만 걸어 글로우와 캐릭터가 흐려지지 않게 한다. */
function RugLayer({ rounded }: { rounded: string }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute inset-0 border border-dashed border-[color:var(--rug)] bg-[color:var(--rug)] opacity-[var(--rug-opacity)] ${rounded}`}
    />
  );
}

function describe(id: AgentId, status: AgentStatus, place: AgentPlace): string {
  return `${splitLabel(id).name} 멘션하기, ${STATUS_TEXT[status]}, ${PLACE_TEXT[place]}`;
}

interface AvatarProps {
  id: AgentId;
  place: AgentPlace;
  status: AgentStatus;
  bubble?: BubbleInfo;
  onSelect: (id: AgentId) => void;
}

/** 맵 위의 캐릭터 버튼과 말풍선 */
function Avatar({ id, place, status, bubble, onSelect }: AvatarProps) {
  const { emoji } = splitLabel(id);
  const pos = bubblePos(place, id);
  return (
    <div className="relative size-11 lg:size-14">
      <button
        type="button"
        aria-label={describe(id, status, place)}
        // 키보드가 올라와 있을 때 입력창 포커스가 빠지지 않게 한다.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onSelect(id)}
        className={`relative grid size-11 touch-manipulation select-none place-items-center rounded-full transition-transform duration-100 [-webkit-tap-highlight-color:transparent] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none lg:size-14 ${
          status === "error" ? "ring-2 ring-status-error" : ""
        }`}
      >
        <span
          aria-hidden="true"
          className="text-[28px] leading-none lg:text-[34px]"
        >
          {emoji}
        </span>
        <StatusDot status={status} position="bottom-0.5 right-0.5" />
        {place === "rest" && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 right-0 text-[10px] font-bold leading-none text-muted motion-safe:animate-pulse"
          >
            Zz
          </span>
        )}
      </button>
      {bubble && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute z-20 w-max max-w-[120px] rounded-xl border border-wall bg-surface px-2 py-1 text-[11px] leading-tight text-foreground shadow-sm ${bubbleVisibility(bubble.rank)} ${BUBBLE_V[pos.v]} ${BUBBLE_H[pos.h]}`}
        >
          <span className="block truncate">{bubble.text}</span>
          <span
            className={`absolute size-1.5 rotate-45 border-wall bg-surface ${TAIL_V[pos.v]} ${TAIL_H[pos.h]}`}
          />
        </div>
      )}
    </div>
  );
}

interface CellProps {
  id: AgentId;
  presence?: AgentPresence;
  bubble?: BubbleInfo;
  onSelect: (id: AgentId) => void;
}

/** 개인 데스크. 러그는 에이전트가 자리를 비워도 항상 보인다. */
function DeskCell({ id, presence, bubble, onSelect }: CellProps) {
  const status = presence?.status ?? "idle";
  const place = getPlace(presence, id);
  const atDesk = place === "desk";
  return (
    <div
      style={rugStyle(id)}
      className={`relative flex items-center justify-center gap-1 rounded-xl ${
        atDesk && status === "busy" ? "rug-glow" : ""
      } ${bubble ? "z-10" : ""}`}
    >
      <RugLayer rounded="rounded-xl" />
      {atDesk && (
        <Avatar
          id={id}
          place={place}
          status={status}
          bubble={bubble}
          onSelect={onSelect}
        />
      )}
      <span className="relative hidden text-[11px] font-semibold leading-none text-foreground @md/map:block">
        {splitLabel(id).name}
      </span>
      {atDesk && status === "busy" && (
        <span
          aria-hidden="true"
          className="absolute bottom-0.5 right-1 hidden text-sm leading-none @md/map:block"
        >
          💻
        </span>
      )}
    </div>
  );
}

/** 휴식 방석 한 칸. 에이전트마다 고정 칸을 가진다. */
function RestCell({ id, presence, bubble, onSelect }: CellProps) {
  const status = presence?.status ?? "idle";
  const place = getPlace(presence, id);
  return (
    <div className={`relative grid place-items-center ${bubble ? "z-10" : ""}`}>
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 size-10 rounded-full bg-floor lg:size-12"
      />
      {place === "rest" && (
        <div className="col-start-1 row-start-1">
          <Avatar
            id={id}
            place={place}
            status={status}
            bubble={bubble}
            onSelect={onSelect}
          />
        </div>
      )}
    </div>
  );
}

/** 회의실 좌석 한 칸. 좌석 밑 미니 러그는 항상 보이고, busy일 때 글로우가 켜진다. */
function SeatCell({ id, presence, bubble, onSelect }: CellProps) {
  const status = presence?.status ?? "idle";
  const place = getPlace(presence, id);
  const seated = place === "meeting";
  return (
    <div
      style={rugStyle(id)}
      className={`relative grid place-items-center ${bubble ? "z-10" : ""}`}
    >
      <div
        className={`relative col-start-1 row-start-1 size-10 rounded-full ${
          seated && status === "busy" ? "rug-glow" : ""
        }`}
      >
        <RugLayer rounded="rounded-full" />
      </div>
      {seated && (
        <div className="col-start-1 row-start-1">
          <Avatar
            id={id}
            place={place}
            status={status}
            bubble={bubble}
            onSelect={onSelect}
          />
        </div>
      )}
      <span className="absolute inset-x-0 bottom-0 hidden text-center text-[10px] font-semibold leading-none text-foreground @md/map:block">
        {splitLabel(id).name}
      </span>
    </div>
  );
}

/** 키보드 모드의 스트립 아이템. 말풍선은 띄우지 않는다. */
function StripItem({
  id,
  presence,
  onSelect,
}: {
  id: AgentId;
  presence?: AgentPresence;
  onSelect: (id: AgentId) => void;
}) {
  const status = presence?.status ?? "idle";
  const place = getPlace(presence, id);
  const { emoji, name } = splitLabel(id);
  return (
    <button
      type="button"
      aria-label={describe(id, status, place)}
      style={rugStyle(id)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(id)}
      className="flex h-14 min-w-[52px] shrink-0 touch-manipulation select-none snap-start flex-col items-center justify-center gap-0.5 rounded-xl transition-transform duration-100 [-webkit-tap-highlight-color:transparent] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
    >
      <span
        className={`relative grid size-9 place-items-center rounded-full ring-2 ${
          status === "error" ? "ring-status-error" : "ring-[color:var(--rug)]"
        } ${status === "busy" ? "rug-glow" : ""}`}
      >
        <RugLayer rounded="rounded-full border-0" />
        <span
          aria-hidden="true"
          className="relative text-xl leading-none"
        >
          {emoji}
        </span>
        <StatusDot status={status} position="-bottom-0.5 -right-0.5" />
      </span>
      <span
        aria-hidden="true"
        className="text-[11px] font-semibold leading-none text-foreground"
      >
        {name}
      </span>
    </button>
  );
}

/** 스크린리더용 상태 요약. 상태가 바뀔 때만 문구가 달라진다. */
function summarize(presence: OfficeMapProps["presence"]): string {
  const names = (match: (id: AgentId) => boolean) =>
    MAP_ORDER.filter(match)
      .map((id) => splitLabel(id).name)
      .join(", ");
  const busy = names((id) => presence[id]?.status === "busy");
  const error = names((id) => presence[id]?.status === "error");
  const meeting = names((id) => getPlace(presence[id], id) === "meeting");
  return [
    busy && `응답 중: ${busy}`,
    error && `오류: ${error}`,
    meeting && `회의 중: ${meeting}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function OfficeMap({
  presence,
  onSelectAgent,
  className,
}: OfficeMapProps) {
  const [tappedId, setTappedId] = useState<AgentId | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  // unmount 시 탭 확인 말풍선 타이머를 정리한다.
  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    };
  }, []);

  const select = (id: AgentId) => {
    onSelectAgent(AGENT_TAG[id], id);
  };

  // 맵 위 캐릭터는 탭 확인 말풍선도 함께 띄운다. 다시 탭하면 타이머를 리셋한다.
  const selectOnMap = (id: AgentId) => {
    select(id);
    if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    setTappedId(id);
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      setTappedId(null);
    }, TAP_BUBBLE_MS);
  };

  const bubbles = pickBubbles(presence, tappedId);
  const anyMeeting = MAP_ORDER.some(
    (id) => getPlace(presence[id], id) === "meeting",
  );

  return (
    <div
      className={`absolute inset-0${className ? ` ${className}` : ""}`}
    >
      {/* 기본 맵. 키보드가 올라오면 숨기고 스트립을 보여 준다. */}
      <div className="h-full w-full transition-opacity duration-150 group-data-[kb=true]/shell:invisible group-data-[kb=true]/shell:opacity-0 motion-reduce:transition-none lg:flex lg:items-center lg:justify-center">
        <div className="grid h-full w-full grid-cols-12 grid-rows-8 gap-1.5 p-2 lg:aspect-[3/2] lg:h-auto lg:max-h-full lg:max-w-[900px] lg:p-3">
          <div
            role="group"
            aria-label="개인 데스크"
            className="col-span-4 col-start-1 row-span-6 row-start-1 grid grid-cols-2 grid-rows-4 gap-1.5"
          >
            {MAP_ORDER.map((id) => (
              <DeskCell
                key={id}
                id={id}
                presence={presence[id]}
                bubble={bubbles.get(id)}
                onSelect={selectOnMap}
              />
            ))}
          </div>

          <div
            aria-hidden="true"
            className="col-span-4 col-start-5 row-span-6 row-start-1 flex flex-col items-center justify-around rounded-2xl border border-wall bg-floor text-2xl lg:text-4xl"
          >
            <span>☕</span>
            <span>🪴</span>
            <span>🛋️</span>
          </div>

          <div
            role="group"
            aria-label="회의실"
            className="col-span-4 col-start-9 row-span-6 row-start-1 flex flex-col rounded-2xl border border-wall bg-meeting-floor p-1.5"
          >
            <span
              aria-hidden="true"
              className={`text-center text-[10px] font-bold leading-4 tracking-wider ${
                anyMeeting ? "text-foreground" : "text-muted"
              }`}
            >
              MANDU MEETING
            </span>
            <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-3">
              {MEETING_SEATS.map((id) => (
                <SeatCell
                  key={id}
                  id={id}
                  presence={presence[id]}
                  bubble={bubbles.get(id)}
                  onSelect={selectOnMap}
                />
              ))}
            </div>
          </div>

          <div
            role="group"
            aria-label="휴식 방석"
            className="col-span-12 col-start-1 row-span-2 row-start-7 grid grid-cols-8 items-center rounded-2xl bg-wall px-1"
          >
            {MAP_ORDER.map((id) => (
              <RestCell
                key={id}
                id={id}
                presence={presence[id]}
                bubble={bubbles.get(id)}
                onSelect={selectOnMap}
              />
            ))}
          </div>
        </div>
      </div>

      {/* 키보드 모드: 64px 가로 스크롤 아바타 스트립 */}
      <div
        role="group"
        aria-label="에이전트 빠른 멘션"
        className="invisible absolute inset-x-0 top-0 flex h-[var(--map-h-kb)] touch-pan-x snap-x items-center gap-1 overflow-x-auto overscroll-x-contain bg-floor px-2 opacity-0 transition-opacity duration-150 [scrollbar-width:none] group-data-[kb=true]/shell:visible group-data-[kb=true]/shell:opacity-100 motion-reduce:transition-none lg:hidden [&::-webkit-scrollbar]:hidden"
      >
        {MAP_ORDER.map((id) => (
          <StripItem
            key={id}
            id={id}
            presence={presence[id]}
            onSelect={select}
          />
        ))}
      </div>

      <p className="sr-only" aria-live="polite">
        {summarize(presence)}
      </p>
    </div>
  );
}
