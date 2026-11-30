"use client";

import { useCallback, useEffect, useState } from "react";
import ChatRoom from "@/components/ChatRoom";
import LockScreen from "@/components/LockScreen";

type AuthState = "checking" | "locked" | "unlocked";

export default function Home() {
  const [auth, setAuth] = useState<AuthState>("checking");

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => setAuth(data.authenticated ? "unlocked" : "locked"))
      .catch(() => setAuth("locked"));
  }, []);

  const unlock = useCallback(() => setAuth("unlocked"), []);
  const lock = useCallback(() => setAuth("locked"), []);

  if (auth === "checking") {
    return (
      <main className="flex h-dvh items-center justify-center text-muted">
        불러오는 중…
      </main>
    );
  }

  return auth === "unlocked" ? (
    <ChatRoom onUnauthorized={lock} />
  ) : (
    <LockScreen onUnlock={unlock} />
  );
}
