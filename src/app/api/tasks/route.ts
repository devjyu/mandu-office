import { isAuthenticated } from "@/lib/auth";
import {
  addTask,
  deleteTask,
  getTasks,
  parseNewTask,
  parseTaskId,
  toggleTask,
} from "@/lib/supabase";

const UNAUTHORIZED = () =>
  Response.json({ error: "인증이 필요합니다." }, { status: 401 });

const BAD_REQUEST = (error: string) =>
  Response.json({ error }, { status: 400 });

const NOT_FOUND = () =>
  Response.json({ error: "해당 할 일을 찾을 수 없습니다." }, { status: 404 });

const UPSTREAM_ERROR = (error: string) =>
  Response.json({ error }, { status: 502 });

/** JSON 객체 body를 읽는다. 없거나 형식이 다르면 빈 객체. */
async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

export async function GET() {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  try {
    return Response.json({ tasks: await getTasks() });
  } catch (error) {
    console.error("[api/tasks GET]", error);
    return UPSTREAM_ERROR(
      "할 일을 불러오지 못했습니다. 서버 로그를 확인해 주세요.",
    );
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  const body = await readJson(request);
  const parsed = parseNewTask({
    category: body.category,
    title: body.title,
    dueDate: body.due_date,
  });
  if (!parsed.ok) return BAD_REQUEST(parsed.error);

  try {
    const task = await addTask(parsed.category, parsed.title, parsed.dueDate);
    return Response.json({ task }, { status: 201 });
  } catch (error) {
    console.error("[api/tasks POST]", error);
    return UPSTREAM_ERROR(
      "할 일을 추가하지 못했습니다. 서버 로그를 확인해 주세요.",
    );
  }
}

export async function PATCH(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  const body = await readJson(request);
  const id = parseTaskId(body.id);
  if (id === null) return BAD_REQUEST("올바른 id가 필요합니다.");
  if (typeof body.is_completed !== "boolean") {
    return BAD_REQUEST("is_completed는 true 또는 false여야 합니다.");
  }

  try {
    const task = await toggleTask(id, body.is_completed);
    if (!task) return NOT_FOUND();
    return Response.json({ task });
  } catch (error) {
    console.error("[api/tasks PATCH]", error);
    return UPSTREAM_ERROR(
      "할 일 상태를 바꾸지 못했습니다. 서버 로그를 확인해 주세요.",
    );
  }
}

export async function DELETE(request: Request) {
  if (!(await isAuthenticated())) return UNAUTHORIZED();

  // id는 ?id= 쿼리 또는 JSON body로 받는다.
  const queryId = new URL(request.url).searchParams.get("id");
  const id = parseTaskId(queryId ?? (await readJson(request)).id);
  if (id === null) return BAD_REQUEST("올바른 id가 필요합니다.");

  try {
    if (!(await deleteTask(id))) return NOT_FOUND();
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[api/tasks DELETE]", error);
    return UPSTREAM_ERROR(
      "할 일을 삭제하지 못했습니다. 서버 로그를 확인해 주세요.",
    );
  }
}
