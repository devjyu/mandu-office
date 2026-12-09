import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageAttachment, TextAttachment } from "@/lib/attachment-types";
import type { ChatMessage } from "@/lib/chat";
import { toClaudeMessages } from "./anthropic";
import { runGemini, toGeminiContents } from "./gemini";
import { runOpenAI, toOpenAIMessages } from "./openai";
import type { AgentRunParams, LlmMessage } from "./types";

const PNG: ImageAttachment = { kind: "image", name: "shot.png", mime: "image/png", data: "iVBORw0KGgo=" };
const JPEG: ImageAttachment = { kind: "image", name: "photo.jpg", mime: "image/jpeg", data: "/9j/4AAQ" };
const NOTE: TextAttachment = { kind: "text", name: "memo.txt", text: "첫 줄\n둘째 줄" };
const NOTE_TEXT = "[첨부 파일: memo.txt]\n첫 줄\n둘째 줄";

const plainHistory: ChatMessage[] = [
  { role: "user", content: "안녕" },
  { role: "assistant", content: "반가워요" },
  { role: "user", content: "질문" },
];

function withAttachments(attachments: LlmMessage["attachments"], content = "이거 봐 줘"): LlmMessage[] {
  return [{ role: "user", content, attachments }];
}

describe("toClaudeMessages", () => {
  it("첨부가 없으면 기존처럼 문자열 content만 보낸다", () => {
    expect(toClaudeMessages(plainHistory)).toEqual(plainHistory);
    expect(toClaudeMessages(withAttachments([]))).toEqual([{ role: "user", content: "이거 봐 줘" }]);
  });

  it("텍스트 첨부는 파일 이름 머리말을 붙인 text 블록이 된다", () => {
    expect(toClaudeMessages(withAttachments([NOTE]))).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: NOTE_TEXT },
          { type: "text", text: "이거 봐 줘" },
        ],
      },
    ]);
  });

  it("이미지 첨부는 base64 image 블록이 된다", () => {
    expect(toClaudeMessages(withAttachments([PNG]))).toEqual([
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.data } },
          { type: "text", text: "이거 봐 줘" },
        ],
      },
    ]);
  });

  it("혼합 첨부는 순서를 지키고 본문은 마지막에 둔다", () => {
    const [message] = toClaudeMessages(withAttachments([JPEG, NOTE, PNG]));
    expect(message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: JPEG.data } },
      { type: "text", text: NOTE_TEXT },
      { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.data } },
      { type: "text", text: "이거 봐 줘" },
    ]);
  });

  it("본문이 비어 있으면 빈 text 블록을 만들지 않는다", () => {
    const [message] = toClaudeMessages(withAttachments([PNG], "  "));
    expect(message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.data } },
    ]);
  });

  it("assistant 메시지의 attachments는 무시하고, API에 없는 필드는 보내지 않는다", () => {
    const history: LlmMessage[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b", attachments: [PNG] },
    ];
    expect(toClaudeMessages(history)).toEqual([
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
    ]);
  });
});

describe("toOpenAIMessages", () => {
  it("첨부가 없으면 기존처럼 system + 문자열 content를 보낸다", () => {
    expect(toOpenAIMessages("SYS", plainHistory)).toEqual([{ role: "system", content: "SYS" }, ...plainHistory]);
  });

  it("텍스트 첨부는 text 파트가 된다", () => {
    expect(toOpenAIMessages("SYS", withAttachments([NOTE]))[1]).toEqual({
      role: "user",
      content: [
        { type: "text", text: NOTE_TEXT },
        { type: "text", text: "이거 봐 줘" },
      ],
    });
  });

  it("이미지 첨부는 data URL image_url 파트가 된다", () => {
    expect(toOpenAIMessages("SYS", withAttachments([PNG]))[1]).toEqual({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.data}` } },
        { type: "text", text: "이거 봐 줘" },
      ],
    });
  });

  it("혼합 첨부는 순서를 지키고 본문은 마지막에 둔다", () => {
    expect(toOpenAIMessages("SYS", withAttachments([NOTE, JPEG]))[1].content).toEqual([
      { type: "text", text: NOTE_TEXT },
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${JPEG.data}` } },
      { type: "text", text: "이거 봐 줘" },
    ]);
  });

  it("본문이 비어 있으면 첨부 파트만 보낸다", () => {
    expect(toOpenAIMessages("SYS", withAttachments([NOTE], ""))[1].content).toEqual([
      { type: "text", text: NOTE_TEXT },
    ]);
  });
});

