import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const AUTH_COOKIE = "mandu_auth";
export const AUTH_MAX_AGE = 60 * 60 * 24 * 30; // 30일

function safeEqual(a: string, b: string): boolean {
  // 해시 후 비교해 길이 차이도 드러나지 않게 한다.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function sign(expiresAt: string, password: string): string {
  return createHmac("sha256", password)
    .update(`${AUTH_COOKIE}:${expiresAt}`)
    .digest("base64url");
}

export function verifyPassword(input: string, password: string): boolean {
  return safeEqual(input, password);
}

/** 쿠키에는 비밀번호 대신 "만료시각.서명"만 담는다. 비밀번호를 바꾸면 모두 무효화된다. */
export function createAuthToken(password: string): string {
  const expiresAt = String(Date.now() + AUTH_MAX_AGE * 1000);
  return `${expiresAt}.${sign(expiresAt, password)}`;
}

export async function isAuthenticated(): Promise<boolean> {
  const token = (await cookies()).get(AUTH_COOKIE)?.value;
  const password = process.env.APP_PASSWORD;
  if (!token || !password) return false;

  const [expiresAt, signature] = token.split(".");
  if (!expiresAt || !signature) return false;

  return (
    safeEqual(signature, sign(expiresAt, password)) &&
    Number(expiresAt) > Date.now()
  );
}
