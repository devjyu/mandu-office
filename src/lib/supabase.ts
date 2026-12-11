import {
  TASK_CATEGORIES,
  type AgentId,
  type DelegationTrace,
  type RoomId,
  type TaskCategory,
} from "@/lib/chat";
import type { AttachmentMeta } from "@/lib/chat-attachments";

/** DB messages 테이블의 한 행 */
export interface MessageRow {
  id?: number | string;
  role: "user" | "assistant";
  agent: AgentId | null;
  content: string;
  /** 채팅방. 마이그레이션 전에 저장된 행은 DB 기본값 'general'이다. */
  room: RoomId;
  /** 만두의 위임 내역. 위임이 없었거나 기존 행이면 null(또는 생략). */
  delegations?: DelegationTrace[] | null;
  /**
   * 사용자 메시지에 붙은 첨부의 메타데이터(이름·MIME·종류·크기). 원본 데이터는 저장하지 않는다.
   * 첨부가 없으면 생략한다. (마이그레이션 전 DB에서도 첨부 없는 대화는 그대로 저장되도록)
   */
  attachments_meta?: AttachmentMeta[] | null;
  /**
   * 위임받아 생긴 대화가 가리키는 원본 메시지(다른 방의 답변 행) id.
   * 직접 나눈 대화와 기존 행은 null(또는 생략).
   */
  parent_id?: string | null;
  created_at?: string;
}

/** DB memories 테이블의 한 행 (사용자 공용 기억) */
export interface MemoryRow {
  category: string;
  content: string;
}

/** memories 테이블의 한 행 (id, 저장 시각 포함). 기억 조회·수정·삭제 도구가 쓴다. */
export interface MemoryRecord extends MemoryRow {
  id: string;
  created_at?: string;
}

/** 할 일 보드 카테고리. 클라이언트도 쓰도록 chat.ts에 정의하고 여기서 다시 내보낸다. */
export { TASK_CATEGORIES };
export type { TaskCategory };

export const MAX_TASK_TITLE_LENGTH = 200;
export const MAX_TASK_DUE_DATE_LENGTH = 100;

