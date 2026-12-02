/**
 * 장기 지식 저장소(Obsidian vault, GitHub 비공개 저장소)용 GitHub API 공용 헬퍼.
 * github.ts는 코드 저장소 하나에 고정돼 있어서 별도 환경변수(VAULT_GITHUB_*)로 분리했다.
 * 저장(vault.ts)과 읽기(vault-read.ts)가 함께 쓴다.
 */
const API = "https://api.github.com";
const DEFAULT_BRANCH = "main";

export class VaultApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function vaultConfig() {
  const { VAULT_GITHUB_TOKEN, VAULT_GITHUB_OWNER, VAULT_GITHUB_REPO, VAULT_GITHUB_BRANCH } =
    process.env;
  if (!VAULT_GITHUB_TOKEN || !VAULT_GITHUB_OWNER || !VAULT_GITHUB_REPO) {
    throw new Error(
      "VAULT_GITHUB_TOKEN, VAULT_GITHUB_OWNER, VAULT_GITHUB_REPO 환경변수를 모두 설정해야 합니다.",
    );
  }
  return {
    token: VAULT_GITHUB_TOKEN,
    branch: VAULT_GITHUB_BRANCH || DEFAULT_BRANCH,
    base: `${API}/repos/${encodeURIComponent(VAULT_GITHUB_OWNER)}/${encodeURIComponent(VAULT_GITHUB_REPO)}`,
  };
}

export async function vaultRequest<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { token, base } = vaultConfig();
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
    throw new VaultApiError(
      `vault GitHub API ${init.method ?? "GET"} 실패 (${response.status}): ${detail}`,
      response.status,
    );
  }
  return (await response.json()) as T;
}
