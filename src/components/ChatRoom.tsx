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
import DelegationTraces from "@/components/DelegationTrace";
import Linkified from "@/components/Linkified";
import {
  AGENT_LABELS,
  DEFAULT_ROOM,
  DEV_TAG,
  ROOM_DEFAULT_AGENT,
  ROOM_LABELS,
  TAGS,
  kstDay,
  type AgentId,
  type ChatMessage,
  type DelegationTrace,
  type RoomId,
} from "@/lib/chat";
import { parseDelegations } from "@/lib/delegation";

type Tab = "chat" | "board";

/** 상단 전환 버튼. room이 있으면 채팅 화면의 해당 방, 없으면 보드다. */
interface NavItem {
  key: string;
  label: string;
  tab: Tab;
  room?: RoomId;
}

const NAV_ITEMS: NavItem[] = [
  { key: "general", label: "🥟 총괄방", tab: "chat", room: "general" },
  { key: "dev", label: "🧑‍💻 개발방", tab: "chat", room: "dev" },
  { key: "board", label: "✅ 보드", tab: "board" },
];

interface Entry extends ChatMessage {
  id: number;
  agent?: AgentId;
  /** DB의 created_at 원문. '이전 대화 보기'의 커서와 날짜 구분선에 쓴다. */
  createdAt?: string;
  /** 실패한 요청과 오류 안내는 다음 요청의 대화 기록에서 제외한다. */
  failed?: boolean;
  /** 만두가 하위 에이전트에게 위임한 과정. 화면 표시에만 쓰고 모델에는 보내지 않는다. */
  delegations?: DelegationTrace[];
}

