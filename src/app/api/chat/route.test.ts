import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOCX_MIME } from "@/lib/attachment-types";
import { PDF_NOT_SUPPORTED_MESSAGE } from "@/lib/attachments";

const mocks = vi.hoisted(() => ({
  isAuthenticated: vi.fn(),
  runAgentLoop: vi.fn(),
  insertMessage: vi.fn(),
  getMemories: vi.fn(),
  insertLlmUsage: vi.fn(),
  /** after()로 예약된 작업. 테스트에서 직접 실행한다. */
  afterTasks: [] as Array<() => unknown>,
}));

vi.mock("next/server", () => ({
  after: (task: () => unknown) => {
    mocks.afterTasks.push(task);
  },
}));

vi.mock("@/lib/auth", () => ({ isAuthenticated: mocks.isAuthenticated }));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  runAgentLoop: mocks.runAgentLoop,
}));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  insertMessage: mocks.insertMessage,
  getMemories: mocks.getMemories,
  insertLlmUsage: mocks.insertLlmUsage,
}));

const { POST } = await import("./route");

const PNG_B64 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(24),
]).toString("base64");

/** word/document.xml 하나만 든 최소 docx(ZIP). */
function buildDocx(bodyXml: string): Buffer {
  const xml = Buffer.from(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`,
  );
  const data = deflateRawSync(xml);
  const name = Buffer.from("word/document.xml");

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(xml.length, 22);
  local.writeUInt16LE(name.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(xml.length, 24);
  central.writeUInt16LE(name.length, 28);

  const cdOffset = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + name.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, data, central, name, eocd]);
}

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function chat(attachments?: unknown, extra: Record<string, unknown> = {}) {
  return post({
    room: "general",
    messages: [
      { role: "user", content: "이전 질문" },
      { role: "assistant", content: "이전 답변" },
      { role: "user", content: "이 파일 봐 줘" },
    ],
    ...(attachments !== undefined && { attachments }),
    ...extra,
  });
}

/** runAgentLoop에 넘어간 history */
function sentHistory() {
  expect(mocks.runAgentLoop).toHaveBeenCalledTimes(1);
  return mocks.runAgentLoop.mock.calls[0][1].history;
}

/** insertMessage로 저장된 행들 */
function savedRows() {
  return mocks.insertMessage.mock.calls.map(([row]) => row);
}

beforeEach(() => {
  mocks.isAuthenticated.mockResolvedValue(true);
  mocks.runAgentLoop.mockResolvedValue("확인했어요");
  mocks.insertMessage.mockResolvedValue(undefined);
  mocks.getMemories.mockResolvedValue([]);
  mocks.insertLlmUsage.mockResolvedValue(undefined);
  mocks.afterTasks.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("POST /api/chat - 첨부 없음 (기존 동작)", () => {
  it("attachments가 없으면 기존처럼 텍스트 history만 넘기고 attachments_meta를 저장하지 않는다", async () => {
    const response = await chat();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: "확인했어요", agent: "mandu", room: "general" });

    expect(sentHistory()).toEqual([
      { role: "user", content: "이전 질문" },
      { role: "assistant", content: "이전 답변" },
      { role: "user", content: "이 파일 봐 줘" },
    ]);
    const [userRow, assistantRow] = savedRows();
    expect(userRow).toMatchObject({ role: "user", content: "이 파일 봐 줘" });
    expect(userRow).not.toHaveProperty("attachments_meta");
    expect(assistantRow).not.toHaveProperty("attachments_meta");
  });

  it("빈 배열·null도 첨부 없음으로 처리한다", async () => {
    for (const attachments of [[], null]) {
      mocks.runAgentLoop.mockClear();
      mocks.insertMessage.mockClear();
      expect((await chat(attachments)).status).toBe(200);
      expect(sentHistory().at(-1)).toEqual({ role: "user", content: "이 파일 봐 줘" });
      expect(savedRows()[0]).not.toHaveProperty("attachments_meta");
    }
  });
});

describe("POST /api/chat - 첨부 정상 처리", () => {
  it("이미지·텍스트·docx를 마지막 사용자 메시지에 붙이고 docx는 텍스트로 바꾼다", async () => {
    const docx = buildDocx("<w:p><w:r><w:t>문서 본문</w:t></w:r></w:p>");
    const response = await chat([
      { name: "shot.png", mime: "image/png", data: PNG_B64 },
      { name: "memo.txt", mime: "text/plain", data: Buffer.from("메모 내용").toString("base64") },
      { name: "plan.docx", mime: DOCX_MIME, data: docx.toString("base64") },
    ]);
    expect(response.status).toBe(200);

    const history = sentHistory();
    // 이전 메시지에는 첨부가 붙지 않는다.
    expect(history.slice(0, 2)).toEqual([
      { role: "user", content: "이전 질문" },
      { role: "assistant", content: "이전 답변" },
    ]);
    expect(history[2]).toEqual({
      role: "user",
      content: "이 파일 봐 줘",
      attachments: [
        { kind: "image", name: "shot.png", mime: "image/png", data: PNG_B64 },
        { kind: "text", name: "memo.txt", text: "메모 내용" },
        { kind: "text", name: "plan.docx", text: "문서 본문" },
      ],
    });
  });

  it("사용자 행에는 원본 없이 메타데이터(이름·MIME·종류·크기)만 저장한다", async () => {
    const memo = Buffer.from("메모 내용");
    const docx = buildDocx("<w:p><w:r><w:t>문서 본문</w:t></w:r></w:p>");
    await chat([
      { name: "shot.png", mime: "image/png", data: PNG_B64 },
      { name: "memo.txt", mime: "Text/Plain", data: memo.toString("base64") },
      { name: "plan.docx", mime: DOCX_MIME, data: docx.toString("base64") },
    ]);

    const [userRow, assistantRow] = savedRows();
    expect(userRow.attachments_meta).toEqual([
      { name: "shot.png", mime: "image/png", kind: "image", size: 32 },
      { name: "memo.txt", mime: "text/plain", kind: "text", size: memo.length },
      { name: "plan.docx", mime: DOCX_MIME, kind: "docx", size: docx.length },
    ]);
    const serialized = JSON.stringify(userRow);
    expect(serialized).not.toContain(PNG_B64);
    expect(serialized).not.toContain("문서 본문");
    expect(serialized).not.toContain("메모 내용");
    expect(assistantRow).not.toHaveProperty("attachments_meta");
  });

  it("DB 저장이 실패해도 답변은 정상으로 돌려준다", async () => {
    mocks.insertMessage.mockRejectedValue(new Error("column attachments_meta does not exist"));
    const response = await chat([{ name: "shot.png", mime: "image/png", data: PNG_B64 }]);
    expect(response.status).toBe(200);
    expect((await response.json()).reply).toBe("확인했어요");
  });
});

describe("POST /api/chat - 첨부 검증 실패 (400)", () => {
  async function expect400(attachments: unknown, pattern: RegExp | string) {
    const response = await chat(attachments);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(pattern);
    expect(mocks.runAgentLoop).not.toHaveBeenCalled();
    expect(mocks.insertMessage).not.toHaveBeenCalled();
  }

  it("배열이 아니면 거절한다", async () => {
    await expect400("not-an-array", /형식이 올바르지 않아요/);
  });

  it("개수 초과를 거절한다", async () => {
    const one = { name: "a.png", mime: "image/png", data: PNG_B64 };
    await expect400([one, one, one, one, one], /최대 4개/);
  });

  it("매직바이트가 다른 이미지를 거절한다", async () => {
    await expect400(
      [{ name: "fake.png", mime: "image/png", data: Buffer.from("GIF89a....").toString("base64") }],
      /"fake.png" 파일 내용이 image\/png 이미지가 아니에요/,
    );
  });

  it("PDF는 임시 안내로 거절한다", async () => {
    await expect400(
      [{ name: "a.pdf", mime: "application/pdf", data: Buffer.from("%PDF-1.7").toString("base64") }],
      PDF_NOT_SUPPORTED_MESSAGE,
    );
  });

  it("손상된 docx는 거절한다", async () => {
    const broken = buildDocx("<w:p><w:r><w:t>x</w:t></w:r></w:p>");
    await expect400(
      [{ name: "broken.docx", mime: DOCX_MIME, data: broken.subarray(0, broken.length - 10).toString("base64") }],
      /"broken.docx" 파일을 읽을 수 없어요/,
    );
  });

  it("ZIP 헤더만 있고 docx가 아닌 파일은 거절한다", async () => {
    const fakeZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]);
    await expect400(
      [{ name: "fake.docx", mime: DOCX_MIME, data: fakeZip.toString("base64") }],
      /"fake.docx" 파일을 읽을 수 없어요/,
    );
  });

  it("텍스트가 없는 docx는 거절한다", async () => {
    const empty = buildDocx("<w:p></w:p>");
    await expect400(
      [{ name: "empty.docx", mime: DOCX_MIME, data: empty.toString("base64") }],
      /"empty.docx" 문서에서 읽을 수 있는 텍스트를 찾지 못했어요/,
    );
  });
});

describe("POST /api/chat - 기타 요청 검증 순서", () => {
  it("인증이 없으면 첨부를 보기 전에 401을 돌려준다", async () => {
    mocks.isAuthenticated.mockResolvedValue(false);
    const response = await chat("not-an-array");
    expect(response.status).toBe(401);
  });

  it("messages가 잘못되면 첨부와 상관없이 기존 400 메시지를 돌려준다", async () => {
    const response = await post({ room: "general", messages: [], attachments: [] });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("잘못된 요청입니다.");
  });
});

describe("POST /api/chat - 모델 사용량 기록", () => {
  it("응답 뒤(after)에 이 요청의 모델 호출 사용량을 한 번에 저장한다", async () => {
    mocks.runAgentLoop.mockImplementation(async (_agent: string, params: { onUsage?: (u: unknown) => void }) => {
      params.onUsage?.({ provider: "gemini", model: "m1", inputTokens: 100, outputTokens: 20 });
      params.onUsage?.({ provider: "gemini", model: "m1", inputTokens: 150, outputTokens: 30 });
      return "확인했어요";
    });
    expect((await chat()).status).toBe(200);
    expect(mocks.insertLlmUsage).not.toHaveBeenCalled();

    for (const task of mocks.afterTasks) await task();
    expect(mocks.insertLlmUsage).toHaveBeenCalledWith([
      { agent: "mandu", provider: "gemini", model: "m1", input_tokens: 100, output_tokens: 20, room: "general" },
      { agent: "mandu", provider: "gemini", model: "m1", input_tokens: 150, output_tokens: 30, room: "general" },
    ]);
  });

  it("모델 호출이 실패해도 그때까지의 사용량은 저장하고, 저장 실패는 응답에 영향이 없다", async () => {
    mocks.runAgentLoop.mockImplementation(async (_agent: string, params: { onUsage?: (u: unknown) => void }) => {
      params.onUsage?.({ provider: "claude", model: "c1", inputTokens: 10, outputTokens: 0 });
      throw new Error("boom");
    });
    mocks.insertLlmUsage.mockRejectedValue(new Error("db down"));
    expect((await chat()).status).toBe(502);
    for (const task of mocks.afterTasks) await task();
    expect(mocks.insertLlmUsage).toHaveBeenCalledTimes(1);
    expect(mocks.insertLlmUsage.mock.calls[0][0]).toHaveLength(1);
  });
});

describe("POST /api/chat - 위임 대화를 그 에이전트의 방에 저장", () => {
  /** 만두가 호두에게(필요하면 다른 에이전트에게도) 묻고 종합하는 흐름 */
  function delegateFromMandu(targets: Array<{ agent: string; reply: string | Error }>) {
    mocks.runAgentLoop.mockImplementation(
      async (agent: string, params: { executeTool: (call: unknown) => Promise<{ content: string }> }) => {
        if (agent === "mandu") {
          for (const [index, target] of targets.entries()) {
            await params.executeTool({
              id: String(index),
              name: "ask_agent",
              input: { agent: target.agent, brief: `${target.agent}에게 묻기` },
            });
          }
          return "만두 종합";
        }
        const target = targets.find((item) => item.agent === agent);
        if (target?.reply instanceof Error) throw target.reply;
        return target?.reply ?? "";
      },
    );
  }

  it("만두방의 답변 행 id를 parent_id로 삼아 호두방에 질문·답 두 행을 저장한다", async () => {
    mocks.insertMessage.mockImplementation(async (row: { role: string; room: string }) =>
      row.role === "assistant" && row.room === "general" ? "mandu-reply-id" : null,
    );
    delegateFromMandu([{ agent: "hodu", reply: "이번 달 생활비 60%" }]);

    const response = await chat();
    expect(response.status).toBe(200);

    const rows = savedRows();
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ role: "user", agent: null, room: "general" });
    expect(rows[1]).toMatchObject({ role: "assistant", agent: "mandu", room: "general" });
    expect(rows[1].delegations).toHaveLength(1);
    expect(rows[2]).toEqual({
      role: "user",
      agent: "mandu",
      content: "hodu에게 묻기",
      room: "hodu",
      parent_id: "mandu-reply-id",
    });
    expect(rows[3]).toEqual({
      role: "assistant",
      agent: "hodu",
      content: "이번 달 생활비 60%",
      room: "hodu",
      parent_id: "mandu-reply-id",
    });
  });

  it("실패한 위임은 그 에이전트의 방에 남기지 않는다", async () => {
    delegateFromMandu([
      { agent: "hodu", reply: "호두 답" },
      { agent: "merry", reply: new Error("메리 실패") },
    ]);
    expect((await chat()).status).toBe(200);
    const rooms = savedRows().map((row) => row.room);
    expect(rooms).toEqual(["general", "general", "hodu", "hodu"]);
  });

  it("전문 에이전트가 만두에게 물은 대화는 만두방에 남기지 않는다", async () => {
    mocks.runAgentLoop.mockImplementation(
      async (agent: string, params: { executeTool: (call: unknown) => Promise<{ content: string }> }) => {
        if (agent === "hodu") {
          await params.executeTool({ id: "1", name: "ask_agent", input: { agent: "mandu", brief: "이번 주 일정?" } });
          return "호두 답";
        }
        return "일정 없음";
      },
    );
    const response = await post({
      room: "hodu",
      messages: [{ role: "user", content: "이번 주 지출 계획 세워 줘" }],
    });
    expect(response.status).toBe(200);
    expect(savedRows().map((row) => row.room)).toEqual(["hodu", "hodu"]);
  });

  it("대화 저장이 실패하면 위임 대화도 저장하지 않고, 답변은 그대로 돌려준다", async () => {
    mocks.insertMessage.mockRejectedValueOnce(new Error("db down"));
    delegateFromMandu([{ agent: "hodu", reply: "호두 답" }]);
    const response = await chat();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: "만두 종합" });
    expect(mocks.insertMessage).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/chat - 에이전트별 방", () => {
  it("전문 에이전트 방에서는 태그 없이 그 에이전트가 답한다", async () => {
    const response = await post({ room: "tudy", messages: [{ role: "user", content: "오늘 공부 분량?" }] });
    expect(await response.json()).toMatchObject({ agent: "tudy", room: "tudy" });
    expect(mocks.runAgentLoop.mock.calls[0][0]).toBe("tudy");
  });

  it("모르는 방은 거절한다", async () => {
    const response = await post({ room: "pixie", messages: [{ role: "user", content: "안녕" }] });
    expect(response.status).toBe(400);
  });
});
