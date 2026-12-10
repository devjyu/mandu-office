/**
 * Google Sheets API 호출(서비스 계정). 서버 전용.
 * 별도 SDK 없이 서비스 계정 키로 JWT를 서명해 액세스 토큰을 받는다.
 */
import { createSign } from "node:crypto";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const REQUEST_TIMEOUT_MS = 15_000;
/** 토큰 만료 1분 전부터는 새로 받는다. */
const TOKEN_MARGIN_MS = 60_000;

let cachedToken: { token: string; expiresAt: number } | null = null;

interface SheetsConfig {
  email: string;
  privateKey: string;
  sheetId: string;
}

export function sheetsConfig(): SheetsConfig {
  const email = process.env.GOOGLE_SA_EMAIL?.trim();
  // Vercel에 붙여 넣은 값의 "\n" 문자열을 실제 줄바꿈으로 바꾼다. 앞뒤 따옴표도 허용한다.
  const privateKey = process.env.GOOGLE_SA_PRIVATE_KEY?.trim()
    .replace(/^"|"$/g, "")
    .replace(/\\n/g, "\n");
  const sheetId = process.env.HODU_SHEET_ID?.trim();
  if (!email || !privateKey || !sheetId) {
    throw new Error("가계부 시트 연결 설정(GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY, HODU_SHEET_ID)이 없습니다.");
  }
  return { email, privateKey, sheetId };
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

/** 서비스 계정 JWT(RS256)를 만든다. */
export function buildAssertion(email: string, privateKey: string, nowSec: number): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${base64url(signer.sign(privateKey))}`;
}

async function accessToken(config: SheetsConfig): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - TOKEN_MARGIN_MS > Date.now()) return cachedToken.token;
  const assertion = buildAssertion(config.email, config.privateKey, Math.floor(Date.now() / 1000));
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`Google 인증 실패 (${response.status}): ${detail}`);
  }
  const data = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

async function sheetsFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const config = sheetsConfig();
  const token = await accessToken(config);
  const response = await fetch(`${SHEETS_URL}/${config.sheetId}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`Google Sheets 호출 실패 (${response.status}): ${detail}`);
  }
  return response.json();
}

/** 범위(예: "'요약'!A1:E20")의 값을 화면에 보이는 형식(쉼표·날짜)으로 읽는다. */
export async function readSheetRange(range: string): Promise<string[][]> {
  const data = (await sheetsFetch(
    `/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
  )) as { values?: string[][] };
  return data.values ?? [];
}

/** 표 끝의 빈 행에 이어 쓴다(서식·드롭다운이 있는 빈 행을 그대로 쓴다). 사용자가 입력한 것처럼 해석(USER_ENTERED)해 날짜·숫자가 서식대로 들어간다. */
export async function appendSheetRows(range: string, rows: (string | number)[][]): Promise<void> {
  await sheetsFetch(
    `/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=OVERWRITE`,
    { method: "POST", body: { values: rows } },
  );
}

/** 테스트용: 토큰 캐시를 비운다. */
export function resetSheetsTokenCache(): void {
  cachedToken = null;
}
