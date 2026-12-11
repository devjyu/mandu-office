import { isAuthenticated } from "@/lib/auth";
import { DEFAULT_ROOM, ROOMS, isRoomId, type RoomId } from "@/lib/chat";
import {
  isTimestamp,
  listMessagesBefore,
  listTodayMessages,
} from "@/lib/message-history";
import { deleteRoomMessages } from "@/lib/supabase";

const UNAUTHORIZED = () =>
  Response.json({ error: "인증이 필요합니다." }, { status: 401 });

const INVALID_ROOM = () =>
  Response.json(
    { error: `room은 ${ROOMS.join(", ")} 중 하나여야 합니다.` },
    { status: 400 },
  );

/** 쿼리의 room을 읽는다. 생략하면 총괄방(general), 잘못된 값이면 null. */
function parseRoom(url: URL): RoomId | null {
  const room = url.searchParams.get("room");
  if (room === null) return DEFAULT_ROOM;
  return isRoomId(room) ? room : null;
}

/**
 * GET /api/messages                → 한국 시간 오늘의 대화
 * GET /api/messages?before=T       → T(ISO 시각) 이전의 대화를 50개씩
 * GET /api/messages?room=<방 id>     → 방 지정(생략하면 general). 위 두 형태와 함께 쓴다.
 */
export async function GET(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  const url = new URL(request.url);
  const room = parseRoom(url);
  if (room === null) return INVALID_ROOM();

  const before = url.searchParams.get("before");
  if (before !== null && !isTimestamp(before)) {
    return Response.json(
      { error: "before는 ISO 8601 시각이어야 합니다." },
      { status: 400 },
    );
  }

  try {
    if (before !== null) {
      return Response.json(await listMessagesBefore(before, room));
    }
    return Response.json(await listTodayMessages(room));
  } catch (error) {
    console.error("[api/messages GET]", error);
    return Response.json(
      { error: "대화 내역을 불러오지 못했습니다. 서버 로그를 확인해 주세요." },
      { status: 502 },
    );
  }
}

/** DELETE /api/messages?room=<방 id> → 해당 방의 대화만 삭제한다(생략하면 general). */
export async function DELETE(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  const room = parseRoom(new URL(request.url));
  if (room === null) return INVALID_ROOM();

  try {
    await deleteRoomMessages(room);
    return Response.json({ ok: true, room });
  } catch (error) {
    console.error("[api/messages DELETE]", error);
    return Response.json(
      { error: "대화 내역을 삭제하지 못했습니다. 서버 로그를 확인해 주세요." },
      { status: 502 },
    );
  }
}
