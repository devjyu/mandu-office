import { kstDay, type RoomId } from "@/lib/chat";
import { supabaseMessages, type MessageRow } from "@/lib/supabase";

const COLUMNS = "id,role,agent,content,room,delegations,attachments_meta,parent_id,created_at";

/** 오늘 화면에 불러오는 최대 개수. 넘으면 오늘 중 오래된 쪽이 잘린다. */
export const TODAY_MESSAGE_LIMIT = 500;
/** '이전 대화 보기' 한 번에 불러오는 개수 */
export const OLDER_PAGE_SIZE = 50;

/**
 * Supabase가 돌려주는 created_at 형식(예: 2026-11-29T10:00:00.123456+00:00)과
 * 클라이언트가 그대로 되돌려 보내는 값을 검증한다. 쿼리스트링에 들어가므로 형식을 엄격히 제한한다.
 */
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export function isTimestamp(value: string): boolean {
  return TIMESTAMP_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

async function fetchRows<T>(query: string): Promise<T[]> {
  const response = await supabaseMessages({ query });
  return (await response.json()) as T[];
}

/** 한국 시간 기준 오늘의 날짜와 0시 시각(UTC ISO)을 돌려준다. */
function kstTodayRange(now: Date = new Date()): { day: string; startIso: string } {
  const day = kstDay(now);
  return { day, startIso: new Date(`${day}T00:00:00+09:00`).toISOString() };
}

export interface TodayMessages {
  messages: MessageRow[];
  /** 오늘 이전 대화가 DB에 더 있는지 */
  hasMore: boolean;
  /** 서버가 계산한 한국 시간 날짜 (YYYY-MM-DD) */
  today: string;
  /** 오늘 0시(KST)를 나타내는 UTC ISO 시각. '이전 대화 보기'의 첫 커서로 쓴다. */
  todayStart: string;
}

/** 한국 시간 오늘 0시 이후의 해당 방 대화를 created_at 오름차순으로 조회한다. */
export async function listTodayMessages(room: RoomId): Promise<TodayMessages> {
  const { day, startIso } = kstTodayRange();
  const cursor = encodeURIComponent(startIso);

  const [rows, older] = await Promise.all([
    // 최신 N개를 가져온 뒤 뒤집는다. 상한을 넘겨도 최신 대화가 잘리지 않게 하기 위해서다.
    fetchRows<MessageRow>(
      `select=${COLUMNS}&room=eq.${room}&created_at=gte.${cursor}&order=created_at.desc,id.desc&limit=${TODAY_MESSAGE_LIMIT}`,
    ),
    fetchRows<{ id: unknown }>(
      `select=id&room=eq.${room}&created_at=lt.${cursor}&limit=1`,
    ),
  ]);

  return {
    messages: rows.reverse(),
    hasMore: older.length > 0,
    today: day,
    todayStart: startIso,
  };
}

/** before(포함하지 않음) 이전의 해당 방 대화를 최신 쪽부터 OLDER_PAGE_SIZE개 조회한다. 반환은 오름차순. */
export async function listMessagesBefore(
  before: string,
  room: RoomId,
): Promise<{ messages: MessageRow[]; hasMore: boolean }> {
  const cursor = encodeURIComponent(before);
  // 한 개 더 가져와서 더 있는지 판단한다.
  const rows = await fetchRows<MessageRow>(
    `select=${COLUMNS}&room=eq.${room}&created_at=lt.${cursor}&order=created_at.desc,id.desc&limit=${OLDER_PAGE_SIZE + 1}`,
  );
  return {
    messages: rows.slice(0, OLDER_PAGE_SIZE).reverse(),
    hasMore: rows.length > OLDER_PAGE_SIZE,
  };
}
