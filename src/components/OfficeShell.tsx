"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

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

  // 키보드가 올라와 있는 동안만 visualViewport 높이로 셸 높이를 제어한다.
  // 기본 상태(데스크톱 포함)는 fixed inset-0이 화면 끝까지 채운다.
  useEffect(() => {
    if (!isKb) return;
    const root = rootRef.current;
    const viewport = window.visualViewport;
    if (!root || !viewport) return;

    const sync = () => {
      root.style.setProperty("--app-h", `${viewport.height}px`);
      // inset-0의 bottom:0 대신 visualViewport 높이를 쓴다.
      root.style.bottom = "auto";
      root.style.height = `${viewport.height}px`;
      window.scrollTo(0, 0);
    };

    sync();
    viewport.addEventListener("resize", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      root.style.removeProperty("--app-h");
      root.style.removeProperty("height");
      root.style.removeProperty("bottom");
    };
  }, [isKb]);

  return (
    <div
      ref={rootRef}
      data-kb={isKb ? "true" : "false"}
      className={`group/shell fixed inset-0 grid w-full grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] lg:grid-cols-[minmax(0,1fr)_clamp(380px,40%,480px)] lg:grid-rows-[auto_minmax(0,1fr)]${className ? ` ${className}` : ""}`}
    >
      <header className="h-[calc(var(--dash-h)+env(safe-area-inset-top))] border-b border-wall bg-surface pt-[env(safe-area-inset-top)] lg:col-span-2">
        {dashboard}
      </header>
      {/*
        모바일(< lg)만 --map-h 고정 높이를 쓴다(max-lg). 데스크톱에는 높이 규칙이 없고
        그리드 셀(minmax(0,1fr) 행) 전체를 lg:h-full로 채운다.
      */}
      <section
        aria-label="오피스룸 맵"
        className="@container/map relative overflow-hidden border-b border-wall bg-floor transition-[height] duration-200 ease-out motion-reduce:transition-none max-lg:h-[var(--map-h)] max-lg:group-data-[kb=true]/shell:h-[var(--map-h-kb)] lg:h-full lg:min-h-0 lg:border-b-0"
      >
        {map}
      </section>
      <section
        aria-label="대화와 보드"
        className="min-h-0 overflow-hidden bg-surface lg:border-l lg:border-wall"
      >
        {panel}
      </section>
    </div>
  );
}
