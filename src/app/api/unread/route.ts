import { isAuthenticated } from "@/lib/auth";
import { isTimestamp } from "@/lib/message-history";
import { listReplyStamps } from "@/lib/supabase";

/**
 * GET /api/unread?since=T → T(ISO 시각) 이후 모든 방의 답변 시각(방, created_at).
 * 클라이언트가 방마다 마지막으로 읽은 시각과 비교해 안 읽은 수를 센다.
 */
export async function GET(request: Request) {
  if (!(await isAuthenticated())) {
    return Response.json({ error: "인증이 필요합니다." }, { status: 401 });
  }

  const since = new URL(request.url).searchParams.get("since");
  if (since === null || !isTimestamp(since)) {
    return Response.json(
      { error: "since는 ISO 8601 시각이어야 합니다." },
      { status: 400 },
    );
  }

  try {
    return Response.json({ replies: await listReplyStamps(since) });
  } catch (error) {
    console.error("[api/unread GET]", error);
    return Response.json(
      { error: "안 읽은 대화를 확인하지 못했습니다. 서버 로그를 확인해 주세요." },
      { status: 502 },
    );
  }
}
