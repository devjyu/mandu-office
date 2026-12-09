// 채팅 입력창 첨부(브라우저) 유틸. 서버 검증(src/lib/attachments.ts)과 같은 한도로 미리 걸러
// 쓸모없는 업로드를 줄인다. 최종 검증(매직바이트 등)은 서버가 한다.
// 이 파일은 클라이언트 번들에 들어가므로 Node 전용 모듈(Buffer, zlib)을 쓰지 않는다.

import {
  ATTACHMENT_LIMITS,
  DOCX_MIME,
  PDF_NOT_SUPPORTED_MESSAGE,
  type RawAttachment,
} from "@/lib/attachment-types";
import type { AttachmentMeta } from "@/lib/chat-attachments";

/** 파일 선택 창의 accept 값 */
export const ATTACHMENT_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv,.json,.docx";

/** 텍스트 없이 첨부만 보낼 때 대신 보내는 본문 */
export const DEFAULT_ATTACHMENT_PROMPT = "첨부 파일을 확인해 줘.";

export type AttachmentKind = AttachmentMeta["kind"];

/**
 * 확장자 → 서버가 받는 MIME.
 * 브라우저가 주는 file.type은 OS마다 다르다(.md는 빈 값, Windows의 .csv는 application/vnd.ms-excel 등).
 * 그래서 확장자를 우선으로 MIME을 정한다.
 */
const EXTENSION_MIMES: Record<string, { mime: string; kind: AttachmentKind }> = {
  png: { mime: "image/png", kind: "image" },
  jpg: { mime: "image/jpeg", kind: "image" },
  jpeg: { mime: "image/jpeg", kind: "image" },
  webp: { mime: "image/webp", kind: "image" },
  gif: { mime: "image/gif", kind: "image" },
  txt: { mime: "text/plain", kind: "text" },
  md: { mime: "text/markdown", kind: "text" },
  markdown: { mime: "text/markdown", kind: "text" },
  csv: { mime: "text/csv", kind: "text" },
  json: { mime: "application/json", kind: "text" },
  docx: { mime: DOCX_MIME, kind: "docx" },
};

/** 확장자가 없을 때(예: 이름 없는 붙여넣기 이미지) file.type으로 판단한다. */
const TYPE_MIMES: Record<string, { mime: string; kind: AttachmentKind }> = Object.fromEntries(
  Object.values(EXTENSION_MIMES).map((entry) => [entry.mime, entry]),
);

/** File에서 검증에 필요한 부분만. 테스트에서 File 없이도 쓸 수 있게 한다. */
export interface FileLike {
  name: string;
  size: number;
  type: string;
}

/** 입력창 위에 대기 중인 첨부 */
export interface PendingAttachment {
  id: number;
  name: string;
  mime: string;
  kind: AttachmentKind;
  size: number;
  /** base64 (data: 접두사 없음) */
  data: string;
}

/** 말풍선에 표시하는 첨부 뱃지 */
export interface AttachmentBadge {
  name: string;
  kind: AttachmentKind;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** 지원하는 형식이면 서버에 보낼 MIME과 종류를, 아니면 null을 돌려준다. */
export function detectAttachmentType(file: FileLike): { mime: string; kind: AttachmentKind } | null {
  const byExtension = EXTENSION_MIMES[extensionOf(file.name)];
  if (byExtension) return byExtension;
  if (extensionOf(file.name)) return null; // 모르는 확장자는 file.type이 맞아 보여도 받지 않는다.
  return TYPE_MIMES[file.type.toLowerCase()] ?? null;
}

function isPdf(file: FileLike): boolean {
  return extensionOf(file.name) === "pdf" || file.type.toLowerCase() === "application/pdf";
}

/** 바이트 수를 사람이 읽기 좋은 크기로 바꾼다. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

const LIMIT_MB = (bytes: number) => `${Math.round(bytes / (1024 * 1024))}MB`;

export interface SelectionResult<F extends FileLike> {
  /** 한도 안에 들어와 읽어도 되는 파일 (입력 순서 유지) */
  accepted: Array<{ file: F; mime: string; kind: AttachmentKind }>;
  /** 받지 않은 파일마다 하나씩, 사용자에게 보여 줄 안내 */
  errors: string[];
}

