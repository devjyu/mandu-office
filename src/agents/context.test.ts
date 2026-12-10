import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readVaultText: vi.fn(),
  getMemories: vi.fn(),
}));

vi.mock("@/lib/vault-read", () => ({ readVaultText: mocks.readVaultText }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  getMemories: mocks.getMemories,
}));

const {
  MEMORY_PROMPT_LIMIT,
  PROFILE_PROMPT_LIMIT,
  formatMemoryLines,
  loadUserContext,
  resetProfileCache,
  trimProfile,
} = await import("./context");
const { buildSubAgentPrompt, buildSystemPrompt } = await import("./prompt");

beforeEach(() => {
  resetProfileCache();
  mocks.getMemories.mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("trimProfile", () => {
  it("frontmatter를 빼고 본문만 남긴다", () => {
    expect(trimProfile('---\r\ntitle: "나"\r\n---\r\n\r\n## 기본 프로필\r\n- 이름: 지우\r\n')).toBe(
      "## 기본 프로필\n- 이름: 지우",
    );
  });

  it("상한을 넘으면 자르고 전체 경로를 안내한다", () => {
    const result = trimProfile("가".repeat(PROFILE_PROMPT_LIMIT + 100));
    expect(result.startsWith("가".repeat(PROFILE_PROMPT_LIMIT))).toBe(true);
    expect(result).toContain("read_obsidian으로 00_Profile/나.md");
  });
});

describe("formatMemoryLines", () => {
  it("기억이 없으면 안내 문구", () => {
    expect(formatMemoryLines([])).toEqual({ text: "(아직 저장된 기억이 없습니다)", omitted: 0 });
  });

  it("상한 안이면 모두 저장 순서대로 싣는다", () => {
    const result = formatMemoryLines([
      { category: "웨딩", content: "첫째" },
      { category: "", content: "둘째\n줄바꿈" },
    ]);
    expect(result).toEqual({ text: "- [웨딩] 첫째\n- [기타] 둘째 줄바꿈", omitted: 0 });
  });

  it("상한을 넘으면 최근 기억부터 채우고 빠진 개수를 알려 준다", () => {
    const memories = Array.from({ length: 50 }, (_, i) => ({
      category: "기타",
      content: `${String(i).padStart(2, "0")} ${"x".repeat(80)}`,
    }));
    const result = formatMemoryLines(memories);
    expect(result.text.length).toBeLessThanOrEqual(MEMORY_PROMPT_LIMIT);
    expect(result.omitted).toBeGreaterThan(0);
    const lines = result.text.split("\n");
    expect(lines.at(-1)).toContain("49 ");
    expect(lines.length + result.omitted).toBe(50);
  });

  it("가장 최근 기억은 길어도 싣는다", () => {
    const long = "y".repeat(MEMORY_PROMPT_LIMIT + 10);
    const result = formatMemoryLines([{ category: "a", content: "old" }, { category: "b", content: long }]);
    expect(result.text).toBe(`- [b] ${long}`);
    expect(result.omitted).toBe(1);
  });
});

describe("loadUserContext", () => {
  it("프로필은 캐시해서 두 번째 요청에는 vault를 읽지 않는다", async () => {
    mocks.readVaultText.mockResolvedValue("---\ntitle: x\n---\n프로필 본문");
    expect((await loadUserContext()).profile).toBe("프로필 본문");
    expect((await loadUserContext()).profile).toBe("프로필 본문");
    expect(mocks.readVaultText).toHaveBeenCalledTimes(1);
    expect(mocks.readVaultText).toHaveBeenCalledWith("00_Profile/나.md");
  });

  it("vault 오류여도 null로 계속하고, 실패는 캐시하지 않는다", async () => {
    mocks.readVaultText.mockRejectedValueOnce(new Error("env missing"));
    mocks.readVaultText.mockResolvedValueOnce("다시 읽음");
    expect((await loadUserContext()).profile).toBeNull();
    expect((await loadUserContext()).profile).toBe("다시 읽음");
  });

  it("기억 조회가 실패해도 빈 배열로 계속한다", async () => {
    mocks.readVaultText.mockResolvedValue(null);
    mocks.getMemories.mockRejectedValue(new Error("db down"));
    expect(await loadUserContext()).toEqual({ profile: null, memories: [] });
  });
});

describe("프롬프트의 사용자 맥락", () => {
  const context = {
    profile: "- 이름: 지우",
    memories: [{ category: "웨딩", content: "예식 2028-02-19" }],
  };

  it("직접 응답 프롬프트에 프로필과 최근 기억이 실린다", () => {
    const prompt = buildSystemPrompt("mandu", context);
    expect(prompt).toContain("[사용자 프로필 - vault 00_Profile/나.md]\n아래는");
    expect(prompt).toContain("- 이름: 지우");
    expect(prompt).toContain("- [웨딩] 예식 2028-02-19");
    expect(prompt).not.toContain("생략했다");
  });

  it("프로필이 없으면 프로필 섹션을 넣지 않는다", () => {
    expect(buildSystemPrompt("dev", { profile: null, memories: [] })).not.toContain(
      "[사용자 프로필",
    );
  });

  it("하위 에이전트 프롬프트는 프로필을 다시 읽지 말라고 안내한다", () => {
    const prompt = buildSubAgentPrompt("dubu", context);
    expect(prompt).toContain("이 문서는 다시 읽지 않는다.\n- 이름: 지우");
  });
});
