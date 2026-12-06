"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

export interface OfficeShellProps {
  /** 상단 미니 대시보드 바. 높이는 셸이 --dash-h로 고정한다. */
  dashboard: ReactNode;
  /** 좌측(모바일은 위쪽) 오피스룸 맵. 키보드가 올라오면 --map-h-kb 스트립으로 접힌다. */
  map: ReactNode;
  /** 우측(모바일은 아래쪽) 💬 회의실 | ✅ 보드 패널. */
  panel: ReactNode;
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

/** 키보드 해제 판정 지연(ms). 입력창 사이를 오갈 때 맵이 깜빡이지 않게 한다. */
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

function isEditable(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(element.type);
  }
  return element.isContentEditable;
}

/** 좁은 화면의 터치 기기에서만 키보드 접힘을 쓴다. */
function canCollapseForKeyboard(): boolean {
  return (
    !window.matchMedia("(min-width: 1024px)").matches &&
    window.matchMedia("(hover: none) and (pointer: coarse)").matches
  );
}

export default function OfficeShell({
  dashboard,
  map,
  panel,
  className,
}: OfficeShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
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
      if (canCollapseForKeyboard() && isEditable(event.target as Element | null)) {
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

    // 화면이 lg로 넓어지면(iPad 회전 등) 접힘 상태를 초기화한다.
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
  // 높이가 명시되면 inset의 bottom:0은 무시되므로 bottom을 따로 건드릴 필요가 없다.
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
      {/*
        본문 영역: 헤더를 뺀 나머지 높이 전체(flex-1 min-h-0).
        데스크톱은 가로(맵 + 패널), 모바일은 세로(맵 + 패널)로 배치한다.
      */}
      <div className="flex min-h-0 w-full flex-1 flex-col lg:flex-row">
        {/*
          모바일(< lg)만 --map-h 고정 높이를 쓴다(max-lg). 데스크톱은 남은 가로폭(lg:flex-1)과
          본문 전체 높이(lg:h-full lg:min-h-0)를 채운다. lg:min-w-0은 맵 내용이 패널을 밀지 않게 한다.
        */}
        <section
          aria-label="오피스룸 맵"
          className="@container/map relative overflow-hidden border-b border-wall bg-floor transition-[height] duration-200 ease-out motion-reduce:transition-none max-lg:h-[var(--map-h)] max-lg:shrink-0 max-lg:group-data-[kb=true]/shell:h-[var(--map-h-kb)] lg:h-full lg:min-h-0 lg:min-w-0 lg:flex-1 lg:border-b-0"
        >
          {map}
        </section>
        <section
          aria-label="대화와 보드"
          className="min-h-0 flex-1 overflow-hidden bg-surface lg:h-full lg:w-[clamp(380px,40%,480px)] lg:flex-none lg:shrink-0 lg:border-l lg:border-wall"
        >
          {panel}
        </section>
      </div>
    </div>
  );
}
