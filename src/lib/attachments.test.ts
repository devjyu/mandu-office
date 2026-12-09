import { describe, expect, it } from "vitest";
import { ATTACHMENT_LIMITS, DOCX_MIME } from "@/lib/attachment-types";
import { PDF_NOT_SUPPORTED_MESSAGE, parseAttachments, truncateText } from "@/lib/attachments";

const MAGIC = {
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpeg: [0xff, 0xd8, 0xff, 0xe0],
  gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  webp: [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
  zip: [0x50, 0x4b, 0x03, 0x04],
};

function b64(bytes: number[] | Buffer | string, padTo = 0): string {
  const head = typeof bytes === "string" ? Buffer.from(bytes, "utf8") : Buffer.from(bytes);
  const buf = head.length >= padTo ? head : Buffer.concat([head, Buffer.alloc(padTo - head.length)]);
  return buf.toString("base64");
}

function image(mime: string, magic: number[], name = "img") {
  return { name, mime, data: b64(magic, 32) };
}

/** 지정한 바이트 수의 PNG 시그니처 데이터 (base64 길이 계산 검증용). */
function pngOfSize(bytes: number, name = "big.png") {
  const buf = Buffer.alloc(bytes);
  Buffer.from(MAGIC.png).copy(buf);
  return { name, mime: "image/png", data: buf.toString("base64") };
}

function expectError(rawList: unknown, pattern: RegExp | string) {
  const result = parseAttachments(rawList);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toMatch(pattern);
}

describe("parseAttachments - 입력 형태", () => {
  it("undefined·null·빈 배열은 첨부 없음으로 통과한다", () => {
    expect(parseAttachments(undefined)).toEqual({ ok: true, attachments: [] });
    expect(parseAttachments(null)).toEqual({ ok: true, attachments: [] });
    expect(parseAttachments([])).toEqual({ ok: true, attachments: [] });
  });

  it("배열이 아니면 거절한다", () => {
    expectError("nope", /형식이 올바르지 않아요/);
    expectError({ name: "a" }, /형식이 올바르지 않아요/);
  });

  it("항목이 객체가 아니거나 name/mime/data가 잘못되면 거절한다", () => {
    expectError([42], /1번째 첨부 형식/);
    expectError([{ name: "", mime: "text/plain", data: b64("x") }], /파일 이름/);
    expectError([{ name: "a".repeat(256), mime: "text/plain", data: b64("x") }], /파일 이름/);
    expectError([{ name: "a.txt", mime: "", data: b64("x") }], /MIME/);
    expectError([{ name: "a.txt", mime: "text/plain", data: "" }], /비어 있어요/);
    expectError([{ name: "a.txt", mime: "text/plain", data: 123 }], /비어 있어요/);
  });

  it("base64가 아닌 data는 거절한다", () => {
    expectError([{ name: "a.txt", mime: "text/plain", data: "data:text/plain;base64,aGk=" }], /base64/);
    expectError([{ name: "a.txt", mime: "text/plain", data: "aGk" }], /base64/);
    expectError([{ name: "a.txt", mime: "text/plain", data: "a$Gk" }], /base64/);
  });
});

describe("parseAttachments - 이미지", () => {
  it.each([
    ["image/png", MAGIC.png],
    ["image/jpeg", MAGIC.jpeg],
    ["image/webp", MAGIC.webp],
    ["image/gif", MAGIC.gif],
  ] as const)("%s 매직바이트가 맞으면 통과한다", (mime, magic) => {
    const raw = image(mime, [...magic], "pic");
    expect(parseAttachments([raw])).toEqual({
      ok: true,
      attachments: [{ kind: "image", name: "pic", mime, data: raw.data }],
    });
  });

  it("MIME 대소문자·공백은 정규화한다", () => {
    const result = parseAttachments([image(" Image/PNG ", MAGIC.png)]);
    expect(result.ok && result.attachments[0]).toMatchObject({ kind: "image", mime: "image/png" });
  });

  it.each([
    ["PNG라고 선언했지만 JPEG", "image/png", MAGIC.jpeg],
    ["JPEG라고 선언했지만 PNG", "image/jpeg", MAGIC.png],
    ["GIF라고 선언했지만 PNG", "image/gif", MAGIC.png],
    ["WebP라고 선언했지만 RIFF 뒤가 WAVE", "image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]],
    ["PNG라고 선언했지만 ZIP", "image/png", MAGIC.zip],
  ])("매직바이트 위조(%s)는 거절한다", (_, mime, magic) => {
    expectError([image(mime, [...magic], "fake")], /"fake" 파일 내용이 .* 이미지가 아니에요/);
  });

  it("매직바이트보다 짧은 파일은 거절한다", () => {
    expectError([{ name: "tiny", mime: "image/png", data: b64([0x89, 0x50]) }], /이미지가 아니에요/);
  });
});

describe("parseAttachments - 텍스트", () => {
  it.each(["text/plain", "text/markdown", "text/csv", "application/json"])("%s UTF-8 텍스트를 디코딩한다", (mime) => {
    const result = parseAttachments([{ name: "f", mime, data: b64("안녕\tworld\r\n둘째 줄 😀") }]);
    expect(result).toEqual({ ok: true, attachments: [{ kind: "text", name: "f", text: "안녕\tworld\r\n둘째 줄 😀" }] });
  });

  it("UTF-8 BOM은 제거한다", () => {
    const data = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("hi")]).toString("base64");
    const result = parseAttachments([{ name: "bom.txt", mime: "text/plain", data }]);
    expect(result.ok && result.attachments[0]).toEqual({ kind: "text", name: "bom.txt", text: "hi" });
  });

  it("NUL 바이트·제어문자가 섞인 바이너리는 거절한다", () => {
    expectError([{ name: "bin.txt", mime: "text/plain", data: b64([0x68, 0x00, 0x69]) }], /텍스트 파일이 아닌/);
    expectError([{ name: "esc.txt", mime: "text/plain", data: b64("a\u001bb") }], /텍스트 파일이 아닌/);
  });

  it("잘못된 UTF-8 시퀀스는 거절한다", () => {
    expectError([{ name: "latin1.txt", mime: "text/plain", data: b64([0x63, 0x61, 0x66, 0xe9]) }], /UTF-8/);
  });

  it("maxTextChars를 넘으면 자르고 생략 안내를 붙인다", () => {
    const text = "x".repeat(ATTACHMENT_LIMITS.maxTextChars + 5);
    const result = parseAttachments([{ name: "long.txt", mime: "text/plain", data: b64(text) }]);
    expect(result.ok && result.attachments[0]).toEqual({
      kind: "text",
      name: "long.txt",
      text: `${"x".repeat(ATTACHMENT_LIMITS.maxTextChars)}\n…(이후 5자 생략)`,
    });
  });
});

