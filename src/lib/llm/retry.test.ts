import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithRetry } from "./retry";
import { LlmApiError } from "./types";

const fetchMock = vi.fn<typeof fetch>();

function options(deadlineOffsetMs = 60_000) {
  return {
    provider: "Test",
    tag: "test",
    url: "https://example.test/v1",
    headers: { "content-type": "application/json" },
    body: '{"a":1}',
    deadline: Date.now() + deadlineOffsetMs,
    timeoutMs: 30_000,
  };
}

function respond(status: number, headers: Record<string, string> = {}, body = "") {
  return new Response(body, { status, headers });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T00:00:00Z"));
  // 재시도 지터를 0으로 고정해 대기 시간을 결정적으로 만든다.
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("fetchWithRetry", () => {
  it("첫 요청이 성공하면 재시도 없이 응답을 돌려준다", async () => {
    const ok = respond(200, {}, "ok");
    fetchMock.mockResolvedValueOnce(ok);

    const response = await fetchWithRetry(options());

    expect(response).toBe(ok);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.test/v1");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(init?.body).toBe('{"a":1}');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([429, 500, 502, 503, 504, 529])(
    "%i 응답이면 1초 뒤 재시도해서 성공 응답을 돌려준다",
    async (status) => {
      const ok = respond(200);
      fetchMock.mockResolvedValueOnce(respond(status)).mockResolvedValueOnce(ok);

      const promise = fetchWithRetry(options());
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      await expect(promise).resolves.toBe(ok);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([400, 401, 403, 404, 422])(
    "재시도 대상이 아닌 %i 응답은 바로 LlmApiError를 던진다",
    async (status) => {
      fetchMock.mockResolvedValue(respond(status));

      const error = await fetchWithRetry(options()).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(LlmApiError);
      expect(error).toMatchObject({ provider: "Test", status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("계속 실패하면 대기 1초, 3초를 거쳐 총 3번 시도한 뒤 마지막 상태로 던진다", async () => {
    fetchMock.mockImplementation(async () => respond(503));

    const assertion = expect(fetchWithRetry(options())).rejects.toMatchObject({
      name: "LlmApiError",
      provider: "Test",
      status: 503,
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retry-after가 기본 대기보다 길면 그 값을 쓴다", async () => {
    fetchMock
      .mockResolvedValueOnce(respond(429, { "retry-after": "2" }))
      .mockResolvedValueOnce(respond(200));

    const promise = fetchWithRetry(options());
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retry-after가 기본 대기보다 짧으면 기본 대기를 쓴다", async () => {
    fetchMock
      .mockResolvedValueOnce(respond(429, { "retry-after": "0.5" }))
      .mockResolvedValueOnce(respond(200));

    const promise = fetchWithRetry(options());
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retry-after가 매우 크면 10초로 제한한다", async () => {
    fetchMock
      .mockResolvedValueOnce(respond(429, { "retry-after": "60" }))
      .mockResolvedValueOnce(respond(200));

    const promise = fetchWithRetry(options());
    await vi.advanceTimersByTimeAsync(9_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("숫자가 아닌 retry-after는 무시하고 기본 대기를 쓴다", async () => {
    fetchMock
      .mockResolvedValueOnce(
        respond(503, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }),
      )
      .mockResolvedValueOnce(respond(200));

    const promise = fetchWithRetry(options());
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("시작할 때 남은 시간이 5초 미만이면 요청하지 않고 일반 Error를 던진다", async () => {
    const error = await fetchWithRetry(options(4_999)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(LlmApiError);
    expect((error as Error).message).toContain("Test");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("남은 시간이 정확히 5초면 요청을 보낸다", async () => {
    fetchMock.mockResolvedValueOnce(respond(200));

    await expect(fetchWithRetry(options(5_000))).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("재시도 대기 중 마감이 가까워지면 다시 요청하지 않고 마지막 상태로 던진다", async () => {
    fetchMock.mockImplementation(async () => respond(503));

    // 1초 대기 후 남은 시간이 4.5초라 두 번째 요청을 시작하지 못한다.
    const assertion = expect(fetchWithRetry(options(5_500))).rejects.toMatchObject({
      name: "LlmApiError",
      status: 503,
    });
    await vi.advanceTimersByTimeAsync(1_000);

    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("네트워크 오류는 재시도하지 않고 그대로 던진다", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));

    await expect(fetchWithRetry(options())).rejects.toThrow("network down");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("실패 응답 본문은 500자까지만 로그에 남긴다", async () => {
    fetchMock.mockResolvedValue(respond(400, {}, "x".repeat(600)));

    await fetchWithRetry(options()).catch(() => undefined);

    expect(console.error).toHaveBeenCalledWith("[llm/test]", 400, "x".repeat(500));
  });
});
