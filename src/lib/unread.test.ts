import { describe, expect, it } from "vitest";
import {
  countUnread,
  markRead,
  oldestRead,
  parseLastRead,
  parseReplyStamps,
  type ReplyStamp,
} from "@/lib/unread";

const START = "2026-12-10T15:00:00.000Z";

const replies: ReplyStamp[] = [
  { room: "hodu", created_at: "2026-12-11T03:00:00.000+00:00" },
  { room: "hodu", created_at: "2026-12-11T02:00:00.000+00:00" },
  { room: "general", created_at: "2026-12-11T02:00:00.000+00:00" },
  { room: "merry", created_at: "2026-12-10T10:00:00.000+00:00" },
];

describe("안 읽은 수", () => {
  it("방마다 마지막으로 읽은 시각 이후의 답변을 센다", () => {
    expect(countUnread(replies, { hodu: "2026-12-11T02:00:00.000+00:00" }, START)).toEqual({
      hodu: 1,
      general: 1,
    });
  });

  it("기록이 없는 방은 기본 시각(오늘 0시) 이후만 센다", () => {
    expect(countUnread(replies, {}, START)).toEqual({ hodu: 2, general: 1 });
  });

  it("읽음 표시는 그 방의 가장 최근 답변까지 앞당긴다", () => {
    const next = markRead({}, "hodu", replies);
    expect(next).toEqual({ hodu: "2026-12-11T03:00:00.000+00:00" });
    expect(countUnread(replies, next, START).hodu).toBeUndefined();
  });

  it("더 새로운 답변이 없으면 같은 객체를 돌려준다", () => {
    const current = { hodu: "2026-12-11T05:00:00.000Z" };
    expect(markRead(current, "hodu", replies)).toBe(current);
    expect(markRead(current, "tudy", replies)).toBe(current);
  });

  it("조회 시작 시각은 가장 이른 기록이다", () => {
    expect(oldestRead({ hodu: "2026-12-01T00:00:00.000Z" }, ["general", "hodu"], START)).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(oldestRead({}, ["general"], START)).toBe(START);
  });

  it("저장된 값과 서버 응답에서 형식이 틀린 항목은 버린다", () => {
    expect(parseLastRead('{"hodu":"2026-12-11T00:00:00Z","nope":"2026-12-11T00:00:00Z","merry":"x"}')).toEqual({
      hodu: "2026-12-11T00:00:00Z",
    });
    expect(parseLastRead("{")).toEqual({});
    expect(parseLastRead(null)).toEqual({});
    expect(
      parseReplyStamps([
        { room: "hodu", created_at: "2026-12-11T00:00:00Z" },
        { room: "pixie", created_at: "2026-12-11T00:00:00Z" },
        { room: "hodu", created_at: "x" },
        null,
      ]),
    ).toEqual([{ room: "hodu", created_at: "2026-12-11T00:00:00Z" }]);
    expect(parseReplyStamps("x")).toEqual([]);
  });
});
