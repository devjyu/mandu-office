"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

/** 모바일에서 한 번에 하나만 보이는 영역. 데스크톱(lg 이상)은 셋을 나란히 보여 준다. */
export type MobileTab = "checks" | "map" | "chat";

export const MOBILE_TABS = ["checks", "map", "chat"] as const satisfies readonly MobileTab[];

const MOBILE_TAB_LABEL: Record<MobileTab, { emoji: string; name: string }> = {
  checks: { emoji: "✅", name: "오늘 체크" },
  map: { emoji: "🗺️", name: "오피스" },
  chat: { emoji: "💬", name: "대화" },
};

export interface OfficeShellProps {
  /** 상단 헤더(날짜, 크레딧, 상태). 높이는 셸이 --dash-h로 고정한다. */
  dashboard: ReactNode;
  /** 왼쪽: 오늘 체크(할 일 보드) */
  checks: ReactNode;
  /** 가운데: 오피스 맵 */
  map: ReactNode;
  /** 오른쪽: 방 목록과 대화 */
  chat: ReactNode;
  /** 모바일에서 보이는 영역 */
  mobileTab: MobileTab;
  onMobileTabChange: (tab: MobileTab) => void;
  /** 모바일 탭에 붙일 숫자 배지(0이면 숨김) */
  mobileBadges?: Partial<Record<MobileTab, number>>;
  className?: string;
}

/** 포커스해도 가상 키보드가 뜨지 않는 input 타입 */
const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "range",
  "reset",
  "image",
  "file",
  "color",
]);

/** 키보드 해제 판정 지연(ms). 입력창 사이를 오갈 때 깜빡이지 않게 한다. */
const FOCUS_OUT_DELAY_MS = 80;

/** 기본(데스크톱 포함, 키보드 닫힘) 셸 높이. 키보드가 열린 동안만 visualViewport 높이로 덮어쓴다. */
const SHELL_HEIGHT = "100dvh";

/**
 * 셸은 항상 뷰포트에 고정한다. 바깥 래퍼나 콘텐츠(채팅 내역) 높이에 영향받지 않도록
 * 클래스가 아닌 인라인 style로 지정한다. (dvh 미지원 브라우저는 height가 무시되고 inset: 0이 채운다.)
 */
const SHELL_STYLE: CSSProperties = {
  position: "fixed",
  inset: 0,
  width: "100vw",
  height: SHELL_HEIGHT,
};

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-accent";

function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(element.type);
  }
  return element.isContentEditable;
}

/** 좁은 화면의 터치 기기에서만 키보드 상태를 추적한다. */
function tracksKeyboard(): boolean {
  return (
    !window.matchMedia("(min-width: 1024px)").matches &&
    window.matchMedia("(hover: none) and (pointer: coarse)").matches
  );
}

/**
 * 탭 바에서 키를 눌렀을 때 이동할 탭. ArrowLeft / ArrowRight는 양 끝에서 순환하고,
 * Home / End는 처음 / 끝으로 간다. 처리하지 않는 키는 null.
 */
export function getNextMobileTab(current: MobileTab, key: string): MobileTab | null {
  const last = MOBILE_TABS.length - 1;
  const index = MOBILE_TABS.indexOf(current);
  switch (key) {
    case "ArrowLeft":
      return MOBILE_TABS[index <= 0 ? last : index - 1];
    case "ArrowRight":
      return MOBILE_TABS[index >= last ? 0 : index + 1];
    case "Home":
      return MOBILE_TABS[0];
    case "End":
      return MOBILE_TABS[last];
    default:
      return null;
  }
}

/**
 * 화면 틀.
 * - 데스크톱(lg 이상): 헤더 아래에 오늘 체크(왼쪽) · 오피스 맵(가운데) · 대화(오른쪽)를 나란히 둔다.
 * - 모바일: 헤더와 탭 바(오늘 체크 · 오피스 · 대화) 아래에 고른 영역 하나만 보인다.
 * 세 영역은 항상 마운트해 두고 숨기기만 한다. 입력 중인 글과 진행 중인 요청이 탭 전환으로 사라지지 않는다.
 */
