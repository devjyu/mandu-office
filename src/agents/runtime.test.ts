import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRunParams, ToolOutput } from "@/lib/llm";
import { createDelegationContext } from "@/lib/delegation";

const mocks = vi.hoisted(() => ({
  runAgentLoop: vi.fn(),
  listVaultFiles: vi.fn(),
  readVaultFile: vi.fn(),
  saveToVault: vi.fn(),
}));

vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  runAgentLoop: mocks.runAgentLoop,
}));
vi.mock("@/lib/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault")>()),
  saveToVault: mocks.saveToVault,
}));
vi.mock("@/lib/vault-read", () => ({
  listVaultFiles: mocks.listVaultFiles,
  readVaultFile: mocks.readVaultFile,
}));

const { runAgent } = await import("./runtime");

/** 만두가 두부에게 위임하고, 두부가 받은 도구로 아래 calls를 실행한 결과를 모은다. */
async function delegateToDubu(
  calls: Array<{ name: string; input: Record<string, unknown> }>,
): Promise<{ sub: AgentRunParams; outputs: ToolOutput[] }> {
  const outputs: ToolOutput[] = [];
  let sub: AgentRunParams | undefined;

  mocks.runAgentLoop.mockImplementation(async (agent: string, params: AgentRunParams) => {
    if (agent === "mandu") {
      const result = await params.executeTool({
        id: "1",
        name: "ask_agent",
        input: { agent: "dubu", brief: "강아지들 체중 정리해 줘" },
      });
      return `만두 종합: ${result.content}`;
    }
    sub = params;
    for (const [index, call] of calls.entries()) {
      outputs.push(await params.executeTool({ id: String(index), ...call }));
    }
    return "두부 보고서";
  });

  await runAgent(
    [{ role: "user", content: "강아지 체중 알려 줘" }],
    "mandu",
    { profile: null, memories: [] },
    [],
    createDelegationContext(),
  );
  return { sub: sub!, outputs };
}