describe("truncateText", () => {
  it("상위 서로게이트에서 끊기면 쌍 전체를 생략 쪽으로 넘긴다", () => {
    expect(truncateText("ab😀c", 3)).toBe("ab\n…(이후 3자 생략)");
    expect(truncateText("ab😀c", 4)).toBe("ab😀\n…(이후 1자 생략)");
    expect(truncateText("abc", 3)).toBe("abc");
  });
});

describe("parseAttachments - DOCX", () => {
  it("ZIP 로컬 헤더로 시작하면 DocxAttachment로 반환한다", () => {
    const data = b64(MAGIC.zip, 64);
    expect(parseAttachments([{ name: "a.docx", mime: DOCX_MIME, data }])).toEqual({
      ok: true,
      attachments: [{ kind: "docx", name: "a.docx", mime: DOCX_MIME, data }],
    });
  });

  it("ZIP 시그니처가 없으면 거절한다", () => {
    expectError([{ name: "a.docx", mime: DOCX_MIME, data: b64("plain text pretending") }], /Word\(\.docx\) 문서가 아니에요/);
  });
});

describe("parseAttachments - PDF 및 미지원 형식", () => {
  it("PDF는 임시 안내 메시지로 거절한다", () => {
    expectError([{ name: "a.pdf", mime: "application/pdf", data: b64("%PDF-1.7") }], PDF_NOT_SUPPORTED_MESSAGE);
  });

  it("PDF는 다른 첨부와 섞여 있어도 거절한다", () => {
    const result = parseAttachments([
      image("image/png", MAGIC.png),
      { name: "a.pdf", mime: "application/pdf", data: b64("%PDF-1.7") },
    ]);
    expect(result).toEqual({ ok: false, error: PDF_NOT_SUPPORTED_MESSAGE });
  });

  it("지원하지 않는 MIME은 거절한다", () => {
    expectError([{ name: "a.zip", mime: "application/zip", data: b64(MAGIC.zip, 8) }], /application\/zip\)은 아직 지원하지 않아요/);
  });
});

