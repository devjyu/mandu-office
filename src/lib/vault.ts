/**
 * 장기 지식 저장소(Obsidian vault, GitHub 비공개 저장소)에 마크다운을 저장한다.
 * GitHub 설정과 fetch 헬퍼는 vault-github.ts에 있다.
 */
import { VaultApiError, vaultConfig, vaultRequest } from "@/lib/vault-github";

const MAX_CONTENT_CHARS = 50_000;
const MAX_TITLE_CHARS = 80;
const MAX_TAGS = 10;
const MAX_MERGED_TAGS = 30;
const MAX_TAG_CHARS = 30;
const DEFAULT_AGENT = "mandu";

export const VAULT_FOLDERS = [
  "00_Inbox",
  "00_Profile",
  "01_Wedding",
  "02_Pets",
  "03_Finance",
  "04_Fitness",
  "05_Study",
  "06_Schedule",
  "07_Projects",
  "08_People",
] as const;
export type VaultFolder = (typeof VAULT_FOLDERS)[number];

export const VAULT_MODES = ["create", "append", "replace"] as const;
export type VaultMode = (typeof VAULT_MODES)[number];

/** frontmatter의 category 값. 할 일 보드 카테고리와 맞춘다. */
const FOLDER_CATEGORY: Record<VaultFolder, string> = {
  "00_Inbox": "미분류",
  "00_Profile": "프로필",
  "01_Wedding": "웨딩",
  "02_Pets": "반려견",
  "03_Finance": "재테크",
  "04_Fitness": "운동",
  "05_Study": "업무·공부",
  "06_Schedule": "일정",
  "07_Projects": "프로젝트",
  "08_People": "인맥",
};

const MODE_LABEL: Record<VaultMode, string> = {
  create: "새로 만듦",
  append: "끝에 추가",
  replace: "본문 교체",
};

export interface SaveToVaultInput {
  folder: unknown;
  title: unknown;
  content: unknown;
  tags?: unknown;
  mode?: unknown;
}

/** 모델이 준 제목을 안전한 파일명으로 바꾼다. 폴더는 enum이라 경로 이탈은 파일명만 막으면 된다. */
function toFileName(title: string): string {
  const name = title
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  const clipped = Array.from(name).slice(0, MAX_TITLE_CHARS).join("");
  const safe = clipped.replace(/^[.\s]+|[.\s]+$/g, "");
  if (!safe || safe.toLowerCase() === ".git") {
    throw new Error(`제목으로 쓸 수 없는 값입니다: ${title}`);
  }
  return safe;
}

function cleanTags(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const tags = raw
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) =>
      tag
        .normalize("NFC")
        .replace(/^#+/, "")
        .trim()
        .replace(/\s+/g, "-")
        .replace(/[^\p{L}\p{N}_\-/]/gu, "")
        .slice(0, MAX_TAG_CHARS),
    )
    // 옵시디언은 숫자로만 된 태그를 태그로 인식하지 않는다.
    .filter((tag) => tag && !/^\d+$/.test(tag));
  return [...new Set(tags)].slice(0, max);
}

/** frontmatter의 agent 값. YAML이 깨지지 않도록 소문자 영문·숫자·_·-만 허용한다. */
function cleanAgent(agent: string): string {
  return /^[a-z][a-z0-9_-]{0,19}$/.test(agent) ? agent : "unknown";
}

