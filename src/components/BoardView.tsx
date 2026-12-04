"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { TASK_CATEGORIES, type TaskCategory } from "@/lib/chat";
import type { TaskRow } from "@/lib/supabase";

const ALL = "전체";
type Filter = typeof ALL | TaskCategory;
const FILTERS: Filter[] = [ALL, ...TASK_CATEGORIES];

/** 서버가 100자/200자로 다시 검증한다. 여기서는 입력 단계에서만 막는다. */
const TITLE_MAX = 200;
const DUE_MAX = 100;

/** API 응답의 행 중 형식이 맞는 것만 남긴다. */
function parseTasks(rows: unknown): TaskRow[] {
  if (!Array.isArray(rows)) return [];
  const result: TaskRow[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== "number" && typeof r.id !== "string") continue;
    if (typeof r.title !== "string" || typeof r.category !== "string") continue;
    result.push({
      id: r.id,
      category: r.category,
      title: r.title,
      due_date: typeof r.due_date === "string" ? r.due_date : null,
      is_completed: r.is_completed === true,
      created_at: typeof r.created_at === "string" ? r.created_at : undefined,
    });
  }
  return result;
}

/** 서버 정렬과 같은 규칙: 미완료 먼저, 같은 상태 안에서는 최신순. */
function sortTasks(list: TaskRow[]): TaskRow[] {
  return [...list].sort((a, b) => {
    if (a.is_completed !== b.is_completed) return a.is_completed ? 1 : -1;
    return (b.created_at ?? "").localeCompare(a.created_at ?? "");
  });
}

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data: unknown = await response.json().catch(() => null);
  return { response, data: data as Record<string, unknown> | null };
}

function errorOf(data: Record<string, unknown> | null, status: number): string {
  return typeof data?.error === "string"
    ? data.error
    : `요청에 실패했습니다. (${status})`;
}

export interface BoardViewProps {
  onUnauthorized: () => void;
  /**
   * 전체 미완료 개수(필터 무관). 로딩이 성공한 뒤에만 호출한다.
   * 목록이 바뀔 때마다(완료 체크, 추가, 삭제, 재조회) 다시 호출된다.
   */
  onPendingChange?: (count: number) => void;
  /**
   * 값이 바뀌면 로딩 UI 없이 목록을 다시 불러온다.
   * 마운트 때는 기존 조회 1회만 한다.
   */
  refreshKey?: number;
}

