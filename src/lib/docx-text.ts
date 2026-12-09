import { inflateRawSync } from "node:zlib";
import type { DocxAttachment, TextAttachment } from "@/lib/attachment-types";
import { truncateText } from "@/lib/attachments";

// 압축 해제된 word/document.xml 허용 상한 (압축 폭탄 방어).
export const MAX_DOCX_XML_BYTES = 8 * 1024 * 1024;

const DOCUMENT_XML_PATH = "word/document.xml";
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const MAX_ZIP_COMMENT = 0xffff;

export class DocxParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocxParseError";
  }
}

function fail(message: string): never {
  throw new DocxParseError(message);
}

function findEocd(zip: Buffer): number {
  const minStart = Math.max(0, zip.length - EOCD_MIN_SIZE - MAX_ZIP_COMMENT);
  for (let i = zip.length - EOCD_MIN_SIZE; i >= minStart; i--) {
    if (zip.readUInt32LE(i) === EOCD_SIGNATURE) return i;
  }
  return fail("Word 문서의 ZIP 구조를 찾을 수 없어요.");
}

function readDocumentXml(zip: Buffer): Buffer {
  if (zip.length < EOCD_MIN_SIZE) fail("Word 문서가 너무 작아요.");

  const eocd = findEocd(zip);
  const entryCount = zip.readUInt16LE(eocd + 10);
  const cdSize = zip.readUInt32LE(eocd + 12);
  const cdOffset = zip.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > eocd) fail("Word 문서의 ZIP 디렉터리가 손상됐어요.");

  let p = cdOffset;
  for (let n = 0; n < entryCount; n++) {
    if (p + 46 > eocd || zip.readUInt32LE(p) !== CENTRAL_SIGNATURE) {
      fail("Word 문서의 ZIP 디렉터리가 손상됐어요.");
    }
    const flags = zip.readUInt16LE(p + 8);
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const uncompSize = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const localOffset = zip.readUInt32LE(p + 42);
    if (p + 46 + nameLen > eocd) fail("Word 문서의 ZIP 디렉터리가 손상됐어요.");
    const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (name !== DOCUMENT_XML_PATH) continue;

    if (flags & 0x1) fail("암호화된 Word 문서는 읽을 수 없어요.");
    if (uncompSize > MAX_DOCX_XML_BYTES) fail("Word 문서 본문이 너무 커요.");

    if (localOffset + 30 > zip.length || zip.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      fail("Word 문서의 ZIP 항목이 손상됐어요.");
    }
    const localNameLen = zip.readUInt16LE(localOffset + 26);
    const localExtraLen = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zip.length) fail("Word 문서의 ZIP 항목이 손상됐어요.");
    const compressed = zip.subarray(dataStart, dataEnd);

    if (method === 0) {
      if (compressed.length > MAX_DOCX_XML_BYTES) fail("Word 문서 본문이 너무 커요.");
      return compressed;
    }
    if (method !== 8) fail("지원하지 않는 Word 문서 압축 방식이에요.");

    try {
      // 헤더의 uncompSize는 위조될 수 있으므로 실제 출력 크기를 maxOutputLength로 제한한다.
      return inflateRawSync(compressed, { maxOutputLength: MAX_DOCX_XML_BYTES });
    } catch (err) {
      if (err instanceof RangeError) fail("Word 문서 본문이 너무 커요.");
      fail("Word 문서 압축을 풀 수 없어요.");
    }
  }

  return fail("Word 문서 본문(word/document.xml)을 찾을 수 없어요.");
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeCodePoint(codePoint: number): string {
  if (!Number.isFinite(codePoint) || codePoint > 0x10ffff) return "";
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return "";
  const isWhitespace = codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d;
  if (!isWhitespace && (codePoint < 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f))) return "";
  return String.fromCodePoint(codePoint);
}

/** XML 엔티티를 단일 패스로 디코딩한다 (`&amp;lt;` → `&lt;`, 이중 디코딩 없음). */
function decodeEntities(text: string): string {
  return text.replace(
    /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g,
    (_, named: string | undefined, dec: string | undefined, hex: string | undefined) => {
      if (named) return NAMED_ENTITIES[named];
      if (dec) return decodeCodePoint(Number.parseInt(dec, 10));
      return decodeCodePoint(Number.parseInt(hex as string, 16));
    },
  );
}

/** WordprocessingML(document.xml)을 사람이 읽는 평문으로 변환한다. */
export function xmlToText(xml: string): string {
  const text = xml
    // 화면에 보이지 않는 요소: 탭 정지 정의(문단 서식), 필드 코드, 변경 추적 삭제 텍스트
    .replace(/<w:tabs\b[^>]*>[\s\S]*?<\/w:tabs>/g, "")
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, "")
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, "")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:(?:br|cr)\b[^>]*\/?>/g, "\n")
    .replace(/<w:tab\b[^>]*\/?>/g, "\t")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text);
}

export function extractDocxText(docx: Buffer): string {
  let xml: Buffer;
  try {
    xml = readDocumentXml(docx);
  } catch (err) {
    if (err instanceof DocxParseError) throw err;
    // 손상된 오프셋으로 인한 Buffer 범위 오류 등
    throw new DocxParseError("Word 문서가 손상됐어요.");
  }
  return xmlToText(xml.toString("utf8"))
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function docxToTextAttachment(attachment: DocxAttachment): TextAttachment {
  const text = extractDocxText(Buffer.from(attachment.data, "base64"));
  return { kind: "text", name: attachment.name, text: truncateText(text) };
}
