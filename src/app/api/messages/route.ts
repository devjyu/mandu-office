import { isAuthenticated } from "@/lib/auth";
import {
  isTimestamp,
  listMessagesBefore,
  listTodayMessages,
} from "@/lib/message-history";
import { deleteAllMessages } from "@/lib/supabase";

const UNAUTHORIZED = () =>
  Response.json({ error: "인증이 필요합니다." }, { status: 401 });

/**
 * GET /api/messages          → 한국 시간 오늘의 대화
 * GET /api/messages?before=T → T(ISO 시각) 이전의 대화를 50개씩
 */
export async function GET(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !isTimestamp(before)) {
    return Response.json(
      { error: "before는 ISO 8601 시각이어야 합니다." },
      { status: 400 },
    );
  }

  try {
    if (before !== null) {
      return Response.json(await listMessagesBefore(before));
    }
    return Response.json(await listTodayMessages());
  } catch (error) {
    console.error("[api/messages GET]", error);
    return Response.json(
      { error: "대화 내역을 불러오지 못했습니다. 서버 로그를 확인해 주세요." },
      { status: 502 },
    );
  }
}

export async function DELETE() {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  try {
    await deleteAllMessages();
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[api/messages DELETE]", error);
    return Response.json(
      { error: "대화 내역을 삭제하지 못했습니다. 서버 로그를 확인해 주세요." },
      { status: 502 },
    );
  }
}
