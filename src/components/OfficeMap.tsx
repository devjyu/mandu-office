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

/** 맵에 표시하는 순서. 재정렬하면 오탭이 생기니 고정한다. */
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

/** 배경 이미지 가로세로비(16:10). 프레임 크기 계산에 쓴다. */
const MAP_ASPECT = 1.6;

const FRAME_STYLE: CSSProperties = {
  width: `min(100cqw, calc(100cqh * ${MAP_ASPECT}))`,
  aspectRatio: String(MAP_ASPECT),
};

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

type BubbleH = "start" | "center" | "end";

/** 칩 한 줄의 양 끝에서 말풍선이 잘리지 않도록 정렬을 정한다. */
function bubbleAlign(id: AgentId): BubbleH {
  const index = MAP_ORDER.findIndex((agent) => agent === id);
  const last = MAP_ORDER.length - 1;
  if (index === 0) return "start";
  if (index === last) return "end";
  return "center";
}

const BUBBLE_H: Record<BubbleH, string> = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
};

const TAIL_H: Record<BubbleH, string> = {
  start: "left-5",
  center: "left-1/2 -translate-x-1/2",
  end: "right-5",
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

interface ChipProps {
  id: AgentId;
  presence?: AgentPresence;
  bubble?: BubbleInfo;
  onSelect: (id: AgentId) => void;
}

/**
 * 맵 위의 임시 에이전트 칩과 말풍선.
 * 좌표 배치와 스프라이트는 다음 PR에서 이 칩을 대체한다.
 */
function AgentChip({ id, presence, bubble, onSelect }: ChipProps) {
  const status = presence?.status ?? "idle";
  const place = getPlace(presence, id);
  const { emoji, name } = splitLabel(id);
  const align = bubbleAlign(id);
  return (
    <div
      style={rugStyle(id)}
      className={`relative min-w-0 ${bubble ? "z-10" : ""}`}
    >
      <button
        type="button"
        aria-label={describe(id, status, place)}
        // 키보드가 올라와 있을 때 입력창 포커스가 빠지지 않게 한다.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onSelect(id)}
        className={`relative flex h-11 w-full touch-manipulation select-none items-center justify-center gap-1 rounded-lg border border-wall bg-surface/90 px-1 text-[11px] font-semibold leading-none text-foreground shadow-sm transition-transform duration-100 [-webkit-tap-highlight-color:transparent] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
          status === "error" ? "ring-2 ring-status-error" : ""
        } ${status === "busy" ? "rug-glow" : ""}`}
      >
        <span
          aria-hidden="true"
          className="text-[22px] leading-none lg:text-[24px]"
        >
          {emoji}
        </span>
        <span aria-hidden="true" className="hidden @md/map:block">
          {name}
        </span>
        <StatusDot status={status} position="right-0.5 top-0.5" />
      </button>
      {bubble && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-full z-20 mb-1.5 w-max max-w-[120px] rounded-xl border border-wall bg-surface px-2 py-1 text-[11px] leading-tight text-foreground shadow-sm ${bubbleVisibility(bubble.rank)} ${BUBBLE_H[align]}`}
        >
          <span className="block truncate">{bubble.text}</span>
          <span
            className={`absolute -bottom-[3px] size-1.5 rotate-45 border-b border-r border-wall bg-surface ${TAIL_H[align]}`}
          />
        </div>
      )}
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

  return (
    <div
      className={`absolute inset-0${className ? ` ${className}` : ""}`}
    >
      {/* 기본 맵. 키보드가 올라오면 숨기고 스트립을 보여 준다. */}
      <div className="h-full w-full transition-opacity duration-150 group-data-[kb=true]/shell:invisible group-data-[kb=true]/shell:opacity-0 motion-reduce:transition-none">
        <div className="office-stage [container-type:size] grid h-full w-full place-items-center p-2 lg:p-4">
          <div className="office-frame relative" style={FRAME_STYLE}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/office/room-bg.png"
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pixel absolute inset-0 h-full w-full select-none"
            />
            {/* 임시 칩 줄. 좌표 배치 PR에서 스프라이트로 대체한다. */}
            <div
              role="group"
              aria-label="에이전트 목록"
              className="absolute inset-x-0 bottom-0 grid grid-cols-8 gap-0.5 p-1 lg:gap-1 lg:p-2"
            >
              {MAP_ORDER.map((id) => (
                <AgentChip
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
