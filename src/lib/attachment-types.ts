// 채팅 파일 첨부(Phase 1-A) 공용 타입과 한도.
// 한도는 디코딩한 원본 바이트 기준이다. 클라이언트는 base64로 보내므로 요청 본문에서는 약 4/3배가 된다.
// 합계 3MB → base64 약 4MB라서, 대화 기록을 더해도 Vercel 함수 요청 본문 한도(4.5MB) 안에 들어간다.

export const ATTACHMENT_LIMITS = {
  maxCount: 4,
  maxSingleBytes: 3 * 1024 * 1024,
  maxTotalBytes: 3 * 1024 * 1024,
  maxTextChars: 30_000,
} as const;

export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const TEXT_MIMES = ["text/plain", "text/markdown", "text/csv", "application/json"] as const;
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document" as const;
export const PDF_MIME = "application/pdf" as const;

/** PDF는 아직 지원하지 않는다. 서버 검증과 클라이언트 사전 검증이 같은 문구를 쓴다. */
export const PDF_NOT_SUPPORTED_MESSAGE = "PDF 첨부는 다음 업데이트에서 지원 예정이에요.";

export type ImageMime = (typeof IMAGE_MIMES)[number];
export type TextMime = (typeof TEXT_MIMES)[number];

/** 클라이언트가 보내는 원본 첨부. `data`는 base64 문자열(data: URL 접두사 없음). */
export type RawAttachment = {
  name: string;
  mime: string;
  data: string;
};

export type ImageAttachment = {
  kind: "image";
  name: string;
  mime: ImageMime;
  data: string;
};

export type TextAttachment = {
  kind: "text";
  name: string;
  text: string;
};

export type DocxAttachment = {
  kind: "docx";
  name: string;
  mime: typeof DOCX_MIME;
  data: string;
};

/** parseAttachments 검증을 통과한 첨부. */
export type ValidatedAttachment = ImageAttachment | TextAttachment | DocxAttachment;

/** LLM 호출 직전 형태. docx는 텍스트로 변환되어 TextAttachment가 된다. */
export type ResolvedAttachment = ImageAttachment | TextAttachment;
