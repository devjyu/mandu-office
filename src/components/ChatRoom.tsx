"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import BoardView from "@/components/BoardView";
import Linkified from "@/components/Linkified";
import {
  DEV_TAG,
  TAGS,
  kstDay,
  type AgentId,
  type ChatMessage,
} from "@/lib/chat";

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
  /** DB의 created_at 원문. '이전 대화 보기'의 커서와 날짜 구분선에 쓴다. */
  createdAt?: string;
  /** 실패한 요청과 오류 안내는 다음 요청의 대화 기록에서 제외한다. */
  failed?: boolean;
}

/** /api/messages 응답의 행을 화면용 항목으로 바꾼다. 형식이 맞지 않는 행은 버린다. */
function parseRows(rows: unknown[]): Entry[] {
  const result: Entry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { role, content, agent, created_at } = row as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") continue;
    if (typeof content !== "string") continue;

    // DB의 id 형식에 의존하지 않도록 화면용 id는 순서대로 새로 매긴다.
    const entry: Entry = { id: result.length, role, content };
    if (typeof agent === "string" && agent in AGENT_LABELS) {
      entry.agent = agent as AgentId;
    }
    if (typeof created_at === "string") entry.createdAt = created_at;
    result.push(entry);
  }
  return result;
}

/** created_at을 한국 시간 날짜(YYYY-MM-DD)로 바꾼다. 해석할 수 없으면 null. */
function dayOf(createdAt: string | undefined): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? null : kstDay(date);
}

const DAY_LABEL = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
});

function DayDivider({ label }: { label: string }) {
  return (
    <li className="my-1 text-center text-xs text-muted" aria-hidden="true">
      — {label} —
    </li>
  );
}

