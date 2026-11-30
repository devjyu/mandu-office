const API = "https://api.github.com";
const BASE_BRANCH = "main";
const MAX_LIST_ENTRIES = 1000;
const MAX_READ_BYTES = 200_000;

interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  size?: number;
}

export interface FileChange {
  path: string;
  content: string;
}

export interface CreatePrInput {
  branch: string;
  title: string;
  body?: string;
  commit_message?: string;
  files: FileChange[];
}

function repoConfig() {
  const { GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_OWNER || !GITHUB_REPO) {
    throw new Error(
      "GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO 환경변수를 모두 설정해야 합니다.",
    );
  }
  return {
    token: GITHUB_TOKEN,
    base: `${API}/repos/${encodeURIComponent(GITHUB_OWNER)}/${encodeURIComponent(GITHUB_REPO)}`,
  };
}

async function github<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { token, base } = repoConfig();
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "mandu-office",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(
      `GitHub API ${init.method ?? "GET"} ${path} 실패 (${response.status}): ${detail}`,
    );
  }
  return (await response.json()) as T;
}

/** 모델이 만든 경로는 신뢰하지 않고 저장소 내부의 상대 경로만 허용한다. */
function assertRepoPath(path: unknown): string {
  if (
    typeof path !== "string" ||
    path
      .split("/")
      .some((part) => ["", ".", ".."].includes(part) || part.toLowerCase() === ".git")
  ) {
    throw new Error(`잘못된 파일 경로입니다: ${String(path)}`);
  }
  return path;
}

function getTree(ref: string) {
  return github<{ tree: TreeEntry[]; truncated: boolean }>(
    `/git/trees/${ref}?recursive=1`,
  );
}

export async function listFiles(prefix = ""): Promise<string> {
  const { tree, truncated } = await getTree(BASE_BRANCH);
  const files = tree
    .filter((entry) => entry.type === "blob" && entry.path.startsWith(prefix))
    .map((entry) => entry.path);

  if (files.length === 0) return "해당하는 파일이 없습니다.";

  const shown = files.slice(0, MAX_LIST_ENTRIES);
  if (truncated || files.length > shown.length) {
    shown.push("(목록이 일부만 표시됨. prefix로 범위를 좁혀 다시 조회하세요.)");
  }
  return shown.join("\n");
}

export async function readFile(path: unknown): Promise<string> {
  const encoded = assertRepoPath(path).split("/").map(encodeURIComponent).join("/");
  const file = await github<{
    type?: string;
    size: number;
    content?: string;
  }>(`/contents/${encoded}?ref=${BASE_BRANCH}`);

  if (Array.isArray(file) || file.type !== "file") {
    throw new Error("파일이 아닙니다. list_files로 경로를 확인하세요.");
  }
  // 잘라서 돌려주면 create_pr가 파일 뒷부분을 지울 수 있으므로 통째로 거절한다.
  if (file.size > MAX_READ_BYTES) {
    throw new Error(`파일이 너무 커서 읽을 수 없습니다 (${file.size} bytes).`);
  }

  const bytes = Buffer.from(file.content ?? "", "base64");
  if (bytes.includes(0)) throw new Error("바이너리 파일은 읽을 수 없습니다.");
  return bytes.toString("utf8");
}

function toBranchName(raw: string): string {
  const slug = raw
    .replace(/^dev\//, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-+|-+$/g, "");
  // 접미사로 기존 브랜치와의 이름 충돌을 피한다.
  return `dev/${slug || "change"}-${Date.now().toString(36)}`;
}

export async function createPr(input: CreatePrInput): Promise<string> {
  const { branch, title, body, commit_message, files } = input;
  if (typeof branch !== "string" || typeof title !== "string" || !title.trim()) {
    throw new Error("branch와 title은 필수 문자열입니다.");
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("files에는 하나 이상의 파일이 필요합니다.");
  }
  const changes = files.map((file) => {
    if (typeof file?.content !== "string") {
      throw new Error("각 파일에는 문자열 content가 필요합니다.");
    }
    return { path: assertRepoPath(file.path), content: file.content };
  });

  const ref = await github<{ object: { sha: string } }>(
    `/git/ref/heads/${BASE_BRANCH}`,
  );
  const baseSha = ref.object.sha;
  const baseCommit = await github<{ tree: { sha: string } }>(
    `/git/commits/${baseSha}`,
  );

  // 기존 파일의 실행 권한(100755) 등을 유지한다.
  const { tree: baseTree } = await getTree(baseCommit.tree.sha);
  const modes = new Map(baseTree.map((entry) => [entry.path, entry.mode]));

  const tree = await github<{ sha: string }>("/git/trees", {
    method: "POST",
    body: {
      base_tree: baseCommit.tree.sha,
      tree: changes.map(({ path, content }) => ({
        path,
        content,
        type: "blob",
        mode: modes.get(path) ?? "100644",
      })),
    },
  });
  if (tree.sha === baseCommit.tree.sha) {
    throw new Error("main과 비교해 변경된 내용이 없습니다.");
  }

  const commit = await github<{ sha: string }>("/git/commits", {
    method: "POST",
    body: {
      message: commit_message || title,
      tree: tree.sha,
      parents: [baseSha],
    },
  });

  // 커밋까지 성공한 뒤에 브랜치를 만들어 빈 브랜치가 남지 않게 한다.
  const branchName = toBranchName(branch);
  await github("/git/refs", {
    method: "POST",
    body: { ref: `refs/heads/${branchName}`, sha: commit.sha },
  });

  try {
    const pr = await github<{ html_url: string }>("/pulls", {
      method: "POST",
      body: { title, body: body ?? "", head: branchName, base: BASE_BRANCH },
    });
    return pr.html_url;
  } catch (error) {
    throw new Error(
      `브랜치 ${branchName}는 생성됐지만 PR 생성에 실패했습니다. ${error instanceof Error ? error.message : ""}`,
    );
  }
}
