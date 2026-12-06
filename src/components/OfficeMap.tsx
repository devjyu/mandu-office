"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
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

/** 맵 컨테이너 기준 % 좌표 [x, y]. 스프라이트는 발바닥 중앙이 이 점에 놓인다. */
type Point = readonly [number, number];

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

/**
 * 회의석(MEET_SEATS)과 방석(NAPS)의 슬롯 순서. DESKS의 키 순서와 같다.
 * 에이전트마다 슬롯이 고정이라 회의 인원이 바뀌어도 자리가 바뀌지 않는다.
 */
const SLOT_ORDER: readonly AgentId[] = [
  "mandu",
  "hodu",
  "uyu",
  "dev",
  "kanu",
  "dubu",
  "pixie",
  "merry",
];

/* ── 좌표 (배경 이미지 room-bg.png 기준 %). 보정은 ?debug=1 토스트로 한다. ── */

/** 데스크 앉는 자리(의자 정중앙) */
const DESKS: Record<AgentId, Point> = {
  mandu: [15.6, 35.2],
  hodu: [28.0, 35.2],
  uyu: [40.5, 35.2],
  dev: [61.2, 35.2],
  kanu: [15.6, 53.2],
  dubu: [28.0, 53.2],
  pixie: [40.5, 53.2],
  merry: [61.2, 53.2],
};

/** MANDU MEETING 원탁 8석. SLOT_ORDER 순서대로 배정한다. */
const MEET_SEATS: readonly Point[] = [
  [84.3, 37.5],
  [88.1, 37.5],
  [92.6, 37.5],
  [95.5, 47.5],
  [92.6, 52.5],
  [88.1, 52.5],
  [84.3, 52.5],
  [80.5, 47.5],
];

/**
 * 도넛 방석 8자리(원형 러그 위 실제 중심). SLOT_ORDER 순서대로 배정한다.
 * mandu 핑크, hodu 노랑, uyu 보라, dev 연두, kanu 하늘, dubu 빨강, pixie 남색, merry 연보라 방석.
 * mandu/kanu는 명찰이 겹치지 않게 위아래로 살짝 벌려 둔 값이다.
 */
const NAPS: readonly Point[] = [
  [40.8, 75.2],
  [46.5, 73.3],
  [53.2, 73.3],
  [59.2, 77.3],
  [39.8, 83.1],
  [46.2, 88.3],
  [53.5, 88.3],
  [59.8, 85.3],
];

/** 모니터는 앉는 자리(의자)보다 위쪽에 있다. 데스크 글로우의 중심 오프셋(%p). */
const MONITOR_OFFSET: Point = [0, -11.5];

/** 회의실 간판 부근의 램프 위치 */
const MEET_LAMP: Point = [87.5, 21.5];

/** 스프라이트 너비(맵 너비 대비 %)와 최소 너비(px) */
const SPRITE_W_PCT = 4.8;
const SPRITE_MIN_PX = 34;

/** 말풍선이 있는 스프라이트가 다른 캐릭터에 가리지 않게 올리는 z-index 가산값 */
const BUBBLE_Z_BOOST = 1000;

/** 에이전트별 목걸이 색. 폴백 원과 명찰 칩에 쓴다. */
const NECKLACE: Record<AgentId, string> = {
  mandu: "#F4A6B8",
  hodu: "#E3B23C",
  uyu: "#7CC4E8",
  kanu: "#8B5FBF",
  dubu: "#6BAF7B",
  dev: "#0047AB",
  pixie: "#B8A4E3",
  merry: "#F28C82",
};

/** busy 모니터 글로우 색 */
const GLOW_COLOR = "#BFE6D8";

/** 회의 중 간판 램프 색 */
const LAMP_COLOR = "#B5483A";

/** 대기 중인 에이전트가 머무는 곳. "desk"로 바꾸면 자리에서 대기한다. */
const IDLE_PLACE: "rest" | "desk" = "rest";

/** 탭 확인 말풍선 표시 시간(ms) */
const TAP_BUBBLE_MS = 1200;

/** 디버그 좌표 토스트 표시 시간(ms) */
const DEBUG_TOAST_MS = 3000;