export default function OfficeShell({
  dashboard,
  checks,
  map,
  chat,
  mobileTab,
  onMobileTabChange,
  mobileBadges,
  className,
}: OfficeShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<MobileTab, HTMLButtonElement | null>>>({});
  const [isKb, setIsKb] = useState(false);

  // 입력창 포커스로 키보드 상태(data-kb)를 추적한다.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      clearTimer();
      if (tracksKeyboard() && isEditable(event.target as Element | null)) {
        setIsKb(true);
      }
    };

    const onFocusOut = () => {
      clearTimer();
      timer = setTimeout(() => {
        timer = undefined;
        if (!isEditable(document.activeElement)) setIsKb(false);
      }, FOCUS_OUT_DELAY_MS);
    };

    // 화면이 lg로 넓어지면(iPad 회전 등) 키보드 상태를 초기화한다.
    const desktopQuery = window.matchMedia("(min-width: 1024px)");
    const onViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        clearTimer();
        setIsKb(false);
      }
    };

    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("focusout", onFocusOut);
    desktopQuery.addEventListener("change", onViewportChange);
    return () => {
      clearTimer();
      root.removeEventListener("focusin", onFocusIn);
      root.removeEventListener("focusout", onFocusOut);
      desktopQuery.removeEventListener("change", onViewportChange);
    };
  }, []);

  // 키보드가 올라와 있는 동안만 visualViewport 높이로 셸 높이를 덮어쓴다.
  useEffect(() => {
    if (!isKb) return;
    const root = rootRef.current;
    const viewport = window.visualViewport;
    if (!root || !viewport) return;

    const sync = () => {
      root.style.setProperty("--app-h", `${viewport.height}px`);
      root.style.height = `${viewport.height}px`;
      window.scrollTo(0, 0);
    };

    sync();
    viewport.addEventListener("resize", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      root.style.removeProperty("--app-h");
      // React는 변하지 않은 style prop을 다시 쓰지 않으므로 기본 높이로 직접 되돌린다.
      root.style.height = SHELL_HEIGHT;
    };
  }, [isKb]);

  /** 탭을 바꾼다. 숨겨질 영역 안의 포커스(입력창 등)는 풀어서 키보드 상태가 남지 않게 한다. */
  const selectTab = (next: MobileTab) => {
    if (next === mobileTab) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && isEditable(active)) active.blur();
    onMobileTabChange(next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = getNextMobileTab(mobileTab, event.key);
    if (next === null) return;
    event.preventDefault();
    selectTab(next);
    tabRefs.current[next]?.focus();
  };

  /** 모바일에서는 고른 영역만, 데스크톱에서는 모두 보인다. */
  const visibility = (tab: MobileTab) => (tab === mobileTab ? "flex" : "hidden lg:flex");

  return (
    <div
      ref={rootRef}
      data-kb={isKb ? "true" : "false"}
      style={SHELL_STYLE}
      className={`group/shell flex flex-col overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]${className ? ` ${className}` : ""}`}
    >
      <header className="h-[calc(var(--dash-h)+env(safe-area-inset-top))] shrink-0 border-b border-wall bg-surface pt-[env(safe-area-inset-top)]">
        {dashboard}
      </header>

      {/* 모바일 탭 바. 키보드가 올라와 있으면 대화 공간을 위해 숨긴다. */}
      <div
        role="tablist"
        aria-label="화면 전환"
        className="flex h-11 shrink-0 border-b border-wall bg-surface group-data-[kb=true]/shell:hidden lg:hidden"
      >
        {MOBILE_TABS.map((id) => {
          const active = id === mobileTab;
          const { emoji, name } = MOBILE_TAB_LABEL[id];
          const badge = mobileBadges?.[id] ?? 0;
          return (
            <button
              key={id}
              ref={(node) => {
                tabRefs.current[id] = node;
              }}
              type="button"
              role="tab"
              id={`shell-tab-${id}`}
              aria-selected={active}
              aria-controls={`shell-panel-${id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => selectTab(id)}
              onKeyDown={handleTabKeyDown}
              className={`relative flex h-11 flex-1 touch-manipulation items-center justify-center gap-1.5 text-[14px] font-semibold transition-colors duration-150 [-webkit-tap-highlight-color:transparent] active:bg-floor motion-reduce:transition-none focus-visible:-outline-offset-2 ${FOCUS_RING} ${
                active
                  ? "text-foreground after:absolute after:inset-x-6 after:bottom-0 after:h-[3px] after:rounded-t-full after:bg-accent"
                  : "text-muted"
              }`}
            >
              <span aria-hidden="true">{emoji}</span>
              {name}
              {badge > 0 && (
                <span className="min-w-5 rounded-full bg-accent px-1.5 text-[11px] leading-5 text-white tabular-nums">
                  {badge > 99 ? "99+" : badge}
                  <span className="sr-only">건</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 w-full flex-1 flex-col lg:flex-row">
        <section
          id="shell-panel-checks"
          role="tabpanel"
          aria-labelledby="shell-tab-checks"
          aria-label="오늘 체크"
          className={`${visibility("checks")} min-h-0 flex-1 flex-col bg-surface lg:w-[clamp(280px,24%,340px)] lg:flex-none lg:border-r lg:border-wall`}
        >
          {checks}
        </section>
        <section
          id="shell-panel-map"
          role="tabpanel"
          aria-labelledby="shell-tab-map"
          aria-label="오피스 맵"
          className={`${visibility("map")} @container/map relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-floor`}
        >
          {map}
        </section>
        <section
          id="shell-panel-chat"
          role="tabpanel"
          aria-labelledby="shell-tab-chat"
          aria-label="대화"
          className={`${visibility("chat")} min-h-0 flex-1 flex-col overflow-hidden bg-surface lg:w-[clamp(360px,34%,480px)] lg:flex-none lg:border-l lg:border-wall`}
        >
          {chat}
        </section>
      </div>
    </div>
  );
}
