/** 서버와 클라이언트가 함께 쓰는 값 */
export const DEV_TAG = "#데브";
export const MANDU_TAG = "#만두";
export const MERRY_TAG = "#메리";
export const KANU_TAG = "#카누";
export const DUBU_TAG = "#두부";
export const HODU_TAG = "#호두";
export const UYU_TAG = "#우유";
export const TAGS = [
  DEV_TAG,
  MANDU_TAG,
  MERRY_TAG,
  KANU_TAG,
  DUBU_TAG,
  HODU_TAG,
  UYU_TAG,
] as const;

export type AgentId =
  | "dev"
  | "mandu"
  | "merry"
  | "kanu"
  | "dubu"
  | "hodu"
  | "uyu";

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
