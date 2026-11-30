"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import BoardView from "@/components/BoardView";
import Linkified from "@/components/Linkified";
import { DEV_TAG, TAGS, type AgentId, type ChatMessage } from "@/lib/chat";

// 예전 버전이 대화를 저장하던 localStorage 키. 이제 DB가 기준이며, 초기화할 때 남은 값만 지운다.
const LEGACY_STORAGE_KEY = "mandu_office_messages";

const AGENT_LABELS: Record<AgentId, string> = {
  dev: "🧑‍💻 데브",
  mandu: "🥟 만두",
  merry: "💐 메리",
  kanu: "☕ 카누",
  dubu: "🐶 두부",
  hodu: "🌰 호두",
  uyu: "🥛 우유",
};

type Tab = "chat" | "board";

const TABS: { id: Tab; label: string }[] = [
  { id: "chat", label: "💬 회의실" },
  { id: "board", label: "✅ 보드" },
];

interface Entry extends ChatMessage {
  id: number;
  agent?: AgentId;
  /** 실패한 요청과 오류 안내는 다음 요청의 대화 기록에서 제외한다. */
  failed?: boolean;
}

/** /api/messages 응답의 행을 화면용 항목으로 바꾼다. 형식이 맞지 않는 행은 버린다. */
function parseRows(rows: unknown[]): Entry[] {
  const result: Entry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { role, content, agent } = row as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") continue;
    if (typeof content !== "string") continue;

    // DB의 id 형식에 의존하지 않도록 화면용 id는 순서대로 새로 매긴다.
    const entry: Entry = { id: result.length, role, content };
    if (typeof agent === "string" && agent in AGENT_LABELS) {
      entry.agent = agent as AgentId;
    }
    result.push(entry);
  }
  return result;
}

export default function ChatRoom({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const [tab, setTab] = useState<Tab>("chat");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [resetting, setResetting] = useState(false);
  // DB에서 대화를 불러오기 전에는 전송을 막는다(불러온 목록이 새 메시지를 덮어쓰는 것 방지).
  const [loaded, setLoaded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);

  // 마운트 시 DB에 저장된 대화를 불러온다.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const response = await fetch("/api/messages", { cache: "no-store" });
        if (response.status === 401) {
          if (!cancelled) onUnauthorized();
          return;
        }
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.messages)) {
          throw new Error(data?.error ?? `HTTP ${response.status}`);
        }
        if (cancelled) return;
        const saved = parseRows(data.messages);
        nextId.current = saved.length;
        setEntries(saved);
      } catch {
        if (cancelled) return;
        nextId.current = 1;
        setEntries([
          {
            id: 0,
            role: "assistant",
            content:
              "저장된 대화 내역을 불러오지 못했어요. 새로고침하면 다시 시도해요.",
            failed: true,
          },
        ]);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [onUnauthorized]);

  // 숨겨진(display: none) 상태에서는 스크롤 위치가 초기화되므로, 회의실로 돌아올 때도 맨 아래로 맞춘다.
  useEffect(() => {
    if (tab === "chat") bottomRef.current?.scrollIntoView({ block: "end" });
  }, [entries, pending, tab]);

  async function resetConversation() {
    if (pending || resetting || !loaded) return;
    if (!window.confirm("대화 내역을 모두 지울까요?")) return;

    setResetting(true);
    try {
      const response = await fetch("/api/messages", { method: "DELETE" });
      if (response.status === 401) return onUnauthorized();
      if (!response.ok) {
        // DB 삭제에 실패했는데 화면만 비우면 새로고침 때 대화가 되살아난다.
        window.alert("DB의 대화를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.");
        return;
      }
      setEntries([]);
      nextId.current = 0;
      try {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // 저장소 접근 실패는 무시한다.
      }
    } catch {
      window.alert("네트워크 연결을 확인해 주세요. 대화는 삭제되지 않았어요.");
    } finally {
      setResetting(false);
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
    if (!content || pending || resetting || !loaded) return;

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

  // 회의실 UI는 언마운트하지 않고 숨긴다. 입력 중인 글과 진행 중인 요청이 탭 전환으로 사라지지 않는다.
  const chatHidden = tab !== "chat" ? "hidden" : "";

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="shrink-0 border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="relative px-4 py-3 text-center">
          <h1 className="text-base font-bold">🥟 만두 오피스 v1</h1>
          <p className="text-xs text-muted">
            {tab === "chat" ? "통합 회의실" : "통합 할 일 보드"}
          </p>
          {tab === "chat" && (
            <button
              type="button"
              onClick={resetConversation}
              disabled={pending || resetting || !loaded}
              className="absolute top-1/2 right-4 -translate-y-1/2 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-muted active:opacity-60 disabled:opacity-40"
            >
              초기화
            </button>
          )}
        </div>
      </header>

      <nav className="shrink-0 border-b border-border px-4 py-2" aria-label="화면 전환">
        <div
          role="tablist"
          className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1"
        >
          {TABS.map(({ id, label }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`h-10 rounded-lg text-sm active:opacity-60 ${
                  active
                    ? "bg-accent font-semibold text-white"
                    : "text-muted"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {tab === "board" && <BoardView onUnauthorized={onUnauthorized} />}

      <main
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 ${chatHidden}`}
      >
        {!loaded && (
          <p className="mt-16 text-center text-sm text-muted">
            대화 내역을 불러오는 중…
          </p>
        )}
        {loaded && entries.length === 0 && (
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

      <footer
        className={`shrink-0 border-t border-border px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${chatHidden}`}
      >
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
            disabled={!input.trim() || pending || resetting || !loaded}
            className="h-11 shrink-0 rounded-2xl bg-accent px-4 font-semibold text-white disabled:opacity-40"
          >
            전송
          </button>
        </form>
      </footer>
    </div>
  );
}