/** 말풍선 동시 노출 상한 */
const MOBILE_BUBBLE_LIMIT = 2;
const DESKTOP_BUBBLE_LIMIT = 4;

/** 배경 이미지 가로세로비(16:10). 프레임 크기 계산에 쓴다. */
const MAP_ASPECT = 1.6;

const FRAME_STYLE: CSSProperties = {
  width: `min(100cqw, calc(100cqh * ${MAP_ASPECT}))`,
  aspectRatio: String(MAP_ASPECT),
};

/**
 * 맵 전용 모션. globals.css는 이 PR 범위 밖이라 컴포넌트에 둔다.
 * 도트 느낌으로 steps()를 쓰고, reduced-motion이면 전부 끈다.
 */
const MOTION_CSS = `
.office-walk{transition:left .9s steps(14),top .9s steps(14)}
.office-zz{animation:office-zfloat 2.4s steps(6) infinite}
.office-monitor-glow{animation:office-glow 2.2s ease-in-out infinite}
@keyframes office-zfloat{0%{opacity:0;transform:translateY(0)}30%{opacity:1}100%{opacity:0;transform:translateY(-14px)}}
@keyframes office-glow{0%,100%{opacity:.55}50%{opacity:.95}}
@media (prefers-reduced-motion:reduce){
.office-walk{transition:none}
.office-zz{animation:none;opacity:1}
.office-monitor-glow{animation:none;opacity:.75}
}
`;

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
 * agent를 넘기면 회의 좌석 슬롯이 없는 에이전트의 inMeeting은 무시한다.
 * (회의석이 8석이라 현재 8명 전원이 앉을 수 있다.)
 */
export function getPlace(p?: AgentPresence, agent?: AgentId): AgentPlace {
  if (p?.inMeeting && (agent === undefined || SLOT_ORDER.includes(agent))) {
    return "meeting";
  }
  if (p && (p.status === "busy" || p.status === "error")) return "desk";
  return IDLE_PLACE;
}

