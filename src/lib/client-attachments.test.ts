import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTACHMENT_LIMITS, DOCX_MIME, PDF_NOT_SUPPORTED_MESSAGE } from "@/lib/attachment-types";
import {
  ATTACHMENT_ACCEPT,
  DEFAULT_ATTACHMENT_PROMPT,
  checkSelection,
  detectAttachmentType,
  formatFileSize,
  parseAttachmentBadges,
  pickPastedImages,
  readFileAsBase64,
  resolveSendContent,
  stripDataUrlPrefix,
  toRawAttachments,
  type PendingAttachment,
} from "@/lib/client-attachments";

const MB = 1024 * 1024;

function file(name: string, size = 100, type = "") {
  return { name, size, type };
}

function pending(size: number, id = 0): PendingAttachment {
  return { id, name: `p${id}.png`, mime: "image/png", kind: "image", size, data: "AAAA" };
}

describe("detectAttachmentType", () => {
  it.each([
    ["a.png", "image/png", "image"],
    ["a.JPG", "image/jpeg", "image"],
    ["a.jpeg", "image/jpeg", "image"],
    ["a.webp", "image/webp", "image"],
    ["a.gif", "image/gif", "image"],
    ["a.txt", "text/plain", "text"],
    ["a.md", "text/markdown", "text"],
    ["a.csv", "text/csv", "text"],
    ["a.json", "application/json", "text"],
    ["보고서.docx", DOCX_MIME, "docx"],
  ])("%s → %s (%s)", (name, mime, kind) => {
    expect(detectAttachmentType(file(name))).toEqual({ mime, kind });
  });

  it("브라우저 file.type보다 확장자를 우선한다 (Windows의 .csv, 빈 .md 타입)", () => {
    expect(detectAttachmentType(file("a.csv", 1, "application/vnd.ms-excel"))?.mime).toBe("text/csv");
    expect(detectAttachmentType(file("a.md", 1, ""))?.mime).toBe("text/markdown");
  });

  it("확장자가 없으면 file.type으로 판단한다 (붙여넣은 이미지)", () => {
    expect(detectAttachmentType(file("", 1, "image/png"))).toEqual({ mime: "image/png", kind: "image" });
    expect(detectAttachmentType(file("clipboard", 1, "image/heic"))).toBeNull();
  });

  it("지원하지 않는 확장자는 type이 그럴듯해도 거절한다", () => {
    expect(detectAttachmentType(file("a.exe", 1, "image/png"))).toBeNull();
    expect(detectAttachmentType(file("a.heic", 1, "image/heic"))).toBeNull();
    expect(detectAttachmentType(file("a.doc", 1, "application/msword"))).toBeNull();
  });

  it("accept 목록과 지원 형식이 맞는다", () => {
    for (const ext of [".txt", ".md", ".csv", ".json", ".docx"]) expect(ATTACHMENT_ACCEPT).toContain(ext);
    for (const mime of ["image/png", "image/jpeg", "image/webp", "image/gif"]) expect(ATTACHMENT_ACCEPT).toContain(mime);
  });
});

describe("checkSelection", () => {
  it("한도 안의 파일은 순서대로 받는다", () => {
    const files = [file("a.png"), file("b.txt"), file("c.docx")];
    const result = checkSelection([], files);
    expect(result.errors).toEqual([]);
    expect(result.accepted.map((a) => [a.file.name, a.kind])).toEqual([
      ["a.png", "image"],
      ["b.txt", "text"],
      ["c.docx", "docx"],
    ]);
  });

  it("PDF는 서버와 같은 임시 안내로 거절하고, 여러 개여도 안내는 한 번만 보인다", () => {
    const result = checkSelection([], [file("a.pdf"), file("b", 1, "application/pdf"), file("ok.png")]);
    expect(result.errors).toEqual([PDF_NOT_SUPPORTED_MESSAGE]);
    expect(result.accepted.map((a) => a.file.name)).toEqual(["ok.png"]);
  });

  it("지원하지 않는 형식과 빈 파일을 거절한다", () => {
    const result = checkSelection([], [file("a.zip"), file("empty.txt", 0)]);
    expect(result.accepted).toEqual([]);
    expect(result.errors).toEqual([
      expect.stringContaining('"a.zip"은(는) 첨부할 수 없는 형식'),
      '"empty.txt" 파일이 비어 있어요.',
    ]);
  });

  it(`이미 대기 중인 첨부를 포함해 ${ATTACHMENT_LIMITS.maxCount}개를 넘는 파일은 뺀다`, () => {
    const existing = [pending(10, 1), pending(10, 2), pending(10, 3)];
    const result = checkSelection(existing, [file("d.png"), file("e.png"), file("f.png")]);
    expect(result.accepted.map((a) => a.file.name)).toEqual(["d.png"]);
    expect(result.errors).toEqual([
      expect.stringMatching(/최대 4개.*"e.png"/),
      expect.stringMatching(/최대 4개.*"f.png"/),
    ]);
  });

  it("단일 파일이 3MB를 넘으면 거절하고, 정확히 3MB는 받는다", () => {
    expect(checkSelection([], [file("max.png", ATTACHMENT_LIMITS.maxSingleBytes)]).accepted).toHaveLength(1);
    const result = checkSelection([], [file("big.png", ATTACHMENT_LIMITS.maxSingleBytes + 1)]);
    expect(result.accepted).toEqual([]);
    expect(result.errors[0]).toMatch(/"big.png"\(3\.0MB\)이 너무 커요.*최대 3MB/);
  });

  it("합계가 3MB를 넘게 만드는 파일만 빼고 뒤의 작은 파일은 받는다", () => {
    const existing = [pending(2 * MB)];
    const result = checkSelection(existing, [file("one.png", 1.5 * MB), file("small.txt", 0.5 * MB)]);
    expect(result.accepted.map((a) => a.file.name)).toEqual(["small.txt"]);
    expect(result.errors).toEqual([expect.stringMatching(/합계가 3MB를 넘어서 "one.png"/)]);
  });
});