/** JSON 문자열은 YAML 큰따옴표 문자열로도 유효하다. */
function yamlList(items: string[]): string {
  return `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;
}

function todayKst(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

function splitFrontmatter(text: string): { front: string | null; body: string } {
  const match = text.match(FRONTMATTER);
  return match
    ? { front: match[1], body: text.slice(match[0].length) }
    : { front: null, body: text };
}

function buildFrontmatter(
  title: string,
  folder: VaultFolder,
  tags: string[],
  date: string,
  agent: string,
): string {
  return [
    "---",
    `title: ${JSON.stringify(title)}`,
    `date: ${date}`,
    `updated: ${date}`,
    `tags: ${yamlList(tags)}`,
    `category: ${JSON.stringify(FOLDER_CATEGORY[folder])}`,
    "source: mandu-office",
    `agent: ${agent}`,
    "---",
  ].join("\n");
}

function parseInlineTags(inner: string): string[] {
  try {
    const parsed: unknown = JSON.parse(`[${inner}]`);
    if (Array.isArray(parsed)) return parsed.filter((t): t is string => typeof t === "string");
  } catch {
    // 따옴표 없는 형태(tags: [a, b])는 아래에서 쉼표로 나눠 읽는다.
  }
  return inner
    .split(",")
    .map((tag) => tag.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

/** 기존 frontmatter는 그대로 두고 updated 갱신과 태그 합치기만 한다. agent는 최초 작성자로 남긴다. */
function updateFrontmatter(front: string, date: string, newTags: string[]): string {
  let out = /^updated:.*$/m.test(front)
    ? front.replace(/^updated:.*$/m, () => `updated: ${date}`)
    : `${front}\nupdated: ${date}`;

  if (newTags.length > 0) {
    const inline = out.match(/^tags:[ \t]*\[(.*)\][ \t]*$/m);
    if (inline) {
      const merged = cleanTags([...parseInlineTags(inline[1]), ...newTags], MAX_MERGED_TAGS);
      out = out.replace(inline[0], () => `tags: ${yamlList(merged)}`);
    } else if (!/^tags:/m.test(out)) {
      out += `\ntags: ${yamlList(newTags)}`;
    }
    // 블록 리스트 등 다른 형태의 tags는 사용자가 손으로 고친 것이므로 건드리지 않는다.
  }
  return out;
}

async function getFile(
  encodedPath: string,
  branch: string,
): Promise<{ sha: string; text: string } | null> {
  try {
    const file = await vaultRequest<{
      type?: string;
      sha: string;
      content?: string;
      encoding?: string;
    }>(`/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`);
    if (Array.isArray(file) || file.type !== "file") {
      throw new Error("같은 이름의 폴더가 있어 파일로 쓸 수 없습니다.");
    }
    if (file.encoding !== "base64") {
      throw new Error("기존 파일이 너무 커서 읽을 수 없습니다.");
    }
    const text = Buffer.from(file.content ?? "", "base64").toString("utf8");
    return { sha: file.sha, text: text.replace(/\r\n/g, "\n") };
  } catch (error) {
    if (error instanceof VaultApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * 문서를 저장한다. agent는 새 파일의 frontmatter `agent` 필드에 기록할 에이전트 id다.
 * (append/replace는 기존 frontmatter를 유지하므로 최초 작성자가 남는다.)
 */
export async function saveToVault(
  input: SaveToVaultInput,
  agent: string = DEFAULT_AGENT,
): Promise<string> {
  const { folder, title, content } = input;
  const mode = input.mode ?? "create";

  if (typeof folder !== "string" || !(VAULT_FOLDERS as readonly string[]).includes(folder)) {
    throw new Error(`folder는 다음 중 하나여야 합니다: ${VAULT_FOLDERS.join(", ")}`);
  }
  if (typeof mode !== "string" || !(VAULT_MODES as readonly string[]).includes(mode)) {
    throw new Error(`mode는 다음 중 하나여야 합니다: ${VAULT_MODES.join(", ")}`);
  }
  if (typeof title !== "string") throw new Error("title은 문자열이어야 합니다.");
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("content는 비어 있지 않은 문자열이어야 합니다.");
  }
  if (content.length > MAX_CONTENT_CHARS) {
    throw new Error(`content가 너무 깁니다 (최대 ${MAX_CONTENT_CHARS}자).`);
  }

  const vaultFolder = folder as VaultFolder;
  const vaultMode = mode as VaultMode;
  const fileName = toFileName(title);
  const path = `${vaultFolder}/${fileName}.md`;
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const tags = cleanTags(input.tags, MAX_TAGS);
  const date = todayKst();
  const agentId = cleanAgent(agent);
  // 모델이 frontmatter를 직접 써도 서버가 만든 것만 남기도록 제거한다.
  const body = splitFrontmatter(content.replace(/\r\n/g, "\n")).body.trim();
  if (!body) throw new Error("content에 본문이 없습니다.");

  const { branch } = vaultConfig();

  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await getFile(encodedPath, branch);

    if (vaultMode === "create" && existing) {
      throw new Error(
        `이미 있는 파일입니다: ${path}. 내용을 이어 쓰려면 mode=append, 바꾸려면 mode=replace를 쓰세요.`,
      );
    }
    if (vaultMode !== "create" && !existing) {
      throw new Error(`파일이 없습니다: ${path}. mode=create로 먼저 만드세요.`);
    }

    let text: string;
    if (!existing) {
      text = `${buildFrontmatter(fileName, vaultFolder, tags, date, agentId)}\n\n${body}\n`;
    } else {
      const { front, body: oldBody } = splitFrontmatter(existing.text);
      const header = front
        ? `---\n${updateFrontmatter(front, date, tags)}\n---`
        : buildFrontmatter(fileName, vaultFolder, tags, date, agentId);
      const nextBody = vaultMode === "append" ? `${oldBody.trimEnd()}\n\n${body}` : body;
      text = `${header}\n\n${nextBody.replace(/^\n+/, "")}\n`;
    }

    try {
      const result = await vaultRequest<{ commit: { html_url: string } }>(
        `/contents/${encodedPath}`,
        {
          method: "PUT",
          body: {
            message: `vault: ${vaultMode} ${path}`,
            content: Buffer.from(text, "utf8").toString("base64"),
            branch,
            ...(existing ? { sha: existing.sha } : {}),
          },
        },
      );
      return `저장 완료 (${MODE_LABEL[vaultMode]}): ${path}\n커밋: ${result.commit.html_url}`;
    } catch (error) {
      // 읽은 뒤 다른 곳에서 파일이 바뀌면 409/422가 난다. 한 번만 다시 읽고 시도한다.
      const conflict =
        error instanceof VaultApiError && (error.status === 409 || error.status === 422);
      if (!conflict || attempt === 1) throw error;
    }
  }
  throw new Error("저장에 실패했습니다.");
}
