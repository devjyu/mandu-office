import { cookies } from "next/headers";
import {
  AUTH_COOKIE,
  AUTH_MAX_AGE,
  createAuthToken,
  isAuthenticated,
  verifyPassword,
} from "@/lib/auth";

export async function GET() {
  return Response.json(
    { authenticated: await isAuthenticated() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    return Response.json(
      { error: "서버에 APP_PASSWORD가 설정되어 있지 않습니다." },
      { status: 500 },
    );
  }

  const body: unknown = await request.json().catch(() => null);
  const input = (body as { password?: unknown } | null)?.password;

  if (typeof input !== "string" || !verifyPassword(input, password)) {
    // 순차적인 무차별 대입을 늦춘다. (병렬 요청을 막는 rate limit은 아니다.)
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return Response.json(
      { error: "비밀번호가 일치하지 않습니다." },
      { status: 401 },
    );
  }

  (await cookies()).set(AUTH_COOKIE, createAuthToken(password), {
    httpOnly: true,
    // 개발 서버는 http(같은 Wi-Fi의 아이폰 접속 포함)라서 프로덕션에서만 Secure.
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: AUTH_MAX_AGE,
  });

  return Response.json({ authenticated: true });
}