/** DB tasks 테이블의 한 행 */
export interface TaskRow {
  id: number | string;
  category: string;
  title: string;
  due_date: string | null;
  is_completed: boolean;
  created_at?: string;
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

export interface RequestInitLike {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: string;
  body?: unknown;
  prefer?: string;
}

/** Supabase REST(PostgREST) 호출. 서버에서만 사용한다(service role 키). */
export async function supabaseRequest(
  table:
    | "messages"
    | "memories"
    | "tasks"
    | "llm_usage"
    | "people"
    | "workout_logs"
    | "rpc/llm_usage_daily",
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

/**
 * created_at 오름차순으로 대화를 조회한다.
 * room을 주면 해당 방만, 생략하면 모든 방을 돌려준다. (room은 RoomId 타입이라 쿼리스트링에 안전하다.)
 */
export async function listMessages(room?: RoomId): Promise<MessageRow[]> {
  const roomFilter = room ? `&room=eq.${room}` : "";
  const response = await supabaseMessages({
    query: `select=id,role,agent,content,room,delegations,attachments_meta,parent_id,created_at${roomFilter}&order=created_at.asc,id.asc`,
  });
  return (await response.json()) as MessageRow[];
}

/** 메시지 한 행을 저장하고 생성된 id를 돌려준다. id를 확인하지 못하면 null. */
export async function insertMessage(row: MessageRow): Promise<string | null> {
  const response = await supabaseMessages({
    method: "POST",
    query: "select=id",
    body: row,
    prefer: "return=representation",
  });
  const rows = (await response.json().catch(() => null)) as { id?: unknown }[] | null;
  const id = Array.isArray(rows) ? rows[0]?.id : undefined;
  return typeof id === "string" ? id : null;
}

/** 특정 방의 대화만 삭제한다. 다른 방의 대화는 건드리지 않는다. */
export async function deleteRoomMessages(room: RoomId): Promise<void> {
  await supabaseMessages({
    method: "DELETE",
    query: `room=eq.${room}`,
    prefer: "return=minimal",
  });
}

/** 모든 방의 대화를 삭제한다. PostgREST는 조건 없는 DELETE를 막으므로 id not null 조건을 건다. */
export async function deleteAllMessages(): Promise<void> {
  await supabaseMessages({
    method: "DELETE",
    query: "id=not.is.null",
    prefer: "return=minimal",
  });
}

/** created_at 오름차순으로 전체 공용 기억(category, content)을 조회한다. 프롬프트 주입용이라 id는 가져오지 않는다. */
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

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEMORY_COLUMNS = "id,category,content,created_at";

/**
 * 기억 id를 검증한다. id는 쿼리스트링에 들어가므로 uuid 형식만 허용하고,
 * 통과하면 소문자 uuid를 돌려준다. 형식이 틀리면 null.
 */
export function parseMemoryId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function requireMemoryId(id: unknown): string {
  const parsed = parseMemoryId(id);
  if (parsed === null) throw new Error("올바르지 않은 기억 id입니다.");
  return parsed;
}

async function readMemoryRecords(response: Response): Promise<MemoryRecord[]> {
  const rows = (await response.json()) as unknown;
  return Array.isArray(rows) ? (rows as MemoryRecord[]) : [];
}

/** id, created_at을 포함해 전체 기억을 오래된 순으로 조회한다. */
export async function listMemoryRecords(): Promise<MemoryRecord[]> {
  const response = await supabaseRequest("memories", {
    query: `select=${MEMORY_COLUMNS}&order=created_at.asc`,
  });
  return readMemoryRecords(response);
}

/** id로 기억 한 건을 조회한다. 없으면 null. */
export async function getMemoryById(id: string): Promise<MemoryRecord | null> {
  const response = await supabaseRequest("memories", {
    query: `select=${MEMORY_COLUMNS}&id=eq.${requireMemoryId(id)}`,
  });
  const rows = await readMemoryRecords(response);
  return rows[0] ?? null;
}

/** 기억의 content/category를 수정하고 수정된 행을 돌려준다. 해당 id가 없으면 null. */
export async function updateMemoryById(
  id: string,
  patch: { content?: string; category?: string },
): Promise<MemoryRecord | null> {
  const response = await supabaseRequest("memories", {
    method: "PATCH",
    query: `id=eq.${requireMemoryId(id)}&select=${MEMORY_COLUMNS}`,
    body: patch,
    prefer: "return=representation",
  });
  const rows = await readMemoryRecords(response);
  return rows[0] ?? null;
}

/** 기억 한 건을 삭제하고 삭제된 행을 돌려준다. 해당 id가 없으면 null. */
export async function deleteMemoryById(
  id: string,
): Promise<MemoryRecord | null> {
  const response = await supabaseRequest("memories", {
    method: "DELETE",
    query: `id=eq.${requireMemoryId(id)}&select=${MEMORY_COLUMNS}`,
    prefer: "return=representation",
  });
  const rows = await readMemoryRecords(response);
  return rows[0] ?? null;
}

/** llm_usage 테이블의 한 행(모델 호출 한 번) */
export interface LlmUsageRow {
  agent: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  room: string | null;
}

/** 모델 사용량 여러 행을 한 번에 저장한다. 빈 배열이면 호출하지 않는다. */
export async function insertLlmUsage(rows: LlmUsageRow[]): Promise<void> {
  if (rows.length === 0) return;
  await supabaseRequest("llm_usage", { method: "POST", body: rows, prefer: "return=minimal" });
}

/** llm_usage_daily 함수가 돌려주는 한 행: 한국 날짜·에이전트·모델별 합계 */
export interface LlmUsageDailyRow {
  /** 한국 날짜 'YYYY-MM-DD' */
  day: string;
  agent: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  calls: number;
}

/** since(UTC ISO) 이후의 사용량을 한국 날짜·에이전트·모델별로 묶어 조회한다. */
export async function getLlmUsageDaily(since: string): Promise<LlmUsageDailyRow[]> {
  const response = await supabaseRequest("rpc/llm_usage_daily", {
    method: "POST",
    body: { since },
  });
  const rows = (await response.json()) as Record<string, unknown>[];
  if (!Array.isArray(rows)) return [];
  // bigint 합계는 문자열로 올 수 있어 숫자로 바꾼다.
  const num = (value: unknown) => {
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n) ? n : 0;
  };
  return rows.map((row) => ({
    day: String(row.day ?? ""),
    agent: String(row.agent ?? ""),
    provider: String(row.provider ?? ""),
    model: String(row.model ?? ""),
    input_tokens: num(row.input_tokens),
    output_tokens: num(row.output_tokens),
    calls: num(row.calls),
  }));
}

/** 안 읽은 수 계산에 쓰는 답변 행(방과 시각만) */
export interface ReplyStamp {
  room: RoomId;
  created_at: string;
}

/** 안 읽은 수 계산용으로 조회하는 최대 행 수 */
export const REPLY_STAMP_LIMIT = 1_000;

/**
 * since 이후의 모든 방 답변(assistant 행)의 방과 시각을 최신순으로 조회한다.
 * since는 호출하는 쪽에서 ISO 시각으로 검증한다.
 */
export async function listReplyStamps(since: string): Promise<ReplyStamp[]> {
  const response = await supabaseMessages({
    query: `select=room,created_at&role=eq.assistant&created_at=gt.${encodeURIComponent(since)}&order=created_at.desc&limit=${REPLY_STAMP_LIMIT}`,
  });
  return (await response.json()) as ReplyStamp[];
}

/** 새 할 일 입력을 검증·정규화한다. 실패하면 사용자에게 보여 줄 오류 메시지를 돌려준다. */
export function parseNewTask(input: {
  category?: unknown;
  title?: unknown;
  dueDate?: unknown;
}):
  | { ok: true; category: TaskCategory; title: string; dueDate: string | null }
  | { ok: false; error: string } {
  const category =
    typeof input.category === "string" ? input.category.trim() : "";
  if (!(TASK_CATEGORIES as readonly string[]).includes(category)) {
    return {
      ok: false,
      error: `category는 ${TASK_CATEGORIES.join(", ")} 중 하나여야 합니다.`,
    };
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) {
    return { ok: false, error: "title은 비어 있지 않은 문자열이어야 합니다." };
  }
  if (title.length > MAX_TASK_TITLE_LENGTH) {
    return {
      ok: false,
      error: `title은 ${MAX_TASK_TITLE_LENGTH}자 이하여야 합니다.`,
    };
  }

  let dueDate: string | null = null;
  if (input.dueDate !== undefined && input.dueDate !== null) {
    if (typeof input.dueDate !== "string") {
      return { ok: false, error: "due_date는 문자열이어야 합니다." };
    }
    const trimmed = input.dueDate.trim();
    if (trimmed.length > MAX_TASK_DUE_DATE_LENGTH) {
      return {
        ok: false,
        error: `due_date는 ${MAX_TASK_DUE_DATE_LENGTH}자 이하여야 합니다.`,
      };
    }
    dueDate = trimmed || null;
  }

  return { ok: true, category: category as TaskCategory, title, dueDate };
}

/**
 * 할 일 id를 검증한다. id는 쿼리스트링에 들어가므로
 * 숫자 또는 영문·숫자·'-'·'_' 로만 된 문자열(최대 64자)만 허용한다.
 */
export function parseTaskId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    return value;
  }
  return null;
}

