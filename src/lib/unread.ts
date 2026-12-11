/**
 * 방별 안 읽은 수. 방마다 마지막으로 읽은 답변 시각을 브라우저(localStorage)에 두고,
 * /api/unread가 돌려준 답변 시각과 비교한다. 시각은 서버(DB)의 created_at만 써서 기기 시계와 무관하다.
 */
import { isRoomId, type RoomId } from "@/lib/chat";

export type LastRead = Partial<Record<RoomId, string>>;

export interface ReplyStamp {
  room: RoomId;
  created_at: string;
}

export const LAST_READ_STORAGE_KEY = "mandu-office:last-read";

function time(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

/** /api/unread 응답의 replies를 검증한다. 형식이 틀린 항목은 버린다. */
export function parseReplyStamps(value: unknown): ReplyStamp[] {
  if (!Array.isArray(value)) return [];
  const result: ReplyStamp[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { room, created_at } = item as Record<string, unknown>;
    if (!isRoomId(room) || typeof created_at !== "string") continue;
    if (Number.isNaN(Date.parse(created_at))) continue;
    result.push({ room, created_at });
  }
  return result;
}

/** 저장된 값을 읽는다. 형식이 틀린 항목은 버린다. */
export function parseLastRead(raw: string | null): LastRead {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const result: LastRead = {};
  for (const [room, value] of Object.entries(parsed)) {
    if (isRoomId(room) && typeof value === "string" && !Number.isNaN(Date.parse(value))) {
      result[room] = value;
    }
  }
  return result;
}

/** 방마다 lastRead 이후의 답변 수. 기록이 없는 방은 fallback(처음 쓰는 날의 0시 등) 이후로 센다. */
export function countUnread(
  replies: ReplyStamp[],
  lastRead: LastRead,
  fallback: string,
): Partial<Record<RoomId, number>> {
  const counts: Partial<Record<RoomId, number>> = {};
  for (const reply of replies) {
    const read = lastRead[reply.room] ?? fallback;
    if (time(reply.created_at) > time(read)) {
      counts[reply.room] = (counts[reply.room] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * room을 읽음으로 표시한다. 그 방의 가장 최근 답변 시각까지 읽은 것으로 본다.
 * 이미 더 늦은 시각을 읽었다면 그대로 둔다. 바뀐 게 없으면 같은 객체를 돌려준다.
 */
export function markRead(lastRead: LastRead, room: RoomId, replies: ReplyStamp[]): LastRead {
  let latest = lastRead[room];
  for (const reply of replies) {
    if (reply.room === room && (latest === undefined || time(reply.created_at) > time(latest))) {
      latest = reply.created_at;
    }
  }
  if (latest === undefined || latest === lastRead[room]) return lastRead;
  return { ...lastRead, [room]: latest };
}

/** 조회 시작 시각: 기록된 시각 중 가장 이른 값. 기록이 없는 방이 있으면 fallback과도 비교한다. */
export function oldestRead(lastRead: LastRead, rooms: readonly RoomId[], fallback: string): string {
  let oldest = fallback;
  for (const room of rooms) {
    const value = lastRead[room] ?? fallback;
    if (time(value) < time(oldest)) oldest = value;
  }
  return oldest;
}
