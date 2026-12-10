import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ supabaseRequest: vi.fn(), kstDay: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabaseRequest: mocks.supabaseRequest }));
vi.mock("@/lib/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat")>()),
  kstDay: mocks.kstDay,
}));

const { daysUntilBirthday, dueReasons, runPeopleTool } = await import("./people-tool");
const { runWorkoutTool } = await import("./workout-tool");

const person = (over: Record<string, unknown> = {}) => ({
  id: "1",
  name: "박지민",
  relation: "친구",
  closeness: 0,
  birthday: null,
  last_contacted_on: null,
  memo: null,
  ...over,
});

beforeEach(() => {
  mocks.kstDay.mockReturnValue("2026-12-10");
  mocks.supabaseRequest.mockResolvedValue(Response.json([]));
});

afterEach(() => vi.clearAllMocks());

describe("people 날짜 계산", () => {
  it("다음 생일까지 남은 일수(연도 넘김 포함)", () => {
    expect(daysUntilBirthday("12-10", "2026-12-10")).toBe(0);
    expect(daysUntilBirthday("12-25", "2026-12-10")).toBe(15);
    expect(daysUntilBirthday("01-05", "2026-12-10")).toBe(26);
    expect(daysUntilBirthday("02-29", "2027-02-20")).toBe(9);
  });

  it("연락 주기가 지났거나 기록이 없거나 생일이 가까우면 챙길 이유가 생긴다", () => {
    expect(dueReasons(person(), "2026-12-10")).toEqual(["연락 기록 없음"]);
    expect(dueReasons(person({ last_contacted_on: "2026-09-01" }), "2026-12-10")).toEqual([
      "마지막 연락 100일 전(주기 90일)",
    ]);
    expect(dueReasons(person({ closeness: 2, last_contacted_on: "2026-09-01" }), "2026-12-10")).toEqual([]);
    expect(dueReasons(person({ closeness: null, birthday: "12-24" }), "2026-12-10")).toEqual(["생일 14일 남음"]);
  });
});

describe("people 도구", () => {
  it("list_people due=true는 챙길 사람만 이유와 함께 보여 준다", async () => {
    mocks.supabaseRequest.mockResolvedValue(
      Response.json([person(), person({ name: "송지현", closeness: 2, last_contacted_on: "2026-12-01" })]),
    );
    const result = await runPeopleTool("list_people", { due: true });
    expect(result).toContain("[챙길 사람 1명, 2026-12-10 기준]");
    expect(result).toContain("박지민");
    expect(result).not.toContain("송지현");
  });

  it("save_person은 이름 기준 upsert로 넘긴 항목만 보낸다", async () => {
    await runPeopleTool("save_person", { name: " 박지민 ", closeness: 1, birthday: "03-09" });
    const [table, init] = mocks.supabaseRequest.mock.calls[0];
    expect(table).toBe("people");
    expect(init.query).toBe("on_conflict=name");
    expect(init.prefer).toContain("merge-duplicates");
    expect(init.body).toMatchObject({ name: "박지민", closeness: 1, birthday: "03-09" });
    expect(init.body).not.toHaveProperty("relation");
  });

  it("save_person은 잘못된 생일·단계를 거절한다", async () => {
    await expect(runPeopleTool("save_person", { name: "a", birthday: "3/9" })).rejects.toThrow("MM-DD");
    await expect(runPeopleTool("save_person", { name: "a", closeness: 5 })).rejects.toThrow("closeness");
  });

  it("log_contact는 없는 이름이면 안내 오류를 낸다", async () => {
    await expect(runPeopleTool("log_contact", { name: "없는사람" })).rejects.toThrow("등록되지 않았습니다");
    const [, init] = mocks.supabaseRequest.mock.calls[0];
    expect(init.method).toBe("PATCH");
    expect(init.body.last_contacted_on).toBe("2026-12-10");
  });
});

describe("workout 도구", () => {
  it("log_workout은 기본 날짜를 오늘로 하고 체중을 소수 첫째 자리로 맞춘다", async () => {
    const result = await runWorkoutTool("log_workout", { kind: "체중", body_weight_kg: 58.24 });
    expect(result).toBe("기록 완료: 2026-12-10 체중 (58.2kg)");
    const [table, init] = mocks.supabaseRequest.mock.calls[0];
    expect(table).toBe("workout_logs");
    expect(init.body).toEqual({ kind: "체중", performed_on: "2026-12-10", body_weight_kg: 58.2 });
  });

  it("log_workout은 범위를 벗어난 값을 거절한다", async () => {
    await expect(runWorkoutTool("log_workout", { kind: "걷기", intensity: 4 })).rejects.toThrow("intensity");
    await expect(runWorkoutTool("log_workout", { kind: "" })).rejects.toThrow("kind");
  });

  it("list_workouts는 기간 기록과 요약을 보여 준다", async () => {
    mocks.supabaseRequest.mockResolvedValue(
      Response.json([
        { performed_on: "2026-12-08", kind: "걷기", duration_min: 30, intensity: 1, body_weight_kg: null, note: null },
        { performed_on: "2026-12-09", kind: "체중", duration_min: null, intensity: null, body_weight_kg: "58.4", note: null },
        { performed_on: "2026-12-10", kind: "스트레칭", duration_min: 15, intensity: null, body_weight_kg: null, note: "허리" },
      ]),
    );
    const result = await runWorkoutTool("list_workouts", {});
    expect(mocks.supabaseRequest.mock.calls[0][1].query).toContain("performed_on=gte.2026-12-04");
    expect(result).toContain("요약: 운동한 날 2일, 총 45분, 최근 체중 58.4kg(2026-12-09)");
  });
});