/** 장소에 맞는 % 좌표를 돌려준다. 슬롯이 없으면 데스크로 폴백한다. */
function spotFor(id: AgentId, place: AgentPlace): Point {
  const slot = SLOT_ORDER.indexOf(id);
  if (place === "meeting") return MEET_SEATS[slot] ?? DESKS[id];
  if (place === "rest") return NAPS[slot] ?? DESKS[id];
  return DESKS[id];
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

/** 맵 가장자리에서 말풍선이 잘리지 않도록 x 좌표로 정렬을 정한다. */
function bubbleAlign(x: number): BubbleH {
  if (x < 20) return "start";
  if (x > 80) return "end";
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

/** 명찰 상태 점(6px 정사각). 색은 상태 토큰을 쓴다. */
const PLATE_DOT: Record<AgentStatus, string> = {
  idle: "bg-status-idle",
  busy: "bg-status-busy status-busy",
  error: "bg-status-error",
};

/** 상태 점. 색 외에 error는 `!` 모양도 함께 쓴다. (키보드 스트립용) */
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

/** `[상태 점] 이름 [목걸이색 칩]` 픽셀 명찰. 스프라이트 발 아래에 붙는다. */
function NamePlate({
  id,
  status,
}: {
  id: AgentId;
  status: AgentStatus;
}) {
  const border =
    status === "error"
      ? "border-status-error"
      : "border-green-deep dark:border-green-sage";
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute left-1/2 top-full mt-0.5 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-[2px] border-2 bg-surface px-1 py-px text-[11px] font-bold leading-tight text-green-deep shadow-[2px_2px_0_var(--green-deep)] dark:text-foreground dark:shadow-[2px_2px_0_#000] ${border}`}
    >
      <span className={`size-1.5 shrink-0 ${PLATE_DOT[status]}`} />
      <span>
        {splitLabel(id).name}
        {status === "error" ? "!" : ""}
      </span>
      <span
        className="size-1.5 shrink-0"
        style={{ backgroundColor: NECKLACE[id] }}
      />
    </span>
  );
}

type Facing = "left" | "right";

interface SpriteProps {
  id: AgentId;
  status: AgentStatus;
  place: AgentPlace;
  x: number;
  y: number;
  bubble?: BubbleInfo;
  onSelect: (id: AgentId) => void;
}

/** 맵 위 포메 스프라이트 + 명찰 + 말풍선. 발바닥 중앙이 (x%, y%)에 놓인다. */
function AgentSprite({ id, status, place, x, y, bubble, onSelect }: SpriteProps) {
  const [track, setTrack] = useState<{ x: number; facing: Facing }>({
    x,
    facing: "right",
  });
  const [failed, setFailed] = useState(false);

  // 이전 x와 비교해 왼쪽으로 움직이면 뒤집는다. (렌더 중 state 보정 패턴)
  let facing = track.facing;
  if (track.x !== x) {
    facing = x < track.x ? "left" : "right";
    setTrack({ x, facing });
  }

  const { emoji } = splitLabel(id);
  const align = bubbleAlign(x);

  return (
    <button
      type="button"
      aria-label={describe(id, status, place)}
      // 키보드가 올라와 있을 때 입력창 포커스가 빠지지 않게 한다.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(id)}
      style={{
        left: `${x}%`,
        top: `${y}%`,
        zIndex: Math.round(y * 10) + (bubble ? BUBBLE_Z_BOOST : 0),
        width: `max(${SPRITE_W_PCT}%, ${SPRITE_MIN_PX}px)`,
        aspectRatio: "1",
        transform: "translate(-50%, -100%)",
      }}
      className="office-walk absolute touch-manipulation select-none [-webkit-tap-highlight-color:transparent] active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {failed ? (
        <span className="flex h-full w-full items-end justify-center">
          <span
            aria-hidden="true"
            className="grid size-4/5 place-items-center rounded-full border-2 border-green-deep text-[clamp(16px,2.4cqw,28px)] leading-none"
            style={{ backgroundColor: NECKLACE[id] }}
          >
            {emoji}
          </span>
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={(img) => {
            // hydration 전에 이미 실패한 이미지는 onError를 놓치므로 여기서 보정한다.
            if (img && img.complete && img.naturalWidth === 0) setFailed(true);
          }}
          src={`/office/agents/${id}.png`}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => setFailed(true)}
          // 상자(정사각) 안에서 원본 비율을 유지하고, 발바닥은 하단 기준점에 붙인다.
          className="pixel h-full w-full select-none object-contain object-bottom"
          style={{ transform: facing === "left" ? "scaleX(-1)" : undefined }}
        />
      )}

      {place === "rest" && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2"
        >
          <span className="office-zz block whitespace-nowrap text-[11px] font-bold leading-none text-green-deep dark:text-green-sage">
            Z z Z
          </span>
        </span>
      )}

      <NamePlate id={id} status={status} />

      {bubble && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-full mb-1.5 w-max max-w-[120px] rounded-xl border border-wall bg-surface px-2 py-1 text-left text-[11px] leading-tight text-foreground shadow-sm ${bubbleVisibility(bubble.rank)} ${BUBBLE_H[align]}`}
        >
          <span className="block truncate">{bubble.text}</span>
          <span
            className={`absolute -bottom-[3px] size-1.5 rotate-45 border-b border-r border-wall bg-surface ${TAIL_H[align]}`}
          />
        </div>
      )}
    </button>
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

/** URL이 바뀌어도 구독할 것은 없다. SSR에서는 false라 hydration이 어긋나지 않는다. */
function subscribeNever(): () => void {
  return () => {};
}

function getDebugSnapshot(): boolean {
  return new URLSearchParams(window.location.search).get("debug") === "1";
}

function getServerDebugSnapshot(): boolean {
  return false;
}

export default function OfficeMap({
  presence,
  onSelectAgent,
  className,
}: OfficeMapProps) {
  const [tappedId, setTappedId] = useState<AgentId | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const debug = useSyncExternalStore(
    subscribeNever,
    getDebugSnapshot,
    getServerDebugSnapshot,
  );

  // unmount 시 타이머를 정리한다.
  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
      if (toastTimerRef.current !== undefined) {
        clearTimeout(toastTimerRef.current);
      }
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

  // ?debug=1: 프레임 안쪽(테두리 제외) 기준 % 좌표를 토스트로 보여 준다.
  // 스프라이트의 left/top %와 같은 기준이라 값을 그대로 상수에 옮기면 된다.
  const handleDebugClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    if (el.clientWidth === 0 || el.clientHeight === 0) return;
    const x = ((event.clientX - rect.left - el.clientLeft) / el.clientWidth) * 100;
    const y = ((event.clientY - rect.top - el.clientTop) / el.clientHeight) * 100;
    const fx = x.toFixed(1);
    const fy = y.toFixed(1);
    setToast(`x ${fx}%, y ${fy}%  →  [${fx}, ${fy}]`);
    if (toastTimerRef.current !== undefined) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = undefined;
      setToast(null);
    }, DEBUG_TOAST_MS);
  };

  const bubbles = pickBubbles(presence, tappedId);

  const entries = MAP_ORDER.map((id) => {
    const p = presence[id];
    const place = getPlace(p, id);
    const [x, y] = spotFor(id, place);
    return { id, status: p?.status ?? "idle", place, x, y };
  });
  const meetingActive = entries.some((entry) => entry.place === "meeting");

  return (
    <div
      className={`absolute inset-0${className ? ` ${className}` : ""}`}
    >
      <style>{MOTION_CSS}</style>

      {/* 기본 맵. 키보드가 올라오면 숨기고 스트립을 보여 준다. */}
      <div className="h-full w-full transition-opacity duration-150 group-data-[kb=true]/shell:invisible group-data-[kb=true]/shell:opacity-0 motion-reduce:transition-none">
        <div className="office-stage [container-type:size] grid h-full w-full place-items-center p-2 lg:p-4">
          <div
            className={`office-frame relative isolate${debug ? " cursor-crosshair" : ""}`}
            style={FRAME_STYLE}
            onClick={debug ? handleDebugClick : undefined}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/office/room-bg.png"
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pixel absolute inset-0 h-full w-full select-none"
            />

            {/* busy 에이전트 데스크의 모니터 글로우 */}
            {entries
              .filter((e) => e.status === "busy" && e.place === "desk")
              .map((e) => (
                <span
                  key={`glow-${e.id}`}
                  aria-hidden="true"
                  className="office-monitor-glow pointer-events-none absolute"
                  style={{
                    left: `${e.x + MONITOR_OFFSET[0]}%`,
                    top: `${e.y + MONITOR_OFFSET[1]}%`,
                    width: "5%",
                    height: "3.5%",
                    zIndex: 1,
                    transform: "translate(-50%, -50%)",
                    backgroundColor: GLOW_COLOR,
                    boxShadow: `0 0 10px 3px ${GLOW_COLOR}`,
                    mixBlendMode: "screen",
                  }}
                />
              ))}

            {/* 회의 중 간판 램프 */}
            {meetingActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-2.5 rounded-full"
                style={{
                  left: `${MEET_LAMP[0]}%`,
                  top: `${MEET_LAMP[1]}%`,
                  zIndex: 1,
                  transform: "translate(-50%, -50%)",
                  backgroundColor: LAMP_COLOR,
                  boxShadow: `0 0 8px 2px ${LAMP_COLOR}`,
                }}
              />
            )}

            <div role="group" aria-label="에이전트 목록">
              {entries.map((e) => (
                <AgentSprite
                  key={e.id}
                  id={e.id}
                  status={e.status}
                  place={e.place}
                  x={e.x}
                  y={e.y}
                  bubble={bubbles.get(e.id)}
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

      {debug && toast && (
        <p
          role="status"
          className="pointer-events-none absolute left-2 top-2 z-50 rounded-[2px] border-2 border-wood bg-green-deep px-2 py-1 font-mono text-xs font-bold text-white"
        >
          {toast}
        </p>
      )}

      <p className="sr-only" aria-live="polite">
        {summarize(presence)}
      </p>
    </div>
  );
}