describe("pickPastedImages", () => {
  const image = file("image.png", 10, "image/png");
  const text = file("notes.txt", 10, "text/plain");

  it("클립보드의 이미지 파일만 고른다", () => {
    expect(pickPastedImages([image, text], false)).toEqual([image]);
  });

  it("텍스트가 함께 있으면 일반 텍스트 붙여넣기로 보고 첨부하지 않는다", () => {
    expect(pickPastedImages([image], true)).toEqual([]);
  });
});

describe("resolveSendContent", () => {
  it("입력한 텍스트는 앞뒤 공백만 정리해 그대로 쓴다", () => {
    expect(resolveSendContent("  안녕  ", 0)).toBe("안녕");
    expect(resolveSendContent("이거 봐", 2)).toBe("이거 봐");
  });

  it("텍스트 없이 첨부만 있으면 기본 문구를 쓴다", () => {
    expect(resolveSendContent("   ", 1)).toBe(DEFAULT_ATTACHMENT_PROMPT);
    expect(DEFAULT_ATTACHMENT_PROMPT).toBe("첨부 파일을 확인해 줘.");
  });

  it("텍스트도 첨부도 없으면 빈 문자열(전송 안 함)", () => {
    expect(resolveSendContent("", 0)).toBe("");
  });
});

describe("stripDataUrlPrefix / readFileAsBase64", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("data URL 접두사를 뗀다", () => {
    expect(stripDataUrlPrefix("data:image/png;base64,iVBORw0KGgo=")).toBe("iVBORw0KGgo=");
    expect(stripDataUrlPrefix("data:;base64,QQ==")).toBe("QQ==");
    expect(stripDataUrlPrefix("QUJD")).toBe("QUJD");
  });

  function stubFileReader(behavior: (reader: { result: unknown; error: unknown; onload?: () => void; onerror?: () => void }) => void) {
    vi.stubGlobal(
      "FileReader",
      class {
        result: unknown = null;
        error: unknown = null;
        onload?: () => void;
        onerror?: () => void;
        readAsDataURL() {
          queueMicrotask(() => behavior(this));
        }
      },
    );
  }

  it("FileReader 결과에서 base64만 돌려준다", async () => {
    stubFileReader((reader) => {
      reader.result = "data:text/plain;base64,7JWI64WV";
      reader.onload?.();
    });
    await expect(readFileAsBase64(new Blob(["안녕"]))).resolves.toBe("7JWI64WV");
  });

  it("읽기에 실패하면 reject한다", async () => {
    stubFileReader((reader) => {
      reader.error = new Error("NotReadableError");
      reader.onerror?.();
    });
    await expect(readFileAsBase64(new Blob(["x"]))).rejects.toThrow("NotReadableError");
  });
});

describe("toRawAttachments", () => {
  it("서버 요청 형식(name·mime·data)만 남긴다", () => {
    expect(toRawAttachments([pending(10, 7)])).toEqual([{ name: "p7.png", mime: "image/png", data: "AAAA" }]);
  });
});

describe("parseAttachmentBadges", () => {
  it("DB의 attachments_meta를 뱃지로 바꾼다", () => {
    expect(
      parseAttachmentBadges([
        { name: "shot.png", mime: "image/png", kind: "image", size: 10 },
        { name: "plan.docx", mime: DOCX_MIME, kind: "docx", size: 20 },
      ]),
    ).toEqual([
      { name: "shot.png", kind: "image" },
      { name: "plan.docx", kind: "docx" },
    ]);
  });

  it("null·배열 아님·빈 배열은 undefined", () => {
    expect(parseAttachmentBadges(null)).toBeUndefined();
    expect(parseAttachmentBadges(undefined)).toBeUndefined();
    expect(parseAttachmentBadges({ name: "a" })).toBeUndefined();
    expect(parseAttachmentBadges([])).toBeUndefined();
  });

  it("이름 없는 항목은 버리고, 모르는 kind는 text로 본다", () => {
    expect(parseAttachmentBadges([null, { kind: "image" }, { name: " " }, { name: "x.bin", kind: "video" }])).toEqual([
      { name: "x.bin", kind: "text" },
    ]);
  });
});

describe("formatFileSize", () => {
  it.each([
    [512, "512B"],
    [1536, "2KB"],
    [3 * MB, "3.0MB"],
    [1.25 * MB, "1.3MB"],
  ])("%d → %s", (bytes, label) => {
    expect(formatFileSize(bytes)).toBe(label);
  });
});