export default function BoardView({
  onUnauthorized,
  onPendingChange,
  refreshKey,
}: BoardViewProps) {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>(ALL);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const [category, setCategory] = useState<TaskCategory>(TASK_CATEGORIES[0]);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [adding, setAdding] = useState(false);

  // 최신 콜백/상태를 effect 의존성 없이 읽기 위한 ref들.
  const onUnauthorizedRef = useRef(onUnauthorized);
  const onPendingChangeRef = useRef(onPendingChange);
  const loadedRef = useRef(false);
  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
    onPendingChangeRef.current = onPendingChange;
    loadedRef.current = loaded;
  });

  // 조회 순번. 새 조회가 시작되면 올라가고, 오래된 조용한 재조회 응답은 버린다.
  const fetchSeq = useRef(0);
  // 추가/토글/삭제 요청의 진행 수와 변경 버전. 조용한 재조회가 이들을 덮어쓰지 않게 한다.
  const mutationInflight = useRef(0);
  const mutationVersion = useRef(0);
  const prevRefreshKey = useRef(refreshKey);

  function beginMutation() {
    mutationInflight.current += 1;
    mutationVersion.current += 1;
  }

  function endMutation() {
    mutationInflight.current -= 1;
    mutationVersion.current += 1;
  }

  // 탭에 들어올 때마다(마운트) 최신 목록을 불러온다.
  useEffect(() => {
    let cancelled = false;
    // 진행 중이던 조용한 재조회 응답을 무효로 만든다.
    fetchSeq.current += 1;

    async function load() {
      setLoaded(false);
      setLoadError(null);
      try {
        const { response, data } = await request("/api/tasks");
        if (response.status === 401) {
          if (!cancelled) onUnauthorized();
          return;
        }
        if (!response.ok || !Array.isArray(data?.tasks)) {
          throw new Error(errorOf(data, response.status));
        }
        if (!cancelled) setTasks(sortTasks(parseTasks(data.tasks)));
      } catch (e) {
        if (!cancelled) {
          setLoadError(
            e instanceof TypeError
              ? "네트워크 연결을 확인해 주세요."
              : e instanceof Error
                ? e.message
                : "할 일을 불러오지 못했습니다.",
          );
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [onUnauthorized, reloadKey]);

  // refreshKey가 바뀌면 로딩 UI 없이 조용히 다시 불러온다. 첫 마운트에서는 아무것도 하지 않는다.
  useEffect(() => {
    if (prevRefreshKey.current === refreshKey) return;
    prevRefreshKey.current = refreshKey;

    // 초기 로딩 중이면 그 응답이 곧 최신 목록이다.
    if (!loadedRef.current) return;
    // 추가/토글/삭제가 진행 중이면 덮어쓰지 않도록 건너뛴다.
    if (mutationInflight.current > 0) return;

    let cancelled = false;
    const seq = (fetchSeq.current += 1);
    const version = mutationVersion.current;
    const isStale = () =>
      cancelled ||
      seq !== fetchSeq.current ||
      version !== mutationVersion.current;

    async function refresh() {
      try {
        const { response, data } = await request("/api/tasks");
        if (isStale()) return;
        if (response.status === 401) {
          onUnauthorizedRef.current();
          return;
        }
        // 실패하면 기존 목록을 그대로 둔다.
        if (!response.ok || !Array.isArray(data?.tasks)) return;
        setTasks(sortTasks(parseTasks(data.tasks)));
        setLoadError(null);
      } catch {
        // 조용한 재조회라 오류를 표시하지 않는다.
      }
    }

    refresh();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  // 로딩이 성공한 뒤, 전체 미완료 개수를 부모에게 알린다(필터와 무관).
  useEffect(() => {
    if (!loaded || loadError) return;
    onPendingChangeRef.current?.(tasks.filter((t) => !t.is_completed).length);
  }, [tasks, loaded, loadError]);

  function markBusy(key: string, on: boolean) {
    setBusy((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function selectFilter(next: Filter) {
    setFilter(next);
    // 특정 카테고리를 보고 있으면 추가 폼도 같은 카테고리로 맞춘다.
    if (next !== ALL) setCategory(next);
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || adding) return;

    setAdding(true);
    setError(null);
    beginMutation();
    try {
      const dueDate = due.trim();
      const { response, data } = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          title: trimmed,
          ...(dueDate ? { due_date: dueDate } : {}),
        }),
      });
      if (response.status === 401) return onUnauthorized();

      const created = parseTasks([data?.task])[0];
      if (!response.ok || !created) {
        setError(errorOf(data, response.status));
        return;
      }
      setTasks((current) => sortTasks([created, ...current]));
      setTitle("");
      setDue("");
      // 필터 때문에 방금 추가한 항목이 안 보이는 일을 막는다.
      if (filter !== ALL) setFilter(category);
    } catch {
      setError("네트워크 연결을 확인해 주세요. 추가되지 않았을 수 있어요.");
    } finally {
      endMutation();
      setAdding(false);
    }
  }

  async function handleToggle(task: TaskRow) {
    const key = String(task.id);
    if (busy.has(key)) return;

    markBusy(key, true);
    setError(null);
    beginMutation();
    try {
      const { response, data } = await request("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: task.id, is_completed: !task.is_completed }),
      });
      if (response.status === 401) return onUnauthorized();

      const updated = parseTasks([data?.task])[0];
      if (!response.ok || !updated) {
        setError(errorOf(data, response.status));
        return;
      }
      setTasks((current) =>
        sortTasks(current.map((t) => (String(t.id) === key ? updated : t))),
      );
    } catch {
      setError("네트워크 연결을 확인해 주세요. 상태가 바뀌지 않았을 수 있어요.");
    } finally {
      endMutation();
      markBusy(key, false);
    }
  }

  async function handleDelete(task: TaskRow) {
    const key = String(task.id);
    if (busy.has(key)) return;
    if (!window.confirm(`"${task.title}" 항목을 삭제할까요?`)) return;

    markBusy(key, true);
    setError(null);
    beginMutation();
    try {
      const { response, data } = await request(
        `/api/tasks?id=${encodeURIComponent(key)}`,
        { method: "DELETE" },
      );
      if (response.status === 401) return onUnauthorized();

      // 이미 없는 항목(404)은 화면에서도 치운다.
      if (!response.ok && response.status !== 404) {
        setError(errorOf(data, response.status));
        return;
      }
      setTasks((current) => current.filter((t) => String(t.id) !== key));
    } catch {
      setError("네트워크 연결을 확인해 주세요. 삭제되지 않았을 수 있어요.");
    } finally {
      endMutation();
      markBusy(key, false);
    }
  }

  const visible =
    filter === ALL ? tasks : tasks.filter((t) => t.category === filter);
  const remaining = visible.filter((t) => !t.is_completed).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 카테고리 필터: 칩이 많아도 줄바꿈 없이 가로로 스크롤한다. */}
      <div
        role="group"
        aria-label="카테고리 필터"
        className="flex shrink-0 gap-2 overflow-x-auto overscroll-x-contain px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {FILTERS.map((name) => {
          const active = filter === name;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              onClick={() => selectFilter(name)}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap active:opacity-60 ${
                active
                  ? "border-accent bg-accent text-white"
                  : "border-border bg-surface"
              }`}
            >
              {name}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* 직접 추가 폼. 입력창은 16px(text-base) 이상이어야 iOS Safari가 확대하지 않는다. */}
        <form
          onSubmit={handleAdd}
          className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3"
        >
          <div className="flex gap-2">
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value as TaskCategory)}
              aria-label="카테고리"
              className="h-11 shrink-0 rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-accent"
            >
              {TASK_CATEGORIES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={TITLE_MAX}
              placeholder="할 일 제목"
              aria-label="할 일 제목"
              enterKeyHint="done"
              className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-accent"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={due}
              onChange={(event) => setDue(event.target.value)}
              maxLength={DUE_MAX}
              placeholder="기한/메모 (선택, 예: 2025-07-01)"
              aria-label="기한 또는 메모"
              enterKeyHint="done"
              className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!title.trim() || adding || !loaded}
              className="h-11 shrink-0 rounded-xl bg-accent px-4 font-semibold text-white disabled:opacity-40"
            >
              {adding ? "추가 중…" : "추가"}
            </button>
          </div>
        </form>

        {error && (
          <p role="alert" className="mt-3 text-sm text-red-500">
            {error}
          </p>
        )}

        {!loaded && (
          <p className="mt-12 text-center text-sm text-muted">
            할 일을 불러오는 중…
          </p>
        )}

        {loaded && loadError && (
          <div className="mt-12 text-center text-sm">
            <p className="text-red-500">{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="mt-3 rounded-full border border-border bg-surface px-4 py-1.5 active:opacity-60"
            >
              다시 불러오기
            </button>
          </div>
        )}

        {loaded && !loadError && (
          <>
            <p className="mt-4 mb-2 text-xs text-muted">
              {filter === ALL ? "전체" : filter} · 남은 일 {remaining}개 / 총{" "}
              {visible.length}개
            </p>

            {visible.length === 0 ? (
              <p className="mt-10 text-center text-sm leading-6 text-muted">
                등록된 할 일이 없어요.
                <br />
                위 폼이나 회의실에서 &quot;할 일로 등록해 줘&quot;라고 해 보세요.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {visible.map((task) => {
                  const key = String(task.id);
                  const isBusy = busy.has(key);
                  return (
                    <li
                      key={key}
                      className={`flex items-center gap-1 rounded-2xl border border-border bg-surface pr-1 ${
                        task.is_completed ? "opacity-50" : ""
                      } ${isBusy ? "pointer-events-none opacity-60" : ""}`}
                    >
                      {/* 체크박스 주변까지 터치 영역(44px)으로 잡는다. */}
                      <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          checked={task.is_completed}
                          onChange={() => handleToggle(task)}
                          disabled={isBusy}
                          aria-label={`${task.title} 완료`}
                          className="size-5 accent-accent"
                        />
                      </label>
                      <div className="min-w-0 flex-1 py-2">
                        <p
                          className={`text-[15px] leading-6 [overflow-wrap:anywhere] ${
                            task.is_completed ? "line-through" : ""
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                          <span className="rounded-full border border-border px-2 py-0.5">
                            {task.category}
                          </span>
                          {task.due_date && (
                            <span className="[overflow-wrap:anywhere]">
                              📅 {task.due_date}
                            </span>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDelete(task)}
                        disabled={isBusy}
                        aria-label={`${task.title} 삭제`}
                        className="flex size-11 shrink-0 items-center justify-center rounded-xl text-lg text-muted active:opacity-60 disabled:opacity-40"
                      >
                        🗑️
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
