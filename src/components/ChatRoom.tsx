"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AttachmentBadges, AttachmentTray } from "@/components/AttachmentTray";
import BoardView from "@/components/BoardView";
import DelegationTraces from "@/components/DelegationTrace";
import Linkified from "@/components/Linkified";
import OfficeDashboardBar from "@/components/OfficeDashboardBar";
import OfficeMap, { type AgentPresence } from "@/components/OfficeMap";
import OfficePanel, { type PanelTab } from "@/components/OfficePanel";
import OfficeShell from "@/components/OfficeShell";
import {
  AGENT_LABELS,
  DEFAULT_ROOM,
  DEV_TAG,
  DUBU_TAG,
  HODU_TAG,
  KANU_TAG,
  MANDU_TAG,
  MERRY_TAG,
  PIXIE_TAG,
  ROOM_DEFAULT_AGENT,
  ROOM_LABELS,
  TAGS,
  UYU_TAG,
  kstDay,
  type AgentId,
  type ChatMessage,
  type DelegationTrace,
  type RoomId,
} from "@/lib/chat";
import {
  ATTACHMENT_ACCEPT,
  checkSelection,
  parseAttachmentBadges,
  pickPastedImages,
  readFileAsBase64,
  resolveSendContent,
  toRawAttachments,
  type AttachmentBadge,
  type PendingAttachment,
} from "@/lib/client-attachments";
import { parseDelegations } from "@/lib/delegation";

interface Entry extends ChatMessage {
  /** 사용자 메시지에 첨부한 파일(이름·종류). 화면 표시에만 쓰고 대화 기록으로는 보내지 않는다. */
  attachments?: AttachmentBadge[];
  id: number;
  agent?: AgentId;
  /** DB의 created_at 원문. '이전 대화 보기'의 커서와 날짜 구분선에 쓴다. */
  createdAt?: string;
  /** 실패한 요청과 오류 안내는 다음 요청의 대화 기록에서 제외한다. */
  failed?: boolean;
  /** 만두가 하위 에이전트에게 위임한 과정. 화면 표시에만 쓰고 모델에는 보내지 않는다. */
  delegations?: DelegationTrace[];
}

/** 위임이 있는 응답 뒤에 회의실 연출을 유지하는 시간(ms) */
const MEETING_DURATION_MS = 5_000;

/**
 * 메시지 시작 태그와 에이전트의 대응. 서버(src/app/api/chat/route.ts)의 TAG_AGENTS와 같은 순서·규칙이다.
 * 서버 쪽 상수가 export되어 있지 않아 이 파일에 복제했다. 서버 라우팅을 바꾸면 함께 고쳐야 한다.
 */
const TAG_AGENTS: ReadonlyArray<readonly [string, AgentId]> = [
  [DEV_TAG, "dev"],
  [PIXIE_TAG, "pixie"],
  [MANDU_TAG, "mandu"],
  [MERRY_TAG, "merry"],
  [KANU_TAG, "kanu"],
  [DUBU_TAG, "dubu"],
  [HODU_TAG, "hodu"],
  [UYU_TAG, "uyu"],
];

/**
 * 전송 시점에 응답할 에이전트를 추정한다. 서버의 resolveAgent와 같은 규칙이다.
 * (trimStart 후 태그로 시작하면 그 에이전트, 없으면 방의 기본 에이전트)
 * 서버가 실제로 어떻게 라우팅했는지는 응답이 와야 알 수 있는 추정치다.
 */
export function resolveTargetAgent(input: string, room: RoomId): AgentId {
  const text = input.trimStart();
  for (const [tag, agent] of TAG_AGENTS) {
    if (text.startsWith(tag)) return agent;
  }
  return ROOM_DEFAULT_AGENT[room];
}

export interface PresenceSource {
  /** 응답을 기다리는 중인 에이전트(추정) */
  pendingAgent: AgentId | null;
  /** 마지막 요청이 실패한 에이전트 */
  errorAgent: AgentId | null;
  /** 회의실에 나타낼 에이전트 */
  meeting: AgentId[];
}

/**
 * 맵과 대시보드에 넘길 presence를 만든다.
 * 뒤에 오는 규칙이 앞의 값을 덮어쓴다: meeting -> error -> busy.
 */
