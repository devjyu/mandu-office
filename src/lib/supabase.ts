import type { AgentId } from "@/lib/chat";

/** DB messages 테이블의 한 행 */
export interface MessageRow {
  id?: number | string;
  role: "user" | "assistant";
  agent: AgentId | null;
  content: string;
  created_at?: string;
}

/** DB memories 테이블의 한 행 (사용자 공용 기억) */
export interface MemoryRow {
  category: string;
  content: string;
}

/** 앞뒤 공백과 감싸진 따옴표(", ')를 제거한다. */
function stripWrapping(value: string): string {
  return value
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function config() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 환경변수를 모두 설정해야 합니다.",
    );
  }

  // 끝의 슬래시(/+)와 '/rest/v1'(반복/조합 포함)을 제거해 베이스 URL만 남긴다.
  const cleanBaseUrl = stripWrapping(SUPABASE_URL).replace(
    /(?:\/rest\/v1|\/)+$/i,
    "",
  );
  const key = stripWrapping(SUPABASE_SERVICE_ROLE_KEY);

  if (!cleanBaseUrl || !key) {
    throw new Error(
      "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 환경변수를 모두 설정해야 합니다.",
    );
  }

  return { cleanBaseUrl, key };
}

interface RequestInitLike {
  method?: "GET" | "POST" | "DELETE";
  query?: string;
  body?: unknown;
  prefer?: string;
}

/** Supabase REST(PostgREST) 호출. 서버에서만 사용한다(service role 키). */
async function supabaseRequest(
  table: "messages" | "memories",
  init: RequestInitLike = {},
): Promise<Response> {
  const { cleanBaseUrl, key } = config();
  const url = `${cleanBaseUrl}/rest/v1/${table}`;
  const method = init.method ?? "GET";
  const response = await fetch(`${url}${init.query ? `?${init.query}` : ""}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 500);
    throw new Error(
      `Supabase ${method} ${table} 실패 (${response.status}): ${detail}`,
    );
  }
  return response;
}

/** messages 테이블 호출. */
export function supabaseMessages(init: RequestInitLike = {}): Promise<Response> {
  return supabaseRequest("messages", init);
}

/** created_at 오름차순으로 전체 대화를 조회한다. */
export async function listMessages(): Promise<MessageRow[]> {
  const response = await supabaseMessages({
    query: "select=id,role,agent,content,created_at&order=created_at.asc,id.asc",
  });
  return (await response.json()) as MessageRow[];
}

export async function insertMessage(row: MessageRow): Promise<void> {
  await supabaseMessages({
    method: "POST",
    body: row,
    prefer: "return=minimal",
  });
}

/** 전체 대화를 삭제한다. PostgREST는 조건 없는 DELETE를 막으므로 id not null 조건을 건다. */
export async function deleteAllMessages(): Promise<void> {
  await supabaseMessages({
    method: "DELETE",
    query: "id=not.is.null",
    prefer: "return=minimal",
  });
}

/** created_at 오름차순으로 전체 공용 기억(category, content)을 조회한다. */
export async function getMemories(): Promise<MemoryRow[]> {
  const response = await supabaseRequest("memories", {
    query: "select=category,content&order=created_at.asc",
  });
  return (await response.json()) as MemoryRow[];
}

/** memories 테이블에 새 기억을 저장한다. */
export async function addMemory(
  category: string,
  content: string,
): Promise<void> {
  await supabaseRequest("memories", {
    method: "POST",
    body: { category, content },
    prefer: "return=minimal",
  });
}
