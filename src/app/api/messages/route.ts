import { isAuthenticated } from "@/lib/auth";
import { deleteAllMessages, listMessages } from "@/lib/supabase";

const UNAUTHORIZED = () =>
  Response.json({ error: "인증이 필요합니다." }, { status: 401 });

export async function GET() {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  try {
    return Response.json({ messages: await listMessages() });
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