describe("toGeminiContents", () => {
  it("첨부가 없으면 기존처럼 text 파트 하나를 보낸다", () => {
    expect(toGeminiContents(plainHistory)).toEqual([
      { role: "user", parts: [{ text: "안녕" }] },
      { role: "model", parts: [{ text: "반가워요" }] },
      { role: "user", parts: [{ text: "질문" }] },
    ]);
  });

  it("텍스트 첨부는 text 파트가 된다", () => {
    expect(toGeminiContents(withAttachments([NOTE]))).toEqual([
      { role: "user", parts: [{ text: NOTE_TEXT }, { text: "이거 봐 줘" }] },
    ]);
  });

  it("이미지 첨부는 inlineData 파트가 된다", () => {
    expect(toGeminiContents(withAttachments([PNG]))).toEqual([
      {
        role: "user",
        parts: [{ inlineData: { mimeType: "image/png", data: PNG.data } }, { text: "이거 봐 줘" }],
      },
    ]);
  });

  it("혼합 첨부는 순서를 지키고 본문은 마지막에 둔다", () => {
    expect(toGeminiContents(withAttachments([PNG, NOTE, JPEG]))[0].parts).toEqual([
      { inlineData: { mimeType: "image/png", data: PNG.data } },
      { text: NOTE_TEXT },
      { inlineData: { mimeType: "image/jpeg", data: JPEG.data } },
      { text: "이거 봐 줘" },
    ]);
  });

  it("assistant(model) 메시지의 attachments는 무시한다", () => {
    expect(toGeminiContents([{ role: "assistant", content: "b", attachments: [PNG] }])).toEqual([
      { role: "model", parts: [{ text: "b" }] },
    ]);
  });
});

describe("어댑터 실행 시 요청 본문", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("OPENAI_API_KEY", "test-openai");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function params(history: LlmMessage[]): AgentRunParams {
    return {
      model: "test-model",
      system: "SYS",
      history,
      tools: [],
      maxRounds: 1,
      executeTool: async () => ({ content: "" }),
      deadline: Date.now() + 60_000,
    };
  }

  function sentBody(): Record<string, unknown> {
    const init = fetchMock.mock.calls[0][1];
    return JSON.parse(String(init?.body)) as Record<string, unknown>;
  }

  it("runOpenAI는 첨부를 멀티파트 content로 보낸다", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ choices: [{ finish_reason: "stop", message: { content: "봤어요" } }] }),
    );
    await expect(runOpenAI(params(withAttachments([NOTE, PNG])))).resolves.toBe("봤어요");
    // 변환 함수 결과와 비교하는 것과 별개로, 질문 본문이 실제 요청에 마지막 파트로 들어가는지 직접 확인한다.
    expect(sentBody().messages).toEqual([
      { role: "system", content: "SYS" },
      {
        role: "user",
        content: [
          { type: "text", text: NOTE_TEXT },
          { type: "image_url", image_url: { url: `data:image/png;base64,${PNG.data}` } },
          { type: "text", text: "이거 봐 줘" },
        ],
      },
    ]);
  });

  it("runGemini는 첨부를 inlineData/text 파트로 보낸다", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "봤어요" }] } }] }),
    );
    await expect(runGemini(params(withAttachments([JPEG, NOTE])))).resolves.toBe("봤어요");
    expect(sentBody().contents).toEqual([
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: JPEG.data } },
          { text: NOTE_TEXT },
          { text: "이거 봐 줘" },
        ],
      },
    ]);
  });
});