export function buildPresence({
  pendingAgent,
  errorAgent,
  meeting,
}: PresenceSource): Partial<Record<AgentId, AgentPresence>> {
  const presence: Partial<Record<AgentId, AgentPresence>> = {};
  for (const id of meeting) {
    presence[id] = { status: "idle", inMeeting: true };
  }
  if (errorAgent) {
    presence[errorAgent] = { status: "error", bubble: "응답 실패" };
  }
  if (pendingAgent) {
    presence[pendingAgent] = { status: "busy", bubble: "응답 중…" };
  }
  return presence;
}

/** 서버 응답의 agent 값이 알려진 에이전트인지 확인한다. */
function isAgentId(value: unknown): value is AgentId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(AGENT_LABELS, value)
  );
}

/** /api/messages 응답의 행을 화면용 항목으로 바꾼다. 형식이 맞지 않는 행은 버린다. */
function parseRows(rows: unknown[]): Entry[] {
  const result: Entry[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { role, content, agent, created_at, delegations, attachments_meta } = row as Record<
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
    // 첨부 메타데이터는 사용자 행에만 붙는다.
    if (role === "user") {
      const badges = parseAttachmentBadges(attachments_meta);
      if (badges) entry.attachments = badges;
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
  const [tab, setTab] = useState<PanelTab>("chat");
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
  // 보드의 전체 미완료 개수. BoardView가 첫 로딩을 마치기 전에는 null이다.
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  // 값이 바뀌면 BoardView가 목록을 조용히 다시 불러온다.
  const [boardKey, setBoardKey] = useState(0);
  // 응답을 기다리는 중인 에이전트(전송 시점 추정), 마지막 요청이 실패한 에이전트, 회의실에 나타낼 에이전트.
  const [pendingAgent, setPendingAgent] = useState<AgentId | null>(null);
  const [errorAgent, setErrorAgent] = useState<AgentId | null>(null);
  const [meeting, setMeeting] = useState<AgentId[]>([]);
  // 입력창 위에 대기 중인 첨부, 파일을 읽는 중인지, 첨부 안내 문구, 드래그 중인지
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [readingFiles, setReadingFiles] = useState(false);
  const [attachNotices, setAttachNotices] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentSeq = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);
  // 회의실 연출을 끝내는 타이머
  const meetingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 서버가 알려 준 '오늘' 날짜와 0시 시각. 자정 경과 확인과 이전 대화 커서에 쓴다.
  const loadedDay = useRef<string | null>(null);
  const todayStart = useRef<string | null>(null);
  // 이전 대화를 위쪽에 붙일 때 보던 위치를 유지하기 위한 값
  const scrollAnchor = useRef<{ height: number; top: number } | null>(null);
  // 조회 요청의 순번. 방을 바꾸거나 다시 불러오면 올라가고, 이전 순번의 응답은 버린다.
  const loadSeq = useRef(0);

  const presence = useMemo(
    () => buildPresence({ pendingAgent, errorAgent, meeting }),
    [pendingAgent, errorAgent, meeting],
  );

  // 언마운트할 때 회의실 타이머를 정리한다.
  useEffect(() => {
    return () => {
      if (meetingTimer.current !== null) {
        clearTimeout(meetingTimer.current);
        meetingTimer.current = null;
      }
    };
  }, []);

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

  /** 회의실 연출을 즉시 끝낸다. */
  function clearMeeting() {
    if (meetingTimer.current !== null) {
      clearTimeout(meetingTimer.current);
      meetingTimer.current = null;
    }
    setMeeting((current) => (current.length > 0 ? [] : current));
  }

  /** 회의실 연출을 시작하고, 일정 시간 뒤 자동으로 끝낸다. */
  function showMeeting(members: AgentId[]) {
    if (meetingTimer.current !== null) clearTimeout(meetingTimer.current);
    setMeeting(members);
    meetingTimer.current = setTimeout(() => {
      meetingTimer.current = null;
      setMeeting([]);
    }, MEETING_DURATION_MS);
  }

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
    // 이전 방의 오류·회의 표시는 이 방과 무관하다.
    setErrorAgent(null);
    clearMeeting();
  }

  /**
   * 패널 탭을 바꾼다. 보드로 갈 때는 숨겨질 채팅 입력창의 포커스를 풀고(키보드 상태가 남지 않게),
   * 보드 목록을 최신으로 다시 불러온다.
   */
  function changeTab(next: PanelTab) {
    if (next === "board") {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
      setBoardKey((key) => key + 1);
    }
    setTab(next);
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

  /**
   * 입력창 앞에 태그를 넣는다. 이미 붙어 있는 태그는 교체한다.
   * focus: false면 입력창에 포커스를 주지 않는다(맵 캐릭터 탭이 키보드를 띄우지 않게).
   */
  function insertTag(tag: string, options: { focus?: boolean } = {}) {
    const { focus = true } = options;
    setInput((current) => {
      const existing = TAGS.find((t) => current.startsWith(t));
      const rest = existing ? current.slice(existing.length) : current;
      return `${tag} ${rest.trimStart()}`;
    });
    if (focus) inputRef.current?.focus();
  }

  /** 맵 캐릭터와 대시보드 배지를 탭했을 때. 채팅으로 돌아와 태그만 넣고, 키보드는 띄우지 않는다. */
  function handleSelectAgent(tag: string) {
    if (tab !== "chat") setTab("chat");
    insertTag(tag, { focus: false });
  }

  /**
   * 고른·붙여넣은·끌어다 놓은 파일을 한도 안에서 받아 base64로 읽고 대기 목록에 넣는다.
   * 읽는 동안에는 새 파일을 받지 않는다(한도 계산이 어긋나지 않게).
   */
  async function addFiles(files: File[]) {
    if (files.length === 0) return;
    if (readingFiles) {
      setAttachNotices(["파일을 읽는 중이에요. 잠시 후 다시 시도해 주세요."]);
      return;
    }
    const { accepted, errors } = checkSelection(attachments, files);
    setAttachNotices(errors);
    if (accepted.length === 0) return;

    setReadingFiles(true);
    try {
      const results = await Promise.allSettled(
        accepted.map(async ({ file, mime, kind }) => ({
          id: attachmentSeq.current++,
          name: file.name || `붙여넣은 이미지.${mime.split("/")[1]}`,
          mime,
          kind,
          size: file.size,
          data: await readFileAsBase64(file),
        })),
      );
      const read: PendingAttachment[] = [];
      const failed: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") read.push(result.value);
        else failed.push(`"${accepted[index].file.name}" 파일을 읽지 못했어요.`);
      });
      setAttachments((current) => [...current, ...read]);
      if (failed.length > 0) setAttachNotices((current) => [...current, ...failed]);
    } finally {
      setReadingFiles(false);
    }
  }

  function removeAttachment(id: number) {
    setAttachments((current) => current.filter((item) => item.id !== id));
    setAttachNotices([]);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const { clipboardData } = event;
    const images = pickPastedImages(
      Array.from(clipboardData.files),
      clipboardData.getData("text/plain").length > 0,
    );
    if (images.length === 0) return; // 일반 텍스트 붙여넣기
    event.preventDefault();
    addFiles(images);
  }

  function hasDraggedFiles(event: DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    // 자식 요소로 옮겨 갈 때도 dragleave가 오므로, 영역 밖으로 나갈 때만 해제한다.
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }

  async function send() {
    const sending = attachments;
    // 텍스트 없이 첨부만 있으면 기본 문구로 보낸다.
    const content = resolveSendContent(input, sending.length);
    if (!content || pending || !loaded || readingFiles) return;

    // 서버 라우팅과 같은 규칙으로 추정한 응답 에이전트. 맵에서 busy로 보여 준다.
    const target = resolveTargetAgent(content, room);

    const userEntry: Entry = { id: nextId.current++, role: "user", content };
    if (sending.length > 0) {
      userEntry.attachments = sending.map(({ name, kind }) => ({ name, kind }));
    }
    // 문맥은 현재 방에서 불러온 오늘 대화만 보낸다. 첨부는 이번 메시지 것만 따로 보낸다.
    const history = [...entries.filter((e) => !e.failed), userEntry].map(
      ({ role, content }) => ({ role, content }),
    );
    setEntries((current) => [...current, userEntry]);
    setInput("");
    setAttachments([]);
    setAttachNotices([]);
    setPending(true);
    setPendingAgent(target);
    setErrorAgent(null);
    clearMeeting();

    const fail = (message: string) => {
      setErrorAgent(target);
      // 보낸 첨부를 다시 보낼 수 있게 대기 목록으로 되돌린다. (그사이 새로 고른 첨부가 있으면 그대로 둔다)
      if (sending.length > 0) {
        setAttachments((current) => (current.length > 0 ? current : sending));
      }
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
    };

    // 401이면 ChatRoom이 통째로 언마운트되므로 보드를 다시 불러올 필요가 없다.
    let unauthorized = false;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room,
          messages: history,
          ...(sending.length > 0 && { attachments: toRawAttachments(sending) }),
        }),
      });
      if (response.status === 401) {
        unauthorized = true;
        return onUnauthorized();
      }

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

        // 위임이 있었다면 응답한 에이전트와 위임받은 에이전트가 잠깐 회의실에 모인다.
        if (traces && traces.length > 0) {
          const members: AgentId[] = [];
          if (isAgentId(data.agent)) members.push(data.agent);
          for (const trace of traces) {
            if (!members.includes(trace.agent)) members.push(trace.agent);
          }
          showMeeting(members);
        }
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
      setPendingAgent(null);
      // 응답이 끝났으니 위임된 add_task 등이 반영된 보드를 조용히 다시 불러온다.
      if (!unauthorized) setBoardKey((key) => key + 1);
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
        {mine && entry.attachments && <AttachmentBadges items={entry.attachments} />}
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

  const defaultAgentLabel = AGENT_LABELS[ROOM_DEFAULT_AGENT[room]];

  // 채팅과 보드는 OfficePanel이 언마운트하지 않고 숨긴다. 입력 중인 글과 진행 중인 요청이 탭 전환으로 사라지지 않는다.
  return (
    <OfficeShell
      dashboard={
        <>
          <h1 className="sr-only">만두 오피스</h1>
          <OfficeDashboardBar
            pendingTaskCount={pendingCount ?? 0}
            presence={presence}
            onClickTasks={() => changeTab("board")}
            onSelectAgent={handleSelectAgent}
          />
        </>
      }
      map={<OfficeMap presence={presence} onSelectAgent={handleSelectAgent} />}
      panel={
        <OfficePanel
          tab={tab}
          onChangeTab={changeTab}
          room={room}
          onChangeRoom={switchRoom}
          roomDisabled={pending}
          chat={
            <>
              <main
                ref={mainRef}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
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
                {pending && (
                  <p className="mt-3 text-sm text-muted">답변을 작성 중…</p>
                )}
                <div ref={bottomRef} />
              </main>

              <footer
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`relative shrink-0 border-t border-border px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] group-data-[kb=true]/shell:pb-3 ${
                  dragging ? "bg-accent/5" : ""
                }`}
              >
                {dragging && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-background/80 text-sm font-medium text-accent"
                  >
                    여기에 놓으면 첨부돼요
                  </div>
                )}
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
                <AttachmentTray
                  items={attachments}
                  reading={readingFiles}
                  notices={attachNotices}
                  onRemove={removeAttachment}
                  onDismissNotices={() => setAttachNotices([])}
                />
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    send();
                  }}
                  className="flex items-end gap-2"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ATTACHMENT_ACCEPT}
                    multiple
                    hidden
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      // 같은 파일을 다시 고를 수 있도록 값을 비운다.
                      event.target.value = "";
                      addFiles(files);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={readingFiles}
                    aria-label="파일 첨부"
                    title="파일 첨부 (이미지, txt·md·csv·json, docx)"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-border bg-surface text-2xl leading-none text-muted active:opacity-60 disabled:opacity-40"
                  >
                    +
                  </button>
                  {/* 16px 미만이면 iOS Safari가 포커스할 때 화면을 확대한다. */}
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    rows={1}
                    placeholder={`${defaultAgentLabel}에게 메시지 입력`}
                    aria-label="메시지 입력"
                    className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-border bg-surface px-4 py-2.5 text-base leading-6 outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    disabled={
                      (!input.trim() && attachments.length === 0) ||
                      pending ||
                      !loaded ||
                      readingFiles
                    }
                    className="h-11 shrink-0 rounded-2xl bg-accent px-4 font-semibold text-white disabled:opacity-40"
                  >
                    전송
                  </button>
                </form>
              </footer>
            </>
          }
          board={
            <BoardView
              onUnauthorized={onUnauthorized}
              onPendingChange={setPendingCount}
              refreshKey={boardKey}
            />
          }
        />
      }
    />
  );
}
