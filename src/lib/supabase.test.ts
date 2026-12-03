import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_TASK_DUE_DATE_LENGTH,
  MAX_TASK_TITLE_LENGTH,
  TASK_CATEGORIES,
  addTask,
  deleteMemoryById,
  deleteTask,
  getMemoryById,
  getTasks,
  parseMemoryId,
  parseNewTask,
  parseTaskId,
  toggleTask,
  updateMemoryById,
} from "@/lib/supabase";

const VALID_UUID = "123e4567-e89b-12d3-a456-426614174000";
const CATEGORY = TASK_CATEGORIES[0];

describe("parseMemoryId", () => {
  it("uuid 형식이면 그대로 돌려준다", () => {
    expect(parseMemoryId(VALID_UUID)).toBe(VALID_UUID);
  });

  it("앞뒤 공백을 제거하고 소문자로 바꾼다", () => {
    expect(parseMemoryId(`  ${VALID_UUID.toUpperCase()}\n`)).toBe(VALID_UUID);
  });

  it("uuid 형식이 아니면 null", () => {
    expect(parseMemoryId("")).toBeNull();
    expect(parseMemoryId("123")).toBeNull();
    expect(parseMemoryId(`${VALID_UUID}0`)).toBeNull();
    expect(parseMemoryId(VALID_UUID.replace(/-/g, ""))).toBeNull();
    expect(parseMemoryId(`${VALID_UUID}&id=neq.0`)).toBeNull();
    expect(parseMemoryId(VALID_UUID.replace("e", "g"))).toBeNull();
  });

  it("문자열이 아니면 null", () => {
    expect(parseMemoryId(undefined)).toBeNull();
    expect(parseMemoryId(null)).toBeNull();
    expect(parseMemoryId(123)).toBeNull();
    expect(parseMemoryId({})).toBeNull();
  });
});

