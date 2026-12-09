import {
  ATTACHMENT_LIMITS,
  DOCX_MIME,
  IMAGE_MIMES,
  PDF_MIME,
  TEXT_MIMES,
  type ImageMime,
  type ValidatedAttachment,
} from "@/lib/attachment-types";

export type ParseAttachmentsResult =
  | { ok: true; attachments: ValidatedAttachment[] }
  | { ok: false; error: string };

export const PDF_NOT_SUPPORTED_MESSAGE = "PDF 첨부는 다음 업데이트에서 지원 예정이에요.";

const MAX_NAME_LENGTH = 255;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
// 탭(\t), 줄바꿈(\n), 캐리지 리턴(\r)을 제외한 C0 제어문자와 DEL.
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function isImageMime(mime: string): mime is ImageMime {
  return (IMAGE_MIMES as readonly string[]).includes(mime);
}

function isTextMime(mime: string): boolean {
  return (TEXT_MIMES as readonly string[]).includes(mime);
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)}MB`;
}

/** 디코딩하지 않고 base64 문자열 길이로 실제 바이트 수를 계산한다. */
export function base64ByteLength(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

function startsWith(bytes: Buffer, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((b, i) => bytes[offset + i] === b);
}

/** 선언된 이미지 MIME과 실제 파일 헤더(매직바이트)가 일치하는지 확인한다. */
export function matchesImageMagic(mime: ImageMime, bytes: Buffer): boolean {
  switch (mime) {
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith(bytes, [0x47, 0x49, 0x46, 0x38]);
    case "image/webp":
      // "RIFF" + 4바이트 크기 + "WEBP"
      return (
        startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
      );
  }
}

export function isZipLocalHeader(bytes: Buffer): boolean {
  return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
}

/**
 * maxChars(UTF-16 코드 유닛) 넘는 텍스트를 서로게이트 쌍을 깨뜨리지 않고 자른 뒤
 * 생략 안내를 덧붙인다.
 */
export function truncateText(text: string, maxChars: number = ATTACHMENT_LIMITS.maxTextChars): string {
  if (text.length <= maxChars) return text;
  let cut = maxChars;
  const last = text.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1; // 상위 서로게이트로 끝나면 쌍째로 뒤로 미룸
  const omitted = text.length - cut;
  return `${text.slice(0, cut)}\n…(이후 ${omitted.toLocaleString("en-US")}자 생략)`;
}

function decodeUtf8Text(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.startsWith("﻿") ? text.slice(1) : text;
  } catch {
    return null;
  }
}

export function parseAttachments(rawList: unknown): ParseAttachmentsResult {
  if (rawList === undefined || rawList === null) return { ok: true, attachments: [] };
  if (!Array.isArray(rawList)) return { ok: false, error: "첨부 형식이 올바르지 않아요." };
  if (rawList.length === 0) return { ok: true, attachments: [] };
  if (rawList.length > ATTACHMENT_LIMITS.maxCount) {
    return {
      ok: false,
      error: `첨부는 최대 ${ATTACHMENT_LIMITS.maxCount}개까지 가능해요. (현재 ${rawList.length}개)`,
    };
  }

  const attachments: ValidatedAttachment[] = [];
  let totalBytes = 0;

  for (const [index, raw] of rawList.entries()) {
    if (typeof raw !== "object" || raw === null) {
      return { ok: false, error: `${index + 1}번째 첨부 형식이 올바르지 않아요.` };
    }
    const { name, mime: rawMime, data } = raw as Record<string, unknown>;

    if (typeof name !== "string" || name.trim() === "" || name.length > MAX_NAME_LENGTH) {
      return { ok: false, error: `${index + 1}번째 첨부의 파일 이름이 올바르지 않아요.` };
    }
    if (typeof rawMime !== "string" || rawMime.trim() === "") {
      return { ok: false, error: `"${name}" 파일의 형식(MIME)이 비어 있어요.` };
    }
    const mime = rawMime.trim().toLowerCase();

    if (mime === PDF_MIME) return { ok: false, error: PDF_NOT_SUPPORTED_MESSAGE };

    if (typeof data !== "string" || data.length === 0) {
      return { ok: false, error: `"${name}" 파일 내용이 비어 있어요.` };
    }
    if (data.length % 4 !== 0 || !BASE64_RE.test(data)) {
      return { ok: false, error: `"${name}" 파일 데이터가 올바른 base64 형식이 아니에요.` };
    }

    const byteLength = base64ByteLength(data);
    if (byteLength === 0) return { ok: false, error: `"${name}" 파일 내용이 비어 있어요.` };
    if (byteLength > ATTACHMENT_LIMITS.maxSingleBytes) {
      return {
        ok: false,
        error: `"${name}" 파일이 너무 커요. 파일 하나당 최대 ${formatBytes(ATTACHMENT_LIMITS.maxSingleBytes)}까지 첨부할 수 있어요.`,
      };
    }
    totalBytes += byteLength;
    if (totalBytes > ATTACHMENT_LIMITS.maxTotalBytes) {
      return {
        ok: false,
        error: `첨부 파일 합계가 너무 커요. 전체 최대 ${formatBytes(ATTACHMENT_LIMITS.maxTotalBytes)}까지 첨부할 수 있어요.`,
      };
    }

    const bytes = Buffer.from(data, "base64");

    if (isImageMime(mime)) {
      if (!matchesImageMagic(mime, bytes)) {
        return { ok: false, error: `"${name}" 파일 내용이 ${mime} 이미지가 아니에요.` };
      }
      attachments.push({ kind: "image", name, mime, data });
      continue;
    }

    if (isTextMime(mime)) {
      const text = decodeUtf8Text(bytes);
      if (text === null || CONTROL_CHAR_RE.test(text)) {
        return { ok: false, error: `"${name}" 파일은 텍스트 파일이 아닌 것 같아요. (UTF-8 텍스트만 지원)` };
      }
      attachments.push({ kind: "text", name, text: truncateText(text) });
      continue;
    }

    if (mime === DOCX_MIME) {
      if (!isZipLocalHeader(bytes)) {
        return { ok: false, error: `"${name}" 파일이 올바른 Word(.docx) 문서가 아니에요.` };
      }
      attachments.push({ kind: "docx", name, mime: DOCX_MIME, data });
      continue;
    }

    return { ok: false, error: `"${name}" 파일 형식(${mime})은 아직 지원하지 않아요.` };
  }

  return { ok: true, attachments };
}
