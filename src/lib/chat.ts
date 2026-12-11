/** 서버와 클라이언트가 함께 쓰는 값 */

/**
 * 에이전트 목록. 에이전트 id·이름·태그·위임 가능 여부는 모두 여기서 나온다.
 * 새 에이전트를 추가하려면 여기에 한 줄을 넣고 src/agents/<id>.ts에 프롬프트를 만든다.
 * (오피스 맵 좌표처럼 Record<AgentId, …>로 선언된 곳은 타입 오류로 알려 준다)
 * - 순서는 태그 버튼과 태그 판별 순서다.
 * - delegatable: 만두가 ask_agent로 업무를 맡길 수 있는지. role은 위임 안내에 쓰는 담당 영역이다.
 */
const AGENT_REGISTRY = [
  { id: "dev", name: "데브", emoji: "🧑‍💻", delegatable: false },
  { id: "pixie", name: "픽시", emoji: "✨", delegatable: false },
  { id: "mandu", name: "만두", emoji: "🥟", delegatable: false },
  { id: "merry", name: "메리", emoji: "💐", delegatable: true, role: "웨딩" },
  { id: "kanu", name: "카누", emoji: "☕", delegatable: true, role: "일정·인맥" },
  { id: "dubu", name: "두부", emoji: "🐶", delegatable: true, role: "반려견" },
  { id: "hodu", name: "호두", emoji: "🌰", delegatable: true, role: "재테크" },
  { id: "uyu", name: "우유", emoji: "🥛", delegatable: true, role: "운동·건강" },
  { id: "tudy", name: "터디", emoji: "📚", delegatable: true, role: "자격증 공부" },
] as const;

type AgentEntry = (typeof AGENT_REGISTRY)[number];

export type AgentId = AgentEntry["id"];

/** 만두가 업무를 위임할 수 있는 에이전트(registry의 delegatable: true). */
export type DelegateTarget = Extract<AgentEntry, { delegatable: true }>["id"];

function mapAgents<T>(pick: (entry: AgentEntry) => T): Record<AgentId, T> {
  return Object.fromEntries(AGENT_REGISTRY.map((entry) => [entry.id, pick(entry)])) as Record<
    AgentId,
    T
  >;
}

export const AGENT_IDS: readonly AgentId[] = AGENT_REGISTRY.map((entry) => entry.id);

/** 프롬프트·오류 메시지에 쓰는 이름(이모지 없음). 예: "메리" */
export const AGENT_NAMES: Record<AgentId, string> = mapAgents((entry) => entry.name);

/** 화면에 표시하는 에이전트 이름(이모지 포함). 예: "💐 메리" */
export const AGENT_LABELS: Record<AgentId, string> = mapAgents(
  (entry) => `${entry.emoji} ${entry.name}`,
);

/** 메시지 앞에 붙여 에이전트를 직접 부르는 태그. 예: "#메리" */
export const AGENT_TAGS: Record<AgentId, string> = mapAgents((entry) => `#${entry.name}`);

export const DEV_TAG = AGENT_TAGS.dev;
export const PIXIE_TAG = AGENT_TAGS.pixie;
export const MANDU_TAG = AGENT_TAGS.mandu;

/** 태그 목록(registry 순서). */
export const TAGS: readonly string[] = AGENT_IDS.map((id) => AGENT_TAGS[id]);

/** 메시지 시작 태그와 에이전트의 대응. 서버 라우팅과 클라이언트 추정이 함께 쓴다. */
export const TAG_AGENTS: ReadonlyArray<readonly [string, AgentId]> = AGENT_IDS.map(
  (id) => [AGENT_TAGS[id], id] as const,
);

export const DELEGATE_TARGETS: readonly DelegateTarget[] = AGENT_REGISTRY.filter(
  (entry): entry is Extract<AgentEntry, { delegatable: true }> => entry.delegatable,
).map((entry) => entry.id);

/** 위임 대상과 담당 영역 안내. 예: "merry(웨딩), kanu(일정·인맥), …" */
export const DELEGATE_TARGET_SUMMARY: string = AGENT_REGISTRY.filter(
  (entry): entry is Extract<AgentEntry, { delegatable: true }> => entry.delegatable,
)
  .map((entry) => `${entry.id}(${entry.role})`)
  .join(", ");

/** 위임 대상별 담당 영역(registry의 role) */
export const DELEGATE_ROLES = Object.fromEntries(
  AGENT_REGISTRY.filter(
    (entry): entry is Extract<AgentEntry, { delegatable: true }> => entry.delegatable,
  ).map((entry) => [entry.id, entry.role]),
) as Record<DelegateTarget, string>;

export function isDelegateTarget(value: unknown): value is DelegateTarget {
  return (
    typeof value === "string" &&
    (DELEGATE_TARGETS as readonly string[]).includes(value)
  );
}