/**
 * 새로 고른 파일을 이미 대기 중인 첨부와 합쳐 한도를 검사한다.
 * 한도 안에 들어오는 파일은 받고, 넘치는 파일만 안내와 함께 뺀다.
 */
export function checkSelection<F extends FileLike>(
  existing: ReadonlyArray<Pick<PendingAttachment, "size">>,
  files: ReadonlyArray<F>,
): SelectionResult<F> {
  const accepted: SelectionResult<F>["accepted"] = [];
  const errors: string[] = [];
  let count = existing.length;
  let total = existing.reduce((sum, item) => sum + item.size, 0);

  for (const file of files) {
    if (isPdf(file)) {
      errors.push(PDF_NOT_SUPPORTED_MESSAGE);
      continue;
    }
    const type = detectAttachmentType(file);
    if (!type) {
      errors.push(`"${file.name}"은(는) 첨부할 수 없는 형식이에요. (이미지, txt·md·csv·json, docx)`);
      continue;
    }
    if (file.size === 0) {
      errors.push(`"${file.name}" 파일이 비어 있어요.`);
      continue;
    }
    if (count >= ATTACHMENT_LIMITS.maxCount) {
      errors.push(`첨부는 최대 ${ATTACHMENT_LIMITS.maxCount}개까지 가능해요. "${file.name}"은(는) 빼 둘게요.`);
      continue;
    }
    if (file.size > ATTACHMENT_LIMITS.maxSingleBytes) {
      errors.push(
        `"${file.name}"(${formatFileSize(file.size)})이 너무 커요. 파일 하나당 최대 ${LIMIT_MB(ATTACHMENT_LIMITS.maxSingleBytes)}까지예요.`,
      );
      continue;
    }
    if (total + file.size > ATTACHMENT_LIMITS.maxTotalBytes) {
      errors.push(
        `첨부 합계가 ${LIMIT_MB(ATTACHMENT_LIMITS.maxTotalBytes)}를 넘어서 "${file.name}"은(는) 뺄게요.`,
      );
      continue;
    }
    count += 1;
    total += file.size;
    accepted.push({ file, ...type });
  }

  // 같은 안내가 여러 번 나오지 않게 한다(예: PDF 여러 개).
  return { accepted, errors: [...new Set(errors)] };
}

/** "data:image/png;base64,AAAA" → "AAAA". 접두사가 없으면 그대로 돌려준다. */
export function stripDataUrlPrefix(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return dataUrl.startsWith("data:") && comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

/** FileReader로 파일을 base64(접두사 없음)로 읽는다. */
export function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(stripDataUrlPrefix(reader.result));
      else reject(new Error("파일을 읽지 못했어요."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("파일을 읽지 못했어요."));
    reader.readAsDataURL(file);
  });
}

/**
 * 클립보드에서 첨부로 받을 이미지 파일을 고른다.
 * 텍스트가 함께 있으면(예: 워드·웹에서 복사해 이미지 미리보기가 딸려 온 경우) 텍스트 붙여넣기로 보고 첨부하지 않는다.
 */
export function pickPastedImages<F extends FileLike>(files: ReadonlyArray<F>, hasText: boolean): F[] {
  if (hasText) return [];
  return files.filter((file) => file.type.toLowerCase().startsWith("image/"));
}

/** 전송할 본문. 텍스트 없이 첨부만 있으면 기본 문구를 쓴다. */
export function resolveSendContent(input: string, attachmentCount: number): string {
  const content = input.trim();
  if (content) return content;
  return attachmentCount > 0 ? DEFAULT_ATTACHMENT_PROMPT : "";
}

/** /api/chat 요청의 attachments 값 */
export function toRawAttachments(pending: ReadonlyArray<PendingAttachment>): RawAttachment[] {
  return pending.map(({ name, mime, data }) => ({ name, mime, data }));
}

const KINDS: ReadonlySet<string> = new Set(["image", "text", "docx"]);

/** DB의 attachments_meta를 뱃지 목록으로 바꾼다. 형식이 틀린 항목은 버리고, 남는 게 없으면 undefined. */
export function parseAttachmentBadges(value: unknown): AttachmentBadge[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const badges: AttachmentBadge[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { name, kind } = item as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim()) continue;
    badges.push({ name, kind: typeof kind === "string" && KINDS.has(kind) ? (kind as AttachmentKind) : "text" });
  }
  return badges.length > 0 ? badges : undefined;
}