export default function ChatRoom({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const [tab, setTab] = useState<Tab>("chat");
  // 오늘(한국 시간) 대화. Claude에 보내는 대화 기록은 이 목록에서만 만든다.
  const [entries, setEntries] = useState<Entry[]>([]);
  // '이전 대화 보기'로 불러온 지난 대화. 화면에만 표시한다.
  const [olderEntries, setOlderEntries] = useState<Entry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  // DB에서 대화를 불러오기 전에는 전송을 막는다(불러온 목록이 새 메시지를 덮어쓰는 것 방지).
  const [loaded, setLoaded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);
  // 서버가 알려 준 '오늘' 날짜와 0시 시각. 자정 경과 확인과 이전 대화 커서에 쓴다.
  const loadedDay = useRef<string | null>(null);
  const todayStart = useRef<string | null>(null);
  // 이전 대화를 위쪽에 붙일 때 보던 위치를 유지하기 위한 값
  const scrollAnchor = useRef<{ height: number; top: number } | null>(null);

  /**
   * 오늘 대화를 불러온다.
   * silent면 실패해도 현재 화면을 유지한다(자정 경과로 다시 불러오는 경우).
   */
  const loadToday = useCallback(
    async (isCancelled: () => boolean, silent: boolean) => {
      try {
        const response = await fetch("/api/messages", { cache: "no-store" });
        if (response.status === 401) {
          if (!isCancelled()) onUnauthorized();
          return;
        }
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.messages)) {
          throw new Error(data?.error ?? `HTTP ${response.status}`);
        }
        if (isCancelled()) return;

        const saved = parseRows(data.messages);
        nextId.current = saved.length;
        loadedDay.current =
          typeof data.today === "string" ? data.today : kstDay();
        todayStart.current =
          typeof data.todayStart === "string" ? data.todayStart : null;
        setEntries(saved);
        setOlderEntries([]);
        setOlderError(null);
        setHasMore(data.hasMore === true && todayStart.current !== null);
      } catch {
        if (isCancelled() || silent) return;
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
        if (!isCancelled()) setLoaded(true);
      }
    },
    [onUnauthorized],
  );

  // 마운트 시 오늘 대화를 불러온다.
  useEffect(() => {
    let cancelled = false;
    loadToday(() => cancelled, false);
    return () => {
      cancelled = true;
    };
  }, [loadToday]);

  // 앱을 켜 둔 채 자정이 지났다면, 앱으로 돌아올 때 새 날짜의 대화로 다시 불러온다.
  useEffect(() => {
    function checkNewDay() {
      if (document.visibilityState !== "visible") return;
      if (pending || !loaded) return;
      if (loadedDay.current === null || loadedDay.current === kstDay()) return;
      // 불러오는 동안 전송이 끼어들지 않도록 잠근다. 성공·실패 모두 loadToday가 해제한다.
      setLoaded(false);
      loadToday(() => false, true);
    }
    document.addEventListener("visibilitychange", checkNewDay);
    return () => document.removeEventListener("visibilitychange", checkNewDay);
  }, [pending, loaded, loadToday]);

  // 숨겨진(display: none) 상태에서는 스크롤 위치가 초기화되므로, 회의실로 돌아올 때도 맨 아래로 맞춘다.
  // 이전 대화를 위쪽에 붙일 때(olderEntries 변경)는 맨 아래로 내리지 않는다.
  useEffect(() => {
    if (tab === "chat") bottomRef.current?.scrollIntoView({ block: "end" });
  }, [entries, pending, tab]);

  // 이전 대화가 위에 붙으면 보던 메시지가 그대로 보이도록 스크롤 위치를 보정한다. (iOS Safari는 스크롤 앵커링이 없다.)
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    const main = mainRef.current;
    if (!anchor || !main) return;
    main.scrollTop = main.scrollHeight - anchor.height + anchor.top;
    scrollAnchor.current = null;
  }, [olderEntries]);

  async function loadOlder() {
    if (loadingOlder || !hasMore) return;
    const cursor = olderEntries[0]?.createdAt ?? todayStart.current;
    if (!cursor) return;

    setLoadingOlder(true);
    setOlderError(null);
    try {
      const response = await fetch(
        `/api/messages?before=${encodeURIComponent(cursor)}`,
        { cache: "no-store" },
      );
      if (response.status === 401) return onUnauthorized();
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.messages)) {
        throw new Error(data?.error ?? `HTTP ${response.status}`);
      }

      const older = parseRows(data.messages);
      const main = mainRef.current;
      if (main) {
        scrollAnchor.current = { height: main.scrollHeight, top: main.scrollTop };
      }
      setOlderEntries((current) => [...older, ...current]);
      // 다음 커서로 쓸 created_at이 없으면 더 불러올 수 없다.
      setHasMore(data.hasMore === true && older[0]?.createdAt !== undefined);
    } catch {
      setOlderError("이전 대화를 불러오지 못했어요. 다시 시도해 주세요.");
    } finally {
      setLoadingOlder(false);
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
    if (!content || pending || !loaded) return;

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

  function renderEntry(entry: Entry, key: string): ReactNode {
    const mine = entry.role === "user";
    return (
      <li
        key={key}
        className={`flex flex-col ${mine ? "items-end" : "items-start"}`}
      >
        {!mine && entry.agent && (
          <span className="mb-1 text-xs text-muted">
            {AGENT_LABELS[entry.agent] ?? AGENT_LABELS.mandu}
          </span>
        )}
        <div
          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-6 whitespace-pre-wrap [overflow-wrap:anywhere] ${
            mine ? "bg-accent text-white" : "border border-border bg-surface"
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
  }

  /** 이전 대화 목록. 날짜가 바뀌는 지점마다 구분선을 넣고, 마지막에 '오늘' 구분선을 붙인다. */
  function renderOlder(): ReactNode[] {
    if (olderEntries.length === 0) return [];
    const items: ReactNode[] = [];
    let previousDay: string | null = null;
    for (const entry of olderEntries) {
      const day = dayOf(entry.createdAt);
      if (day && day !== previousDay) {
        items.push(
          <DayDivider
            key={`day-${day}-${entry.id}`}
            label={DAY_LABEL.format(new Date(entry.createdAt as string))}
          />,
        );
        previousDay = day;
      }
      items.push(renderEntry(entry, `old-${entry.id}`));
    }
    items.push(<DayDivider key="day-today" label="오늘" />);
    return items;
  }

  // 회의실 UI는 언마운트하지 않고 숨긴다. 입력 중인 글과 진행 중인 요청이 탭 전환으로 사라지지 않는다.
  const chatHidden = tab !== "chat" ? "hidden" : "";

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="shrink-0 border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="px-4 py-3 text-center">
          <h1 className="text-base font-bold">🥟 만두 오피스 v1</h1>
          <p className="text-xs text-muted">
            {tab === "chat" ? "통합 회의실" : "통합 할 일 보드"}
          </p>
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
        ref={mainRef}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 ${chatHidden}`}
      >
        {!loaded && (
          <p className="mt-16 text-center text-sm text-muted">
            대화 내역을 불러오는 중…
          </p>
        )}
        {loaded && hasMore && (
          <div className="mb-4 text-center">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className="h-10 rounded-full border border-border bg-surface px-4 text-sm text-muted active:opacity-60 disabled:opacity-40"
            >
              {loadingOlder
                ? "불러오는 중…"
                : olderEntries.length > 0
                  ? "더 이전 대화 보기"
                  : "이전 대화 보기"}
            </button>
            {olderError && (
              <p className="mt-2 text-xs text-red-500" role="alert">
                {olderError}
              </p>
            )}
          </div>
        )}
        {loaded && entries.length === 0 && olderEntries.length === 0 && (
          <p className="mt-16 text-center text-sm leading-6 text-muted">
            무엇을 도와드릴까요?
            <br />
            개발 작업은 {DEV_TAG} 태그를 붙여 주세요.
          </p>
        )}
        <ul className="flex flex-col gap-3" aria-live="polite">
          {renderOlder()}
          {entries.map((entry) => renderEntry(entry, `today-${entry.id}`))}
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
            disabled={!input.trim() || pending || !loaded}
            className="h-11 shrink-0 rounded-2xl bg-accent px-4 font-semibold text-white disabled:opacity-40"
          >
            전송
          </button>
        </form>
      </footer>
    </div>
  );
}
