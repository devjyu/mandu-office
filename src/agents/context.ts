/**
 * 모든 에이전트 프롬프트에 싣는 사용자 맥락: 핵심 프로필(vault 00_Profile/나.md)과 최근 공용 기억.
 * 둘 다 글자 수 상한이 있어, 데이터가 늘어도 프롬프트가 무한히 커지지 않는다.
 * 나머지 기억은 list_memories, 나머지 노트는 list_obsidian/read_obsidian으로 조회한다.
 */
import { getMemories, type MemoryRow } from "@/lib/supabase";
import { readVaultText } from "@/lib/vault-read";

export const PROFILE_PATH = "00_Profile/나.md";
/** 프롬프트에 싣는 프로필 최대 글자 수 */
export const PROFILE_PROMPT_LIMIT = 2_500;
/** 프롬프트에 싣는 공용 기억 최대 글자 수(최근 것부터 채운다) */
export const MEMORY_PROMPT_LIMIT = 1_500;
/** 프로필 캐시 유지 시간. 같은 서버 인스턴스에서 GitHub 호출을 줄인다. */
const PROFILE_CACHE_MS = 10 * 60_000;

export interface UserContext {
  /** 00_Profile/나.md 본문(frontmatter 제외, 상한 적용). 없거나 읽지 못하면 null. */
  profile: string | null;
  memories: MemoryRow[];
}

let profileCache: { text: string | null; expiresAt: number } | null = null;

/** 테스트용: 프로필 캐시를 비운다. */
export function resetProfileCache(): void {
  profileCache = null;
}

const FRONTMATTER = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/;

/** frontmatter를 빼고 상한을 넘으면 자른다. */
export function trimProfile(raw: string): string {
  const body = raw.replace(/\r\n/g, "\n").replace(FRONTMATTER, "").trim();
  if (body.length <= PROFILE_PROMPT_LIMIT) return body;
  return `${body.slice(0, PROFILE_PROMPT_LIMIT)}\n…(이하 생략. 전체는 read_obsidian으로 ${PROFILE_PATH}를 읽는다)`;
}

async function loadProfile(): Promise<string | null> {
  const now = Date.now();
  if (profileCache && profileCache.expiresAt > now) return profileCache.text;
  try {
    const raw = await readVaultText(PROFILE_PATH);
    const text = raw ? trimProfile(raw) || null : null;
    profileCache = { text, expiresAt: now + PROFILE_CACHE_MS };
    return text;
  } catch (error) {
    // vault 설정이 없거나 GitHub 오류여도 채팅은 계속한다. 실패는 캐시하지 않는다.
    console.error("[agents/context] 프로필 조회 실패", error);
    return null;
  }
}

async function loadMemoryRows(): Promise<MemoryRow[]> {
  try {
    const memories = await getMemories();
    return Array.isArray(memories) ? memories : [];
  } catch (error) {
    console.error("[api/chat] 공용 기억 조회 실패", error);
    return [];
  }
}

/** 프로필과 공용 기억을 동시에 불러온다. 어느 쪽이 실패해도 빈 값으로 계속한다. */
export async function loadUserContext(): Promise<UserContext> {
  const [profile, memories] = await Promise.all([loadProfile(), loadMemoryRows()]);
  return { profile, memories };
}

/** 한 줄로 정리한다(기억 항목이 프롬프트 구조를 흐트러뜨리지 않게). */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

/**
 * 공용 기억을 프롬프트용 목록으로 만든다. 최근 기억부터 MEMORY_PROMPT_LIMIT까지 담고,
 * 담은 것은 저장 순서대로 보여 준다. 빠진 기억이 있으면 개수를 알려 준다.
 */
export function formatMemoryLines(memories: MemoryRow[]): {
  text: string;
  omitted: number;
} {
  const lines = memories
    .filter((m) => typeof m?.content === "string" && m.content.trim())
    .map((m) => {
      const category =
        typeof m.category === "string" && m.category.trim() ? oneLine(m.category) : "기타";
      return `- [${category}] ${oneLine(m.content)}`;
    });
  if (lines.length === 0) return { text: "(아직 저장된 기억이 없습니다)", omitted: 0 };

  const picked: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const cost = lines[i].length + 1;
    // 가장 최근 기억 하나는 길어도 싣는다.
    if (picked.length > 0 && used + cost > MEMORY_PROMPT_LIMIT) break;
    picked.unshift(lines[i]);
    used += cost;
  }
  return { text: picked.join("\n"), omitted: lines.length - picked.length };
}
