import { createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readSheetRange: vi.fn(), appendSheetRows: vi.fn(), kstDay: vi.fn() }));

vi.mock("@/lib/google-sheets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/google-sheets")>()),
  readSheetRange: mocks.readSheetRange,
  appendSheetRows: mocks.appendSheetRows,
}));
vi.mock("@/lib/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat")>()),
  kstDay: mocks.kstDay,
}));

const { buildAssertion, sheetsConfig } = await import("./google-sheets");
const { formatRows, runFinanceTool } = await import("./finance-tool");
const { toolsFor, subAgentToolsFor } = await import("@/agents/tools");

const CATEGORIES = [["식비"], ["데이트"], ["결혼"]];
const WEDDING = [["홀드메 패키지"], ["웨딩 밴드"]];

beforeEach(() => {
  mocks.kstDay.mockReturnValue("2027-01-05");
  mocks.appendSheetRows.mockResolvedValue(undefined);
  mocks.readSheetRange.mockImplementation(async (range: string) => {
    if (range.startsWith("'목록'")) return CATEGORIES;
    if (range.startsWith("'결혼예산'!B")) return WEDDING;
    return [];
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("google-sheets 설정", () => {
  it("서비스 계정 JWT를 RS256으로 서명한다", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const jwt = buildAssertion("bot@test.iam.gserviceaccount.com", pem, 1_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      iss: "bot@test.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/spreadsheets",
      iat: 1_000,
      exp: 4_600,
    });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("Vercel에 붙여 넣은 \\n 문자열과 따옴표를 실제 키 형식으로 바꾼다", () => {
    vi.stubEnv("GOOGLE_SA_EMAIL", "bot@x");
    vi.stubEnv("GOOGLE_SA_PRIVATE_KEY", '"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"');
    vi.stubEnv("HODU_SHEET_ID", "sheet1");
    expect(sheetsConfig().privateKey).toBe("-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n");
  });

  it("설정이 없으면 안내 오류를 낸다", () => {
    vi.stubEnv("GOOGLE_SA_EMAIL", "");
    expect(() => sheetsConfig()).toThrow("가계부 시트 연결 설정");
  });
});

describe("read_finance", () => {
  it("빈 행과 끝의 빈 칸을 빼고 표를 문자열로 만든다", () => {
    expect(formatRows([["항목", "지우", ""], ["", "", ""], ["월 고정 수입", "2,517,920", ""]])).toEqual([
      "항목 | 지우",
      "월 고정 수입 | 2,517,920",
    ]);
  });

  it("메리는 결혼예산 탭만 읽는다", async () => {
    await expect(runFinanceTool("read_finance", { tab: "요약" }, "merry")).rejects.toThrow("결혼예산");
    mocks.readSheetRange.mockResolvedValueOnce([["카테고리", "항목"], ["웨딩홀", "홀드메 패키지"]]);
    await expect(runFinanceTool("read_finance", { tab: "결혼예산" }, "merry")).resolves.toContain("홀드메 패키지");
    expect(mocks.readSheetRange).toHaveBeenCalledWith("'결혼예산'!A1:P400");
  });

  it("권한이 없는 에이전트는 시트를 읽지 못한다", async () => {
    await expect(runFinanceTool("read_finance", { tab: "요약" }, "kanu")).rejects.toThrow("권한");
  });

  it("거래기록은 이번 달(기본)만 골라 보여 준다", async () => {
    mocks.readSheetRange.mockResolvedValueOnce([
      ["날짜", "사람", "구분", "카테고리", "내용", "금액(원)"],
      ["2026-12-30", "지우", "지출", "식비", "작년", "5,000"],
      ["2027-01-03", "지우", "지출", "식비", "점심", "9,000"],
    ]);
    const result = await runFinanceTool("read_finance", { tab: "거래기록" }, "hodu");
    expect(result).toContain("[거래기록 2027-01] (1건)");
    expect(result).toContain("점심");
    expect(result).not.toContain("작년");
  });
});

describe("add_transaction", () => {
  const base = { person: "지우", kind: "지출", category: "식비", description: "점심", amount: 9000 };

  it("거래기록 탭에 기록자와 함께 한 행을 추가한다(기본 날짜 오늘)", async () => {
    await expect(runFinanceTool("add_transaction", base, "hodu")).resolves.toBe(
      "가계부 기록 완료: 2027-01-05 지우 지출 식비 점심 9,000원",
    );
    expect(mocks.appendSheetRows).toHaveBeenCalledWith("'거래기록'!A:J", [
      ["2027-01-05", "지우", "지출", "식비", "점심", 9000, "", "", "", "호두"],
    ]);
  });

  it("시트 목록에 없는 카테고리와 결혼항목은 거절한다", async () => {
    await expect(runFinanceTool("add_transaction", { ...base, category: "간식" }, "hodu")).rejects.toThrow(
      "식비, 데이트, 결혼",
    );
    await expect(
      runFinanceTool("add_transaction", { ...base, category: "결혼", wedding_item: "드레스" }, "hodu"),
    ).rejects.toThrow("결혼예산 탭의 항목");
    expect(mocks.appendSheetRows).not.toHaveBeenCalled();
  });

  it("사람·구분·금액 형식을 검사한다", async () => {
    await expect(runFinanceTool("add_transaction", { ...base, person: "엄마" }, "hodu")).rejects.toThrow("person");
    await expect(runFinanceTool("add_transaction", { ...base, amount: 0 }, "hodu")).rejects.toThrow("amount");
    await expect(runFinanceTool("add_transaction", { ...base, date: "1/5" }, "hodu")).rejects.toThrow("date");
  });
});

describe("가계부 도구 권한", () => {
  const names = (tools: { name: string }[]) => tools.map((t) => t.name);

  it("호두는 직접 불리면 조회·기록, 위임받으면 조회만 한다", () => {
    expect(names(toolsFor("hodu"))).toEqual(expect.arrayContaining(["read_finance", "add_transaction"]));
    expect(names(subAgentToolsFor("hodu"))).toContain("read_finance");
    expect(names(subAgentToolsFor("hodu"))).not.toContain("add_transaction");
  });

  it("메리는 조회만, 다른 전문 에이전트는 시트 도구가 없다", () => {
    expect(names(toolsFor("merry"))).toContain("read_finance");
    expect(names(toolsFor("merry"))).not.toContain("add_transaction");
    expect(names(toolsFor("dubu"))).not.toContain("read_finance");
    expect(names(toolsFor("mandu"))).toEqual(expect.arrayContaining(["read_finance", "add_transaction"]));
  });
});
