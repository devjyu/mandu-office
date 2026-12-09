"use client";

import {
  formatFileSize,
  type AttachmentBadge,
  type PendingAttachment,
} from "@/lib/client-attachments";

function KindIcon({ kind }: { kind: PendingAttachment["kind"] }) {
  return (
    <span aria-hidden="true" className="text-lg leading-none">
      {kind === "docx" ? "📝" : "📄"}
    </span>
  );
}

/**
 * 입력창 위의 첨부 대기 목록. 가로로 스크롤되는 칩이며, 이미지는 썸네일로 보여 준다.
 * 삭제 버튼은 모바일에서 누르기 쉽도록 40px 터치 영역을 둔다.
 */
export function AttachmentTray({
  items,
  reading,
  notices,
  onRemove,
  onDismissNotices,
}: {
  items: PendingAttachment[];
  reading: boolean;
  notices: string[];
  onRemove: (id: number) => void;
  onDismissNotices: () => void;
}) {
  if (items.length === 0 && !reading && notices.length === 0) return null;

  return (
    <div className="mb-2">
      {(items.length > 0 || reading) && (
        <ul
          aria-label="첨부 파일"
          className="-mx-3 flex gap-2 overflow-x-auto overscroll-x-contain px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item) => (
            <li
              key={item.id}
              className="flex h-14 shrink-0 items-center gap-2 rounded-xl border border-border bg-surface pl-1.5"
            >
              {item.kind === "image" ? (
                // data URL 썸네일이라 next/image 최적화가 의미 없다.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`data:${item.mime};base64,${item.data}`}
                  alt=""
                  className="h-11 w-11 rounded-lg object-cover"
                />
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-border/40">
                  <KindIcon kind={item.kind} />
                </span>
              )}
              <span className="flex max-w-36 flex-col">
                <span className="truncate text-sm leading-5">{item.name}</span>
                <span className="text-xs leading-4 text-muted">{formatFileSize(item.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                aria-label={`${item.name} 첨부 삭제`}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg text-muted active:opacity-60"
              >
                ×
              </button>
            </li>
          ))}
          {reading && (
            <li className="flex h-14 shrink-0 items-center rounded-xl border border-dashed border-border px-3 text-sm text-muted">
              파일 읽는 중…
            </li>
          )}
        </ul>
      )}
      {notices.length > 0 && (
        <div role="alert" className="mt-1 flex items-start gap-1 text-xs leading-5 text-red-500">
          <ul className="flex-1">
            {notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onDismissNotices}
            aria-label="안내 닫기"
            className="-my-2 flex h-9 w-9 shrink-0 items-center justify-center text-base text-muted active:opacity-60"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

/** 사용자 말풍선 위에 붙는 첨부 파일 뱃지 */
export function AttachmentBadges({ items }: { items: AttachmentBadge[] }) {
  return (
    <ul aria-label="첨부한 파일" className="mb-1 flex max-w-[85%] flex-wrap justify-end gap-1">
      {items.map((item, index) => (
        <li
          key={`${index}-${item.name}`}
          className="max-w-full truncate rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs leading-5 text-muted"
        >
          📎 {item.name}
        </li>
      ))}
    </ul>
  );
}
