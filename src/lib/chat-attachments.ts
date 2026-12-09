import type { ResolvedAttachment, TextAttachment } from "@/lib/attachment-types";
import { base64ByteLength, parseAttachments } from "@/lib/attachments";
import { DocxParseError, docxToTextAttachment } from "@/lib/docx-text";

/**
 * messages.attachments_meta에 저장하는 첨부 요약. 원본(base64)과 추출 텍스트는 저장하지 않는다.
 * size는 디코딩한 원본 파일의 바이트 수다.
 */
export interface AttachmentMeta {
  name: string;
  mime: string;
  kind: "image" | "text" | "docx";
  size: number;
}

export type ResolveAttachmentsResult =
  | { ok: true; attachments: ResolvedAttachment[]; meta: AttachmentMeta[] }
  | { ok: false; error: string };

/**
 * 채팅 요청의 attachments를 검증하고 모델에 보낼 형태로 정리한다.
 * - parseAttachments로 개수·용량·형식을 검증한다.
 * - docx는 본문 텍스트를 추출해 TextAttachment로 바꾼다. 손상된 문서는 오류로 돌려준다.
 * - DB 저장용 메타데이터(이름·MIME·종류·크기)를 함께 만든다.
 */
export function resolveChatAttachments(raw: unknown): ResolveAttachmentsResult {
  const parsed = parseAttachments(raw);
  if (!parsed.ok) return parsed;
  if (parsed.attachments.length === 0) return { ok: true, attachments: [], meta: [] };

  // parseAttachments는 입력 순서를 그대로 유지하고 항목을 거르지 않는다.
  const rawList = raw as Array<{ mime: string; data: string }>;
  const attachments: ResolvedAttachment[] = [];
  const meta: AttachmentMeta[] = [];

  for (const [index, attachment] of parsed.attachments.entries()) {
    const source = rawList[index];
    meta.push({
      name: attachment.name,
      mime: source.mime.trim().toLowerCase(),
      kind: attachment.kind,
      size: base64ByteLength(source.data),
    });

    if (attachment.kind !== "docx") {
      attachments.push(attachment);
      continue;
    }
    let text: TextAttachment;
    try {
      text = docxToTextAttachment(attachment);
    } catch (error) {
      if (!(error instanceof DocxParseError)) throw error;
      return { ok: false, error: `"${attachment.name}" 파일을 읽을 수 없어요. ${error.message}` };
    }
    if (!text.text.trim()) {
      return { ok: false, error: `"${attachment.name}" 문서에서 읽을 수 있는 텍스트를 찾지 못했어요.` };
    }
    attachments.push(text);
  }

  return { ok: true, attachments, meta };
}