beforeEach(() => {
  mocks.listVaultFiles.mockResolvedValue("[목록]");
  mocks.readVaultFile.mockResolvedValue("노트 본문");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("위임받은 에이전트의 vault 읽기", () => {
  it("자기 폴더 읽기 도구만 받고, 프롬프트에 읽을 수 있는 폴더가 적힌다", async () => {
    const { sub } = await delegateToDubu([]);
    expect(sub.tools.map((tool) => tool.name)).toEqual(["list_obsidian", "read_obsidian"]);
    expect(sub.maxRounds).toBe(2);
    expect(sub.system).toContain("02_Pets, 00_Profile 폴더만 읽을 수 있고");
  });

  it("자기 폴더와 00_Profile은 읽고, 다른 폴더는 거절한다", async () => {
    const { outputs } = await delegateToDubu([
      { name: "read_obsidian", input: { path: "02_Pets/반려견 가족 프로필.md" } },
      { name: "read_obsidian", input: { path: "/00_Profile/나.md" } },
      { name: "read_obsidian", input: { path: "03_Finance/재무 개요.md" } },
    ]);
    expect(outputs[0]).toEqual({ content: "노트 본문" });
    expect(outputs[1]).toEqual({ content: "노트 본문" });
    expect(outputs[2]).toMatchObject({ isError: true });
    expect(outputs[2].content).toContain("02_Pets, 00_Profile 폴더 아래 문서만");
    expect(mocks.readVaultFile).toHaveBeenCalledTimes(2);
  });

  it("목록 조회는 폴더를 생략하면 자기 폴더 전체, 다른 폴더를 지정하면 거절한다", async () => {
    const { outputs } = await delegateToDubu([
      { name: "list_obsidian", input: {} },
      { name: "list_obsidian", input: { folder: "01_Wedding" } },
    ]);
    expect(mocks.listVaultFiles).toHaveBeenCalledTimes(1);
    expect(mocks.listVaultFiles).toHaveBeenCalledWith(["02_Pets", "00_Profile"], undefined);
    expect(outputs[1]).toMatchObject({ isError: true });
  });

  it("읽기 외 도구는 거절한다", async () => {
    const { outputs } = await delegateToDubu([
      { name: "save_to_obsidian", input: { folder: "02_Pets", title: "x", content: "y" } },
      { name: "ask_agent", input: { agent: "uyu", brief: "x" } },
    ]);
    expect(outputs.every((output) => output.isError)).toBe(true);
  });
});

describe("직접 불린 에이전트의 vault 읽기", () => {
  /** agent를 직접 불러 03_Finance와 02_Pets 노트를 읽게 한 결과 */
  async function readDirect(agent: "dubu" | "mandu" | "tudy") {
    let outputs: ToolOutput[] = [];
    let params: AgentRunParams | undefined;
    mocks.runAgentLoop.mockImplementation(async (_agent: string, p: AgentRunParams) => {
      params = p;
      outputs = [
        await p.executeTool({ id: "1", name: "read_obsidian", input: { path: "03_Finance/재무 개요.md" } }),
        await p.executeTool({ id: "2", name: "read_obsidian", input: { path: "02_Pets/반려견 가족 프로필.md" } }),
      ];
      return "답변";
    });
    await runAgent(
      [{ role: "user", content: "노트 봐 줘" }],
      agent,
      { profile: null, memories: [] },
      [],
      createDelegationContext(),
    );
    return { outputs, params: params! };
  }

  it("전문 에이전트는 직접 불려도 자기 폴더만 읽는다", async () => {
    const { outputs, params } = await readDirect("dubu");
    expect(outputs[0]).toMatchObject({ isError: true });
    expect(outputs[1]).toEqual({ content: "노트 본문" });
    const list = params.tools.find((tool) => tool.name === "list_obsidian");
    expect(list?.description).toContain("02_Pets, 00_Profile");
    // 저장 도구 등 공용 도구는 그대로 있다.
    expect(params.tools.map((tool) => tool.name)).toContain("save_to_obsidian");
  });

  it("만두는 vault 전체를 읽는다", async () => {
    const { outputs } = await readDirect("mandu");
    expect(outputs).toEqual([{ content: "노트 본문" }, { content: "노트 본문" }]);
  });

  it("터디는 05_Study와 00_Profile만 읽는다", async () => {
    const { outputs, params } = await readDirect("tudy");
    expect(outputs.every((output) => output.isError)).toBe(true);
    expect(params.system).toContain('자격증 합격 코치 "터디"');
  });
});

describe("토큰 사용량 전달", () => {
  it("위임받은 에이전트의 사용량은 그 에이전트 id로 들어온다", async () => {
    mocks.runAgentLoop.mockImplementation(async (agent: string, params: AgentRunParams) => {
      params.onUsage?.({ provider: "gemini", model: `${agent}-model`, inputTokens: 1, outputTokens: 1 });
      if (agent === "mandu") {
        await params.executeTool({ id: "1", name: "ask_agent", input: { agent: "hodu", brief: "예산" } });
      }
      return "답";
    });
    const seen: string[] = [];
    await runAgent(
      [{ role: "user", content: "예산 봐 줘" }],
      "mandu",
      { profile: null, memories: [] },
      [],
      createDelegationContext(),
      (agent, usage) => seen.push(`${agent}:${usage.model}`),
    );
    expect(seen).toEqual(["mandu:mandu-model", "hodu:hodu-model"]);
  });
});

/** requester를 직접 부르고, requester가 target에게 묻고, target이 calls를 실행한 결과를 모은다. */
async function askFrom(
  requester: "merry" | "hodu" | "dev" | "mandu",
  target: string,
  calls: Array<{ name: string; input: Record<string, unknown> }> = [],
): Promise<{ top?: AgentRunParams; sub?: AgentRunParams; askOutput?: ToolOutput; outputs: ToolOutput[] }> {
  const outputs: ToolOutput[] = [];
  const seen: { top?: AgentRunParams; sub?: AgentRunParams; askOutput?: ToolOutput } = {};
  mocks.runAgentLoop.mockImplementation(async (agent: string, params: AgentRunParams) => {
    if (agent === requester && !seen.top) {
      seen.top = params;
      seen.askOutput = await params.executeTool({ id: "q", name: "ask_agent", input: { agent: target, brief: "질문" } });
      return "최종 답";
    }
    seen.sub = params;
    for (const [index, call] of calls.entries()) {
      outputs.push(await params.executeTool({ id: String(index), ...call }));
    }
    return `${agent} 보고서`;
  });
  await runAgent(
    [{ role: "user", content: "질문" }],
    requester,
    { profile: null, memories: [] },
    [],
    createDelegationContext(),
  );
  return { ...seen, outputs };
}

const toolNames = (params?: AgentRunParams) => (params?.tools ?? []).map((tool) => tool.name);

describe("에이전트 간 협업", () => {
  it("직접 불린 메리는 호두에게 묻고, 호두는 메리에게 보고한다(조회 도구만)", async () => {
    const { top, sub, askOutput } = await askFrom("merry", "hodu");
    expect(top?.system).toContain("[동료에게 묻기]");
    expect(askOutput?.isError).toBeFalsy();
    expect(askOutput?.content).toContain("[호두의 답변");
    expect(sub?.system).toContain('동료 에이전트 "메리"가 맡긴 업무다');
    expect(toolNames(sub)).toContain("read_finance");
    expect(toolNames(sub)).not.toContain("add_transaction");
    expect(toolNames(sub)).not.toContain("ask_agent");
  });

  it("질문받은 에이전트는 다시 묻지 못한다(중첩 위임 금지)", async () => {
    const { outputs } = await askFrom("merry", "hodu", [
      { name: "ask_agent", input: { agent: "uyu", brief: "다시 묻기" } },
    ]);
    expect(outputs[0].isError).toBe(true);
  });

  it("자기 자신이나 데브에게는 묻지 못한다", async () => {
    expect((await askFrom("merry", "merry")).askOutput?.isError).toBe(true);
    expect((await askFrom("merry", "dev")).askOutput?.isError).toBe(true);
  });

  it("데브에게는 ask_agent가 없다", async () => {
    const { top, askOutput } = await askFrom("dev", "hodu");
    expect(toolNames(top)).not.toContain("ask_agent");
    expect(askOutput?.isError).toBe(true);
  });

  it("메리가 만두에게 일정 등록을 부탁하면, 만두는 06_Schedule에만 저장한다", async () => {
    mocks.saveToVault.mockResolvedValue("저장 완료: 06_Schedule/캘린더.md");
    const { sub, outputs } = await askFrom("merry", "mandu", [
      { name: "save_to_obsidian", input: { folder: "06_Schedule", title: "캘린더", content: "- 2027-03-01 드레스 투어", mode: "append" } },
      { name: "save_to_obsidian", input: { folder: "01_Wedding", title: "메모", content: "x" } },
      { name: "read_obsidian", input: { path: "06_Schedule/캘린더.md" } },
      { name: "read_obsidian", input: { path: "03_Finance/재무 개요.md" } },
    ]);
    expect(sub?.system).toContain("[일정 담당 모드]");
    expect(toolNames(sub)).not.toContain("ask_agent");
    expect(outputs[0].isError).toBeFalsy();
    expect(outputs[1].isError).toBe(true);
    expect(outputs[1].content).toContain("06_Schedule 폴더에만 저장할 수 있습니다");
    expect(outputs[2].isError).toBeFalsy();
    expect(outputs[3].isError).toBe(true);
    expect(mocks.saveToVault).toHaveBeenCalledTimes(1);
    expect(mocks.saveToVault.mock.calls[0][1]).toBe("mandu");
  });

  it("만두는 여전히 전문 에이전트에게만 묻는다", async () => {
    const { top } = await askFrom("mandu", "hodu");
    const ask = top?.tools.find((tool) => tool.name === "ask_agent");
    const targets = (ask?.parameters.properties as { agent: { enum: string[] } }).agent.enum;
    expect(targets).toContain("hodu");
    expect(targets).not.toContain("mandu");
  });
});