describe("parseAttachments - 개수·용량 한도", () => {
  it(`최대 ${ATTACHMENT_LIMITS.maxCount}개까지 허용한다`, () => {
    const list = Array.from({ length: ATTACHMENT_LIMITS.maxCount }, (_, i) => image("image/png", MAGIC.png, `p${i}`));
    const result = parseAttachments(list);
    expect(result.ok && result.attachments).toHaveLength(ATTACHMENT_LIMITS.maxCount);
  });

  it("개수를 초과하면 거절한다", () => {
    const list = Array.from({ length: ATTACHMENT_LIMITS.maxCount + 1 }, (_, i) => image("image/png", MAGIC.png, `p${i}`));
    expectError(list, /최대 4개.*현재 5개/);
  });

  it("단일 파일이 정확히 maxSingleBytes면 통과하고 1바이트 넘으면 거절한다", () => {
    expect(parseAttachments([pngOfSize(ATTACHMENT_LIMITS.maxSingleBytes)]).ok).toBe(true);
    expectError([pngOfSize(ATTACHMENT_LIMITS.maxSingleBytes + 1)], /"big.png" 파일이 너무 커요.*3MB/);
  });

  it("합계가 maxTotalBytes를 넘으면 거절한다", () => {
    const half = ATTACHMENT_LIMITS.maxTotalBytes / 2;
    expect(parseAttachments([pngOfSize(half, "a.png"), pngOfSize(half, "b.png")]).ok).toBe(true);
    expectError([pngOfSize(half, "a.png"), pngOfSize(half + 1, "b.png")], /합계가 너무 커요.*3MB/);
  });

  it("한도가 Vercel 요청 본문 한도(4.5MB) 안에 들어간다", () => {
    expect(ATTACHMENT_LIMITS.maxSingleBytes).toBe(3 * 1024 * 1024);
    expect(ATTACHMENT_LIMITS.maxTotalBytes).toBe(3 * 1024 * 1024);
    // base64는 3바이트를 4글자로 늘린다. 대화 기록 등 나머지 본문용으로 0.5MB 여유를 남긴다.
    const base64Total = Math.ceil(ATTACHMENT_LIMITS.maxTotalBytes / 3) * 4;
    expect(base64Total).toBeLessThanOrEqual(4.5 * 1024 * 1024 - 0.5 * 1024 * 1024);
  });

  it("단일 한도를 꽉 채운 파일이 있으면 다른 파일은 1바이트도 더 받지 않는다", () => {
    const tiny = { name: "tiny.txt", mime: "text/plain", data: Buffer.from("a").toString("base64") };
    expectError([pngOfSize(ATTACHMENT_LIMITS.maxSingleBytes, "full.png"), tiny], /합계가 너무 커요/);
  });

  it("용량 검사는 base64 패딩을 고려해 실제 바이트로 계산한다", () => {
    // 3,145,727바이트 → '=' 패딩 1개, 3,145,726바이트 → '==' 패딩 2개
    expect(parseAttachments([pngOfSize(ATTACHMENT_LIMITS.maxSingleBytes - 1)]).ok).toBe(true);
    expect(parseAttachments([pngOfSize(ATTACHMENT_LIMITS.maxSingleBytes - 2)]).ok).toBe(true);
  });
});