/** /api/messages 응답의 행을 화면용 항목으로 바꾼다. 형식이 맞지 않는 행은 버린다. */
function parseRows(rows: unknown[]): Entry[] {
  const result: Entry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { role, content, agent, created_at, delegations } = row as Record<
      string,
      unknown
    >;
    if (role !== "user" && role !== "assistant") continue;
    if (typeof content !== "string") continue;

    // DB의 id 형식에 의존하지 않도록 화면용 id는 순서대로 새로 매긴다.
    const entry: Entry = { id: result.length, role, content };
    if (typeof agent === "string" && agent in AGENT_LABELS) {
      entry.agent = agent as AgentId;
    }
    if (typeof created_at === "string") entry.createdAt = created_at;
    // 위임 기록은 어시스턴트 행에만 붙고, 형식이 틀린 항목은 버린다.
    if (role === "assistant") {
      const traces = parseDelegations(delegations);
      if (traces) entry.delegations = traces;
    }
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

/**
 * 이 메시지를 개발 에이전트(데브)가 처리할지 추정한다. 서버의 라우팅 규칙과 같다.
 * #데브 태그가 있거나, 개발방에서 다른 태그 없이 보내면 데브가 답한다.
 */
function goesToDev(content: string, room: RoomId): boolean {
  const text = content.trimStart();
  if (text.startsWith(DEV_TAG)) return true;
  const tagged = TAGS.some((tag) => text.startsWith(tag));
  return !tagged && ROOM_DEFAULT_AGENT[room] === "dev";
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
  // 현재 방. 대화 조회·전송·문맥은 모두 이 방 기준이다.
  const [room, setRoom] = useState<RoomId>(DEFAULT_ROOM);
  // 오늘(한국 시간) 대화. 모델에 보내는 대화 기록은 이 목록(현재 방)에서만 만든다.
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
  // 조회 요청의 순번. 방을 바꾸거나 다시 불러오면 올라가고, 이전 순번의 응답은 버린다.
  const loadSeq = useRef(0);

  /**
   * 현재 방의 오늘 대화를 불러온다.
   * silent면 실패해도 현재 화면을 유지한다(자정 경과로 다시 불러오는 경우).
   */
  const loadToday = useCallback(
    async (isCancelled: () => boolean, silent: boolean) => {
      const seq = ++loadSeq.current;
      // 취소됐거나, 더 최신 조회(방 전환 등)가 시작됐으면 결과를 버린다.
      const stale = () => isCancelled() || seq !== loadSeq.current;
      try {
        const response = await fetch(
          `/api/messages?room=${encodeURIComponent(room)}`,
          { cache: "no-store" },
        );
        if (response.status === 401) {
          if (!stale()) onUnauthorized();
          return;
        }
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.messages)) {
          throw new Error(data?.error ?? `HTTP ${response.status}`);
        }
        if (stale()) return;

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
        if (stale() || silent) return;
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
        if (!stale()) setLoaded(true);
      }
    },
    [onUnauthorized, room],
  );

  // 마운트할 때와 방이 바뀔 때 해당 방의 오늘 대화를 불러온다.
  // loadToday는 내부에서 setState를 호출하므로, 이펙트 본문에서 바로 부르지 않고
  // 마이크로태스크로 미룬다(react-hooks/set-state-in-effect). 취소·순번 검사는 loadToday가 처리한다.
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) return loadToday(() => cancelled, false);
    });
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

  // 숨겨진(display: none) 상태에서는 스크롤 위치가 초기화되므로, 채팅 화면으로 돌아올 때도 맨 아래로 맞춘다.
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

  /** 방을 바꾼다. 이전 방의 화면 상태를 비우고, 새 방의 대화는 loadToday가 불러온다. */
  function switchRoom(next: RoomId) {
    // 응답 대기 중에 방을 바꾸면 응답이 다른 방 화면에 붙으므로 막는다.
    if (next === room || pending) return;
    // 진행 중이던 이전 방의 조회 결과는 버린다.
    loadSeq.current += 1;
    scrollAnchor.current = null;
    nextId.current = 0;
    loadedDay.current = null;
    todayStart.current = null;
    setRoom(next);
    setLoaded(false);
    setEntries([]);
    setOlderEntries([]);
    setHasMore(false);
    setLoadingOlder(false);
    setOlderError(null);
  }

  function selectNav(item: NavItem) {
    if (item.room) switchRoom(item.room);
    setTab(item.tab);
  }

  async function loadOlder() {
    if (loadingOlder || !hasMore) return;
    const cursor = olderEntries[0]?.createdAt ?? todayStart.current;
    if (!cursor) return;

    const seq = loadSeq.current;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const response = await fetch(
        `/api/messages?room=${encodeURIComponent(room)}&before=${encodeURIComponent(cursor)}`,
        { cache: "no-store" },
      );
      if (response.status === 401) return onUnauthorized();
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.messages)) {
        throw new Error(data?.error ?? `HTTP ${response.status}`);
      }
      // 기다리는 사이 방이 바뀌었거나 다시 불러왔다면 결과를 버린다.
      if (seq !== loadSeq.current) return;

      const older = parseRows(data.messages);
      const main = mainRef.current;
      if (main) {
        scrollAnchor.current = { height: main.scrollHeight, top: main.scrollTop };
      }
      setOlderEntries((current) => [...older, ...current]);
      // 다음 커서로 쓸 created_at이 없으면 더 불러올 수 없다.
      setHasMore(data.hasMore === true && older[0]?.createdAt !== undefined);
    } catch {
      if (seq === loadSeq.current) {
        setOlderError("이전 대화를 불러오지 못했어요. 다시 시도해 주세요.");
      }
    } finally {
      if (seq === loadSeq.current) setLoadingOlder(false);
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
    // 문맥은 현재 방에서 불러온 오늘 대화만 보낸다.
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
        body: JSON.stringify({ room, messages: history }),
      });
      if (response.status === 401) return onUnauthorized();

      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.reply) {
        fail(data?.error ?? `요청에 실패했습니다. (${response.status})`);
      } else {
        const reply: Entry = {
          id: nextId.current++,
          role: "assistant",
          content: data.reply,
          agent: data.agent,
        };
        // 위임이 없으면 응답에 delegations가 없다. 형식이 틀린 항목은 버린다.
        const traces = parseDelegations(data.delegations);
        if (traces) reply.delegations = traces;
        setEntries((current) => [...current, reply]);
      }
    } catch {
      // 연결만 끊기고 서버 작업은 끝났을 수 있다.
      fail(
        goesToDev(content, room)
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
        {!mine && entry.delegations && (
          <DelegationTraces traces={entry.delegations} />
        )}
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

  // 채팅 UI는 언마운트하지 않고 숨긴다. 입력 중인 글과 진행 중인 요청이 탭 전환으로 사라지지 않는다.
  const chatHidden = tab !== "chat" ? "hidden" : "";
  const defaultAgentLabel = AGENT_LABELS[ROOM_DEFAULT_AGENT[room]];

  return (
    <div className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="shrink-0 border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="px-4 py-3 text-center">
          <h1 className="text-base font-bold">🥟 만두 오피스 v1</h1>
          <p className="text-xs text-muted">
            {tab === "chat"
              ? `${ROOM_LABELS[room]} · 기본 ${defaultAgentLabel}`
              : "통합 할 일 보드"}
          </p>
        </div>
      </header>

      <nav className="shrink-0 border-b border-border px-4 py-2" aria-label="화면 전환">
        <div
          role="tablist"
          className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-background p-1"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              item.tab === tab && (item.room === undefined || item.room === room);
            // 응답을 기다리는 동안에는 다른 방으로 바꿀 수 없다.
            const disabled =
              item.room !== undefined && item.room !== room && pending;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                onClick={() => selectNav(item)}
                className={`h-10 rounded-lg text-sm active:opacity-60 disabled:opacity-40 ${
                  active
                    ? "bg-accent font-semibold text-white"
                    : "text-muted"
                }`}
              >
                {item.label}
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
            {room === "dev" ? (
              <>
                개발방이에요. 태그 없이 보내면 {defaultAgentLabel}가 답해요.
                <br />
                다른 에이전트는 아래 태그로 불러 주세요.
              </>
            ) : (
              <>
                무엇을 도와드릴까요?
                <br />
                태그 없이 보내면 {defaultAgentLabel}이 답하고, 개발 작업은{" "}
                {ROOM_LABELS.dev}이나 {DEV_TAG} 태그를 이용해 주세요.
              </>
            )}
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
            placeholder={`${defaultAgentLabel}에게 메시지 입력`}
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
