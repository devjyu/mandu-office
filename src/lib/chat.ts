/** 서버와 클라이언트가 함께 쓰는 값 */
export const DEV_TAG = "#데브";
export const PIXIE_TAG = "#픽시";
export const MANDU_TAG = "#만두";
export const MERRY_TAG = "#메리";
export const KANU_TAG = "#카누";
export const DUBU_TAG = "#두부";
export const HODU_TAG = "#호두";
export const UYU_TAG = "#우유";
export const TAGS = [
  DEV_TAG,
  PIXIE_TAG,
  MANDU_TAG,
  MERRY_TAG,
  KANU_TAG,
  DUBU_TAG,
  HODU_TAG,
  UYU_TAG,
] as const;

export type AgentId =
  | "dev"
  | "pixie"
  | "mandu"
  | "merry"
  | "kanu"
  | "dubu"
  | "hodu"
  | "uyu";

/** 화면에 표시하는 에이전트 이름(이모지 포함) */
export const AGENT_LABELS: Record<AgentId, string> = {
  dev: "🧑‍💻 데브",
  pixie: "✨ 픽시",
  mandu: "🥟 만두",
  merry: "💐 메리",
  kanu: "☕ 카누",
  dubu: "🐶 두부",
  hodu: "🌰 호두",
  uyu: "🥛 우유",
};

/**
 * 만두가 업무를 위임할 수 있는 에이전트.
 * 데브(개발), 픽시(UI/UX 설계, #픽시 태그로 직접 호출), 만두 자신은 제외한다.
 */
export type DelegateTarget = Exclude<AgentId, "dev" | "pixie" | "mandu">;

export const DELEGATE_TARGETS: readonly DelegateTarget[] = [
  "merry",
  "kanu",
  "dubu",
  "hodu",
  "uyu",
];

export function isDelegateTarget(value: unknown): value is DelegateTarget {
  return (
    typeof value === "string" &&
    (DELEGATE_TARGETS as readonly string[]).includes(value)
  );
}

/** 위임 한 건의 결과 상태 */
export const DELEGATION_STATUSES = ["ok", "error", "timeout"] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

/** 위임 과정의 한 건. messages.delegations(jsonb 배열)의 항목이다. */
export interface DelegationTrace {
  /** 업무를 맡은 에이전트 */
  agent: DelegateTarget;
  /** 만두가 요약해서 전달한 지시 */
  brief: string;
  /** 받은 답변. 실패하면 오류 안내가 들어간다. */
  reply: string;
  status: DelegationStatus;
  /** 소요 시간(밀리초) */
  ms: number;
}

/** 채팅방. general은 기존 통합 회의실이 이름만 바뀐 총괄방이다. */
export const ROOMS = ["general", "dev"] as const;
export type RoomId = (typeof ROOMS)[number];

/** room을 지정하지 않은 요청과 기존 대화가 속하는 방 */
export const DEFAULT_ROOM: RoomId = "general";

export const ROOM_LABELS: Record<RoomId, string> = {
  general: "총괄방",
  dev: "개발방",
};

/** 태그가 없을 때 방에서 답하는 기본 에이전트 */
export const ROOM_DEFAULT_AGENT: Record<RoomId, AgentId> = {
  general: "mandu",
  dev: "dev",
};

export function isRoomId(value: unknown): value is RoomId {
  return typeof value === "string" && (ROOMS as readonly string[]).includes(value);
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** 할 일 보드에서 쓰는 카테고리. 서버(검증)와 클라이언트(UI)가 함께 쓴다. */
export const TASK_CATEGORIES = [
  "웨딩",
  "반려견",
  "일정",
  "재테크",
  "운동",
  "업무·공부",
] as const;

export type TaskCategory = (typeof TASK_CATEGORIES)[number];

/** 한국 시간(Asia/Seoul) 기준 날짜를 'YYYY-MM-DD'로 돌려준다. 유효하지 않은 Date면 RangeError. */
export function kstDay(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}
