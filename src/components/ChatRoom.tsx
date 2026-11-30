"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Linkified from "@/components/Linkified";
import { DEV_TAG, TAGS, type AgentId, type ChatMessage } from "@/lib/chat";

const STORAGE_KEY = "mandu_office_messages";

const AGENT_LABELS: Record<AgentId, string> = {
  dev: "🧑‍💻 데브",
  mandu: "🥟 만두",
  merry: "💐 메리",
  kanu: "☕ 카누",
  dubu: "🐶 두부",
  hodu: "🌰 호두",
  uyu: "🥛 우유",
};

interface Entry extends ChatMessage {
  id: number;
  agent?: AgentId;
  /** 실패한 요청과 오류 안내는 다음 요청의 대화 기록에서 제외한다. */
  failed?: boolean;
}

/** localStorage에서 대화를 읽는다. 형식이 맞지 않는 항목은 버린다. */
function loadEntries(): Entry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const result: Entry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const { id, role, content, agent, failed } = item as Record<
        string,
        unknown
      >;
      if (typeof id !== "number" || !Number.isFinite(id)) continue;
      if (role !== "user" && role !== "assistant") continue;
      if (typeof content !== "string") continue;

      const entry: Entry = { id, role, content };
      if (typeof agent === "string" && agent in AGENT_LABELS) {
        entry.agent = agent as AgentId;
      }
      if (failed === true) entry.failed = true;
      result.push(entry);
    }
    return result;
  } catch {
    return [];
  }
}

function saveEntries(entries: Entry[]) {
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // 용량 초과나 저장소 차단 상황에서는 저장만 포기한다.
  }
}

export default function ChatRoom({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  // 저장된 대화를 불러오기 전에는 저장하지 않는다(빈 배열이 기존 기록을 덮어쓰는 것 방지).
  const [hydrated, setHydrated] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);

  // 마운트 후에만 localStorage를 읽어 hydration 불일치를 피한다.
  useEffect(() => {
    const saved = loadEntries();
    if (saved.length > 0) {
      nextId.current = Math.max(...saved.map((e) => e.id)) + 1;
      setEntries(saved);
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveEntries(entries);
  }, [entries, hydrated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [entries, pending]);

  function resetConversation() {
    if (pending) return;
    if (!window.confirm("대화 내역을 모두 지울까요?")) return;
    setEntries([]);
    nextId.current = 0;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 저장소 접근 실패는 무시한다.
    }
  }

  function insertTag(tag: string) {
    setInput((current) => {
      // 이미 붙어 있는 태그는 교체한다.
      const existing = TAGS.find((t) => current.startsWith(t));
      const rest = existing ? current.slice(existing.length) : current;
      return `${tag} ${rest.trimStart()}`;
    });
    inputRef.current?.focus();
  }

  async function send() {
    const content = input.trim();
    if (!content || pending) return;

    const userEntry: Entry = { id: nextId.current++, role: "user", content };
    const history = [...entries.filter((e) => !e.failed), userEntry].map(
      ({ role, content }) => ({ role, content }),
    );
    setEntries((current) => [...current, userEntry]);
    setInput("");
    setPending(true);

    const fail = (message: string) =>
      setEntries((current) => [
        ...current.map((e) =>
          e.id === userEntry.id ? { ...e, failed: true } : e,
        ),
        {
          id: nextId.current++,
          role: "assistant",
          content: message,
          failed: true,
        },
      ]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      if (response.status === 401) return onUnauthorized();

      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.reply) {
        fail(data?.error ?? `요청에 실패했습니다. (${response.status})`);
      } else {
        setEntries((current) => [
          ...current,
          {
            id: nextId.current++,
            role: "assistant",
            content: data.reply,
            agent: data.agent,
          },
        ]);
      }
    } catch {
      // 연결만 끊기고 서버 작업은 끝났을 수 있다.
      fail(
        content.startsWith(DEV_TAG)
          ? "연결이 끊겼습니다. PR이 이미 생성됐을 수 있으니 GitHub를 먼저 확인해 주세요."
          : "네트워크 연결을 확인해 주세요.",
      );
    } finally {
      setPending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 터치 기기에서는 Enter가 줄바꿈이고, 전송은 버튼으로 한다.
    if (event.key !== "Enter" || event.shiftKey) return;
    // 한글 조합 중의 Enter는 무시한다.
    if (event.nativeEvent.isComposing) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    send();
  }

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="shrink-0 border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="relative px-4 py-3 text-center">
          <h1 className="text-base font-bold">🥟 만두 오피스 v1</h1>
          <p className="text-xs text-muted">통합 회의실</p>
          <button
            type="button"
            onClick={resetConversation}
            disabled={pending}
            className="absolute top-1/2 right-4 -translate-y-1/2 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-muted active:opacity-60 disabled:opacity-40"
          >
            초기화
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {entries.length === 0 && (
          <p className="mt-16 text-center text-sm leading-6 text-muted">
            무엇을 도와드릴까요?
            <br />
            개발 작업은 {DEV_TAG} 태그를 붙여 주세요.
          </p>
        )}
        <ul className="flex flex-col gap-3" aria-live="polite">
          {entries.map((entry) => {
            const mine = entry.role === "user";
            return (
              <li
                key={entry.id}
                className={`flex flex-col ${mine ? "items-end" : "items-start"}`}
              >
                {!mine && entry.agent && (
                  <span className="mb-1 text-xs text-muted">
                    {AGENT_LABELS[entry.agent] ?? AGENT_LABELS.mandu}
                  </span>
                )}
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] ${
                    mine
                      ? "bg-accent text-white"
                      : "border border-border bg-surface"
                  } ${entry.failed && !mine ? "text-red-500" : ""}`}
                >
                  <Linkified text={entry.content} />
                </div>
                {mine && entry.failed && (
                  <button
                    type="button"
                    onClick={() => setInput(entry.content)}
                    className="mt-1 text-xs text-muted underline"
                  >
                    다시 입력창에 넣기
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {pending && <p className="mt-3 text-sm text-muted">답변을 작성 중…</p>}
        <div ref={bottomRef} />
      </main>

      <footer className="shrink-0 border-t border-border px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* 태그가 많아도 줄바꿈 없이 가로로 스크롤한다. */}
        <div className="-mx-3 mb-2 flex gap-2 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => insertTag(tag)}
              className="shrink-0 rounded-full border border-border bg-surface px-3.5 py-1.5 text-sm font-medium whitespace-nowrap active:opacity-60"
            >
              {tag}
            </button>
          ))}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
          className="flex items-end gap-2"
        >
          {/* 16px 미만이면 iOS Safari가 포커스할 때 화면을 확대한다. */}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="메시지 입력"
            aria-label="메시지 입력"
            className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-border bg-surface px-4 py-2.5 text-base leading-6 outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={!input.trim() || pending}
            className="h-11 shrink-0 rounded-2xl bg-accent px-4 font-semibold text-white disabled:opacity-40"
          >
            전송
          </button>
        </form>
      </footer>
    </div>
  );
}