/**
 * 협업 질문(ask_agent)을 받을 수 있는 에이전트: 전문 에이전트 + 만두.
 * 만두는 일정(06_Schedule) 담당으로만 질문을 받는다.
 */
export type CollabTarget = DelegateTarget | "mandu";

export function isCollabTarget(value: unknown): value is CollabTarget {
  return value === "mandu" || isDelegateTarget(value);
}

/**
 * 에이전트가 ask_agent로 물어볼 수 있는 상대. 만두는 전문 에이전트 전체,
 * 전문 에이전트는 자기를 뺀 전문 에이전트와 만두. 나머지(데브·픽시)는 없다.
 */
export function collabTargetsFor(agent: AgentId): readonly CollabTarget[] {
  if (agent === "mandu") return DELEGATE_TARGETS;
  if (!isDelegateTarget(agent)) return [];
  return [...DELEGATE_TARGETS.filter((target) => target !== agent), "mandu"];
}

/** 위임 한 건의 결과 상태 */
export const DELEGATION_STATUSES = ["ok", "error", "timeout"] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

/** 위임 과정의 한 건. messages.delegations(jsonb 배열)의 항목이다. */
export interface DelegationTrace {
  /** 업무를 맡은 에이전트 */
  agent: CollabTarget;
  /** 만두가 요약해서 전달한 지시 */
  brief: string;
  /** 받은 답변. 실패하면 오류 안내가 들어간다. */
  reply: string;
  status: DelegationStatus;
  /** 소요 시간(밀리초) */
  ms: number;
}

/**
 * 채팅방. 에이전트마다 자기 방이 있다.
 * - general: 만두방(기존 총괄방). 기존 대화가 그대로 이어진다.
 * - dev: 개발방. 데브와 픽시가 함께 쓴다.
 * - 나머지: 전문 에이전트(위임 대상) 각자의 방. id가 에이전트 id와 같다.
 */
export type RoomId = "general" | "dev" | DelegateTarget;

export const ROOMS: readonly RoomId[] = ["general", "dev", ...DELEGATE_TARGETS];

/** room을 지정하지 않은 요청과 기존 대화가 속하는 방 */
export const DEFAULT_ROOM: RoomId = "general";

/** 태그가 없을 때 방에서 답하는 기본 에이전트 */
export const ROOM_DEFAULT_AGENT: Record<RoomId, AgentId> = {
  general: "mandu",
  dev: "dev",
  ...(Object.fromEntries(DELEGATE_TARGETS.map((id) => [id, id])) as Record<
    DelegateTarget,
    AgentId
  >),
};

/** 방 이름(이모지 없음). 예: "만두", "개발팀", "호두" */
export const ROOM_NAMES: Record<RoomId, string> = {
  general: AGENT_NAMES.mandu,
  dev: "개발팀",
  ...(Object.fromEntries(DELEGATE_TARGETS.map((id) => [id, AGENT_NAMES[id]])) as Record<
    DelegateTarget,
    string
  >),
};

/** 방 이모지. 방의 기본 에이전트 이모지를 쓴다. */
export const ROOM_EMOJIS: Record<RoomId, string> = Object.fromEntries(
  ROOMS.map((room) => {
    const label = AGENT_LABELS[ROOM_DEFAULT_AGENT[room]];
    return [room, label.slice(0, label.indexOf(" "))];
  }),
) as Record<RoomId, string>;

/** 화면에 표시하는 방 이름. 예: "🥟 만두방" */
export const ROOM_LABELS: Record<RoomId, string> = Object.fromEntries(
  ROOMS.map((room) => [room, `${ROOM_EMOJIS[room]} ${ROOM_NAMES[room]}방`]),
) as Record<RoomId, string>;

/** 에이전트가 대화하는 자기 방. 픽시는 개발방을 데브와 함께 쓴다. */
export function roomForAgent(agent: AgentId): RoomId {
  if (agent === "mandu") return "general";
  if (agent === "dev" || agent === "pixie") return "dev";
  return agent;
}

/** 이 방을 자기 방으로 쓰는 에이전트(registry 순서). 개발방은 데브·픽시 둘이다. */
export function agentsInRoom(room: RoomId): AgentId[] {
  return AGENT_IDS.filter((id) => roomForAgent(id) === room);
}

/** 메시지 앞 태그로 응답할 에이전트를 정한다. 태그가 없으면 방의 기본 에이전트가 답한다. */
export function resolveAgentForMessage(message: string, room: RoomId): AgentId {
  const text = message.trimStart();
  for (const [tag, agent] of TAG_AGENTS) {
    if (text.startsWith(tag)) return agent;
  }
  return ROOM_DEFAULT_AGENT[room];
}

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
