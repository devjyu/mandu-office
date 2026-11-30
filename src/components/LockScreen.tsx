"use client";

import { useState, type FormEvent } from "react";

export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!password || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (response.ok) return onUnlock();
      const data = await response.json().catch(() => null);
      setError(data?.error ?? "로그인에 실패했습니다.");
    } catch {
      setError("네트워크 연결을 확인해 주세요.");
    }
    setPending(false);
  }

  return (
    <main className="flex h-dvh items-center justify-center px-8">
      <form onSubmit={submit} className="flex w-full max-w-xs flex-col gap-4">
        <div className="text-center">
          <div className="text-5xl" aria-hidden>
            🥟
          </div>
          <h1 className="mt-3 text-2xl font-bold">만두 오피스</h1>
        </div>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="비밀번호"
          aria-label="비밀번호"
          autoComplete="current-password"
          className="h-12 rounded-xl border border-border bg-surface px-4 text-base outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={!password || pending}
          className="h-12 rounded-xl bg-accent font-semibold text-white disabled:opacity-40"
        >
          {pending ? "확인 중…" : "들어가기"}
        </button>
        <p role="alert" className="min-h-5 text-center text-sm text-red-500">
          {error}
        </p>
      </form>
    </main>
  );
}