describe("parseTaskId", () => {
  it("0 이상의 안전한 정수는 문자열로 돌려준다", () => {
    expect(parseTaskId(0)).toBe("0");
    expect(parseTaskId(12)).toBe("12");
    expect(parseTaskId(Number.MAX_SAFE_INTEGER)).toBe(
      String(Number.MAX_SAFE_INTEGER),
    );
  });

  it("음수, 소수, NaN, Infinity, 안전 범위를 넘는 숫자는 null", () => {
    expect(parseTaskId(-1)).toBeNull();
    expect(parseTaskId(1.5)).toBeNull();
    expect(parseTaskId(Number.NaN)).toBeNull();
    expect(parseTaskId(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseTaskId(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  });

  it("영문·숫자·-·_ 문자열은 그대로 돌려준다", () => {
    expect(parseTaskId("42")).toBe("42");
    expect(parseTaskId("abc_DEF-123")).toBe("abc_DEF-123");
  });

  it("길이는 1~64자만 허용한다", () => {
    expect(parseTaskId("a".repeat(64))).toBe("a".repeat(64));
    expect(parseTaskId("a".repeat(65))).toBeNull();
    expect(parseTaskId("")).toBeNull();
  });

  it("쿼리스트링을 오염시킬 수 있는 문자는 거부한다", () => {
    expect(parseTaskId("1;drop")).toBeNull();
    expect(parseTaskId("1&id=neq.0")).toBeNull();
    expect(parseTaskId(" 1")).toBeNull();
    expect(parseTaskId("a.b")).toBeNull();
  });

  it("숫자·문자열이 아니면 null", () => {
    expect(parseTaskId(undefined)).toBeNull();
    expect(parseTaskId(null)).toBeNull();
    expect(parseTaskId({})).toBeNull();
    expect(parseTaskId(true)).toBeNull();
  });
});

describe("parseNewTask", () => {
  it("정상 입력은 정규화해서 돌려준다", () => {
    expect(
      parseNewTask({
        category: `  ${CATEGORY} `,
        title: "  청첩장 알아보기  ",
        dueDate: " 2026-12-31 ",
      }),
    ).toEqual({
      ok: true,
      category: CATEGORY,
      title: "청첩장 알아보기",
      dueDate: "2026-12-31",
    });
  });

  it("모든 카테고리를 허용한다", () => {
    for (const category of TASK_CATEGORIES) {
      const result = parseNewTask({ category, title: "x" });
      expect(result.ok).toBe(true);
    }
  });

  it("허용되지 않은 카테고리는 오류 메시지에 목록을 담는다", () => {
    for (const category of ["없는분류", "", undefined, 1, null]) {
      const result = parseNewTask({ category, title: "x" });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain(TASK_CATEGORIES.join(", "));
      }
    }
  });

  it("제목이 비었거나 문자열이 아니면 거부한다", () => {
    for (const title of ["", "   ", undefined, null, 123]) {
      const result = parseNewTask({ category: CATEGORY, title });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("title");
    }
  });

  it("제목은 trim 후 200자까지 허용한다", () => {
    const max = "가".repeat(MAX_TASK_TITLE_LENGTH);
    const ok = parseNewTask({ category: CATEGORY, title: ` ${max} ` });
    expect(ok).toMatchObject({ ok: true, title: max });

    const over = parseNewTask({ category: CATEGORY, title: max + "가" });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain(String(MAX_TASK_TITLE_LENGTH));
  });

  it("기한이 없거나 null이거나 공백이면 dueDate는 null", () => {
    for (const dueDate of [undefined, null, "", "   "]) {
      expect(parseNewTask({ category: CATEGORY, title: "x", dueDate })).toEqual({
        ok: true,
        category: CATEGORY,
        title: "x",
        dueDate: null,
      });
    }
  });

  it("기한은 날짜 형식이 아닌 자유 입력도 허용한다", () => {
    const result = parseNewTask({
      category: CATEGORY,
      title: "x",
      dueDate: "다음 주 중",
    });
    expect(result).toMatchObject({ ok: true, dueDate: "다음 주 중" });
  });

  it("기한이 문자열이 아니면 거부한다", () => {
    const result = parseNewTask({ category: CATEGORY, title: "x", dueDate: 20261231 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("due_date");
  });

  it("기한은 trim 후 100자까지 허용한다", () => {
    const max = "a".repeat(MAX_TASK_DUE_DATE_LENGTH);
    expect(
      parseNewTask({ category: CATEGORY, title: "x", dueDate: ` ${max} ` }),
    ).toMatchObject({ ok: true, dueDate: max });

    const over = parseNewTask({
      category: CATEGORY,
      title: "x",
      dueDate: max + "a",
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain(String(MAX_TASK_DUE_DATE_LENGTH));
  });
});

describe("Supabase 요청 생성 (fetch 스텁)", () => {
  const fetchMock = vi.fn();

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status });
  }

  function lastCall(): { url: string; init: RequestInit } {
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as [
      string,
      RequestInit,
    ];
    return { url, init };
  }

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe("환경변수 정리", () => {
    it("따옴표, 공백, 끝 슬래시, /rest/v1을 제거한다", async () => {
      vi.stubEnv(
        "SUPABASE_URL",
        '  "https://example.supabase.co/rest/v1/"  ',
      );
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "  'service-key'  ");
      fetchMock.mockResolvedValue(jsonResponse([]));

      await getTasks();

      const { url, init } = lastCall();
      expect(url.startsWith("https://example.supabase.co/rest/v1/tasks?")).toBe(
        true,
      );
      const headers = init.headers as Record<string, string>;
      expect(headers.apikey).toBe("service-key");
      expect(headers.Authorization).toBe("Bearer service-key");
    });

    it("슬래시와 /rest/v1이 반복돼도 베이스 URL만 남긴다", async () => {
      vi.stubEnv("SUPABASE_URL", "https://example.supabase.co//rest/v1//rest/v1/");
      fetchMock.mockResolvedValue(jsonResponse([]));

      await getTasks();

      expect(lastCall().url.startsWith("https://example.supabase.co/rest/v1/tasks?")).toBe(
        true,
      );
    });

    it("URL이나 키가 없으면 fetch 없이 오류를 던진다", async () => {
      vi.stubEnv("SUPABASE_URL", "");
      await expect(getTasks()).rejects.toThrow("SUPABASE_URL");

      vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
      await expect(getTasks()).rejects.toThrow("SUPABASE_SERVICE_ROLE_KEY");

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("따옴표만 있는 값은 빈 값으로 보고 오류를 던진다", async () => {
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", '""');
      await expect(getTasks()).rejects.toThrow("환경변수");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("오류 응답", () => {
    it("상태 코드와 본문을 담되 본문은 500자까지만 포함한다", async () => {
      fetchMock.mockResolvedValue(
        new Response("x".repeat(600), { status: 500 }),
      );

      const error = await getTasks().catch((e: unknown) => e as Error);

      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toContain("Supabase GET tasks 실패 (500)");
      expect(message.endsWith(": " + "x".repeat(500))).toBe(true);
    });
  });

  describe("getTasks", () => {
    it("GET으로 조회하고 본문 없이 no-store로 호출한다", async () => {
      const rows = [
        { id: 1, category: CATEGORY, title: "a", due_date: null, is_completed: false },
      ];
      fetchMock.mockResolvedValue(jsonResponse(rows));

      await expect(getTasks()).resolves.toEqual(rows);

      const { url, init } = lastCall();
      expect(url).toContain("order=is_completed.asc,created_at.desc");
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
      expect(init.cache).toBe("no-store");
      const headers = init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBeUndefined();
    });
  });

  describe("addTask", () => {
    const created = {
      id: 7,
      category: CATEGORY,
      title: "새 일",
      due_date: null,
      is_completed: false,
    };

    it("기한이 없으면 due_date를 본문에 넣지 않는다", async () => {
      fetchMock.mockResolvedValue(jsonResponse([created]));

      await expect(addTask(CATEGORY, "새 일")).resolves.toEqual(created);

      const { init } = lastCall();
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({
        category: CATEGORY,
        title: "새 일",
        is_completed: false,
      });
      const headers = init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("application/json");
      expect(headers.Prefer).toBe("return=representation");
    });

    it("기한이 있으면 due_date를 넣는다", async () => {
      fetchMock.mockResolvedValue(jsonResponse([created]));

      await addTask(CATEGORY, "새 일", "2026-12-31");

      expect(JSON.parse(lastCall().init.body as string)).toMatchObject({
        due_date: "2026-12-31",
      });
    });

    it("저장 결과 행이 없으면 오류를 던진다", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await expect(addTask(CATEGORY, "새 일")).rejects.toThrow(
        "저장됐는지 확인하지 못했습니다",
      );
    });
  });

  describe("toggleTask", () => {
    it("PATCH로 완료 상태를 바꾸고 첫 행을 돌려준다", async () => {
      const row = {
        id: 5,
        category: CATEGORY,
        title: "a",
        due_date: null,
        is_completed: true,
      };
      fetchMock.mockResolvedValue(jsonResponse([row]));

      await expect(toggleTask(5, true)).resolves.toEqual(row);

      const { url, init } = lastCall();
      expect(url).toContain("id=eq.5&");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ is_completed: true });
    });

    it("해당 id가 없으면 null", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await expect(toggleTask(5, false)).resolves.toBeNull();
    });

    it("잘못된 id는 fetch 호출 전에 거부한다", async () => {
      await expect(toggleTask("1&id=neq.0", true)).rejects.toThrow(
        "올바르지 않은 할 일 id",
      );
      await expect(toggleTask(-1, true)).rejects.toThrow("올바르지 않은 할 일 id");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("deleteTask", () => {
    it("삭제된 행이 있으면 true, 없으면 false", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([{ id: 3 }]));
      await expect(deleteTask(3)).resolves.toBe(true);
      expect(lastCall().init.method).toBe("DELETE");
      expect(lastCall().url).toContain("id=eq.3&select=id");

      fetchMock.mockResolvedValueOnce(jsonResponse([]));
      await expect(deleteTask(3)).resolves.toBe(false);
    });

    it("잘못된 id는 fetch 호출 전에 거부한다", async () => {
      await expect(deleteTask("not valid")).rejects.toThrow(
        "올바르지 않은 할 일 id",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("기억 id 검증", () => {
    it("uuid가 아니면 fetch 호출 전에 거부한다", async () => {
      await expect(getMemoryById("123")).rejects.toThrow("올바르지 않은 기억 id");
      await expect(updateMemoryById("123", { content: "x" })).rejects.toThrow(
        "올바르지 않은 기억 id",
      );
      await expect(deleteMemoryById("123")).rejects.toThrow(
        "올바르지 않은 기억 id",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("getMemoryById는 소문자 uuid로 조회하고 결과가 없으면 null", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));

      await expect(getMemoryById(VALID_UUID.toUpperCase())).resolves.toBeNull();

      expect(lastCall().url).toContain(`id=eq.${VALID_UUID}`);
    });

    it("응답이 배열이 아니면 빈 목록으로 보고 null을 돌려준다", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: "unexpected" }));
      await expect(getMemoryById(VALID_UUID)).resolves.toBeNull();
    });

    it("deleteMemoryById는 삭제된 행을 돌려준다", async () => {
      const record = { id: VALID_UUID, category: "기타", content: "내용" };
      fetchMock.mockResolvedValue(jsonResponse([record]));

      await expect(deleteMemoryById(VALID_UUID)).resolves.toEqual(record);

      expect(lastCall().init.method).toBe("DELETE");
    });

    it("updateMemoryById는 patch를 본문으로 보낸다", async () => {
      const record = { id: VALID_UUID, category: "기타", content: "새 내용" };
      fetchMock.mockResolvedValue(jsonResponse([record]));

      await expect(
        updateMemoryById(VALID_UUID, { content: "새 내용" }),
      ).resolves.toEqual(record);

      const { init } = lastCall();
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ content: "새 내용" });
    });
  });
});
