import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ATTACHMENT_LIMITS, DOCX_MIME, type DocxAttachment } from "@/lib/attachment-types";
import {
  DocxParseError,
  MAX_DOCX_XML_BYTES,
  docxToTextAttachment,
  extractDocxText,
  xmlToText,
} from "@/lib/docx-text";

type ZipEntry = {
  name: string;
  content: Buffer | string;
  method?: 0 | 8;
  /** 중앙 디렉터리에 기록할 압축 해제 크기(위조 테스트용). */
  declaredSize?: number;
};

/** 테스트용 최소 ZIP 조립기 (CRC는 파서가 검사하지 않으므로 0). */
function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const method = entry.method ?? 8;
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const name = Buffer.from(entry.name, "utf8");
    const size = entry.declaredSize ?? raw.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function wrapBody(body: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body></w:document>`
  );
}

function para(text: string): string {
  return `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function buildDocx(body: string, extra: ZipEntry[] = []): Buffer {
  return buildZip([
    { name: "[Content_Types].xml", content: "<Types/>" },
    ...extra,
    { name: "word/document.xml", content: wrapBody(body) },
  ]);
}

function toAttachment(docx: Buffer, name = "doc.docx"): DocxAttachment {
  return { kind: "docx", name, mime: DOCX_MIME, data: docx.toString("base64") };
}

describe("xmlToText", () => {
  it("문단 종료·줄바꿈·탭을 각각 \\n, \\n, \\t로 바꾼다", () => {
    const xml = wrapBody(
      "<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t><w:cr/><w:t>D</w:t></w:r></w:p>" +
        para("E"),
    );
    expect(xmlToText(xml)).toBe("A\tB\nC\nD\nE\n");
  });

  it("문단 서식의 <w:tabs> 안 <w:tab .../> 정의는 본문 탭으로 바꾸지 않는다", () => {
    const xml = wrapBody(
      '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/><w:tab w:val="right" w:pos="9000"/></w:tabs></w:pPr>' +
        "<w:r><w:t>이름</w:t><w:tab/><w:t>값</w:t></w:r></w:p>",
    );
    expect(xmlToText(xml)).toBe("이름\t값\n");
  });

  it("필드 코드(instrText)와 삭제 추적 텍스트(delText)는 제거한다", () => {
    const xml = wrapBody(
      '<w:p><w:r><w:instrText xml:space="preserve"> HYPERLINK "https://x" </w:instrText></w:r>' +
        "<w:del><w:r><w:delText>지운 글</w:delText></w:r></w:del>" +
        "<w:r><w:t>남은 글</w:t></w:r></w:p>",
    );
    expect(xmlToText(xml)).toBe("남은 글\n");
  });

  it("<w:tab>/<w:br>와 이름이 비슷한 태그는 건드리지 않는다", () => {
    const xml = wrapBody('<w:p><w:bookmarkStart w:id="0"/><w:r><w:t>X</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>');
    expect(xmlToText(xml)).toBe("X\n");
  });

  it("명명·숫자 엔티티를 단일 패스로 디코딩한다", () => {
    const xml = wrapBody(para("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos; &#44032;&#xAC01; &#x1F600;"));
    expect(xmlToText(xml)).toBe("a & b <c> \"d\" 'e' 가각 😀\n");
  });

  it("이중 인코딩된 엔티티는 한 번만 디코딩한다", () => {
    expect(xmlToText(wrapBody(para("&amp;lt;tag&amp;gt;")))).toBe("&lt;tag&gt;\n");
  });

  it("디코딩 결과가 태그처럼 보여도 다시 제거하지 않는다", () => {
    expect(xmlToText(wrapBody(para("&lt;w:t&gt;")))).toBe("<w:t>\n");
  });

  it("제어문자·서로게이트·범위 초과 숫자 엔티티는 빈 문자열로 바꾼다", () => {
    const xml = wrapBody(para("[&#0;][&#x1F;][&#x7F;][&#xD800;][&#xDFFF;][&#x110000;][&#99999999999999999999;]"));
    expect(xmlToText(xml)).toBe("[][][][][][][]\n");
  });

  it("탭·줄바꿈 숫자 엔티티는 유지한다", () => {
    expect(xmlToText(wrapBody(para("a&#9;b&#10;c")))).toBe("a\tb\nc\n");
  });

  it("알 수 없는 엔티티는 그대로 둔다", () => {
    expect(xmlToText(wrapBody(para("&nbsp;&foo;")))).toBe("&nbsp;&foo;\n");
  });
});

describe("extractDocxText", () => {
  it("deflate 압축된 word/document.xml에서 문단을 추출한다", () => {
    const docx = buildDocx(para("첫 문단") + para("둘째 문단"), [
      { name: "word/styles.xml", content: "<w:styles/>" },
    ]);
    expect(extractDocxText(docx)).toBe("첫 문단\n둘째 문단");
  });

  it("무압축(stored) 항목도 읽는다", () => {
    const docx = buildZip([{ name: "word/document.xml", content: wrapBody(para("stored")), method: 0 }]);
    expect(extractDocxText(docx)).toBe("stored");
  });

  it("연속 빈 문단은 최대 한 줄 공백으로 줄인다", () => {
    const docx = buildDocx(para("A") + "<w:p/><w:p></w:p><w:p></w:p><w:p></w:p>" + para("B"));
    expect(extractDocxText(docx)).toBe("A\n\nB");
  });

  it("word/document.xml이 없으면 DocxParseError를 던진다", () => {
    const zip = buildZip([{ name: "word/other.xml", content: "<x/>" }]);
    expect(() => extractDocxText(zip)).toThrow(DocxParseError);
    expect(() => extractDocxText(zip)).toThrow(/찾을 수 없어요/);
  });

  it("ZIP이 아니면 DocxParseError를 던진다", () => {
    expect(() => extractDocxText(Buffer.from("not a zip file at all, definitely not"))).toThrow(DocxParseError);
    expect(() => extractDocxText(Buffer.alloc(0))).toThrow(DocxParseError);
  });

  it("헤더에 선언된 크기가 상한을 넘으면 압축을 풀기 전에 거절한다", () => {
    const docx = buildZip([
      { name: "word/document.xml", content: wrapBody(para("small")), declaredSize: MAX_DOCX_XML_BYTES + 1 },
    ]);
    expect(() => extractDocxText(docx)).toThrow(/너무 커요/);
  });

  it("압축 폭탄: 크기를 작게 위조해도 실제 출력이 상한을 넘으면 거절한다", () => {
    const bomb = Buffer.alloc(MAX_DOCX_XML_BYTES + 1024, 0x41);
    const docx = buildZip([{ name: "word/document.xml", content: bomb, declaredSize: 100 }]);
    expect(docx.length).toBeLessThan(64 * 1024); // 작게 압축됨
    expect(() => extractDocxText(docx)).toThrow(DocxParseError);
    expect(() => extractDocxText(docx)).toThrow(/너무 커요/);
  });

  it("손상된 ZIP: 어떤 1바이트를 바꿔도 DocxParseError 외의 예외를 던지지 않는다", () => {
    const docx = buildDocx(para("퍼징 대상 문서") + para("두 번째 줄"));
    for (let i = 0; i < docx.length; i++) {
      for (const value of [0x00, 0xff, docx[i] ^ 0x01]) {
        const corrupted = Buffer.from(docx);
        corrupted[i] = value;
        try {
          expect(typeof extractDocxText(corrupted)).toBe("string");
        } catch (err) {
          if (!(err instanceof DocxParseError)) {
            throw new Error(`offset ${i}, value ${value}: unexpected ${String(err)}`);
          }
        }
      }
    }
  });
});

describe("docxToTextAttachment", () => {
  it("DocxAttachment를 같은 이름의 TextAttachment로 바꾼다", () => {
    const result = docxToTextAttachment(toAttachment(buildDocx(para("내용")), "보고서.docx"));
    expect(result).toEqual({ kind: "text", name: "보고서.docx", text: "내용" });
  });

  it("maxTextChars 이하이면 자르지 않는다", () => {
    const body = "가".repeat(ATTACHMENT_LIMITS.maxTextChars);
    const result = docxToTextAttachment(toAttachment(buildDocx(para(body))));
    expect(result.text).toBe(body);
  });

  it("maxTextChars를 넘으면 자르고 생략 안내를 붙인다", () => {
    const body = "가".repeat(ATTACHMENT_LIMITS.maxTextChars + 1234);
    const result = docxToTextAttachment(toAttachment(buildDocx(para(body))));
    expect(result.text).toBe(`${"가".repeat(ATTACHMENT_LIMITS.maxTextChars)}\n…(이후 1,234자 생략)`);
  });

  it("절단 지점이 서로게이트 쌍 가운데면 쌍을 깨뜨리지 않는다", () => {
    // 29,999자 + 😀(2 코드 유닛) → 30,000번째 코드 유닛이 상위 서로게이트
    const body = "a".repeat(ATTACHMENT_LIMITS.maxTextChars - 1) + "😀" + "b".repeat(10);
    const result = docxToTextAttachment(toAttachment(buildDocx(para(body))));
    const [kept, notice] = result.text.split("\n");
    expect(kept).toBe("a".repeat(ATTACHMENT_LIMITS.maxTextChars - 1));
    expect(notice).toBe("…(이후 12자 생략)");
    expect(result.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it("손상된 문서는 DocxParseError를 던진다", () => {
    const docx = buildDocx(para("x"));
    expect(() => docxToTextAttachment(toAttachment(docx.subarray(0, docx.length - 10)))).toThrow(DocxParseError);
  });
});