function requireTaskId(id: unknown): string {
  const parsed = parseTaskId(id);
  if (parsed === null) throw new Error("올바르지 않은 할 일 id입니다.");
  return parsed;
}

const TASK_COLUMNS = "id,category,title,due_date,is_completed,created_at";

/** 전체 할 일을 조회한다. 미완료가 먼저, 같은 상태 안에서는 최신순. */
export async function getTasks(): Promise<TaskRow[]> {
  const response = await supabaseRequest("tasks", {
    query: `select=${TASK_COLUMNS}&order=is_completed.asc,created_at.desc`,
  });
  return (await response.json()) as TaskRow[];
}

/** tasks 테이블에 새 할 일을 저장하고 생성된 행을 돌려준다. */
export async function addTask(
  category: string,
  title: string,
  dueDate?: string | null,
): Promise<TaskRow> {
  const response = await supabaseRequest("tasks", {
    method: "POST",
    query: `select=${TASK_COLUMNS}`,
    body: {
      category,
      title,
      is_completed: false,
      ...(dueDate ? { due_date: dueDate } : {}),
    },
    prefer: "return=representation",
  });
  const rows = (await response.json()) as TaskRow[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("할 일이 저장됐는지 확인하지 못했습니다.");
  }
  return rows[0];
}

/** 특정 할 일의 완료 상태를 바꾼다. 해당 id가 없으면 null. */
export async function toggleTask(
  id: number | string,
  isCompleted: boolean,
): Promise<TaskRow | null> {
  const response = await supabaseRequest("tasks", {
    method: "PATCH",
    query: `id=eq.${requireTaskId(id)}&select=${TASK_COLUMNS}`,
    body: { is_completed: isCompleted },
    prefer: "return=representation",
  });
  const rows = (await response.json()) as TaskRow[];
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

/** 특정 할 일을 삭제한다. 삭제된 행이 있으면 true. */
export async function deleteTask(id: number | string): Promise<boolean> {
  const response = await supabaseRequest("tasks", {
    method: "DELETE",
    query: `id=eq.${requireTaskId(id)}&select=id`,
    prefer: "return=representation",
  });
  const rows = (await response.json()) as unknown[];
  return Array.isArray(rows) && rows.length > 0;
}
