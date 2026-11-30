/** 서버와 클라이언트가 함께 쓰는 값 */
export const DEV_TAG = "#데브";
export const MANDU_TAG = "#만두";
export const TAGS = [DEV_TAG, MANDU_TAG] as const;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}
