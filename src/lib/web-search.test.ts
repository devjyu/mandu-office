import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { webSearch } from "./web-search";
import type { WebSearchParams } from "./web-search";

const fetchMock = vi.fn<typeof fetch>();
const originalApiKey = process.env.TAVILY_API_KEY;

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

interface CapturedRequest {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

function getRequest(): CapturedRequest {
  const call = fetchMock.mock.calls[0];
  if (!call) {
    throw new Error("fetch가 호출되지 않았습니다.");
  }
  const [input, init] = call;
  const requestInit = init ?? {};
  const parsed: unknown = JSON.parse(String(requestInit.body));
  return {
    url: String(input),
    init: requestInit,
    body: parsed as Record<string, unknown>,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({ results: [] }));
  vi.stubGlobal("fetch", fetchMock);
  process.env.TAVILY_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalApiKey === undefined) {
    delete process.env.TAVILY_API_KEY;
  } else {
    process.env.TAVILY_API_KEY = originalApiKey;
  }
});

describe("webSearch 입력 검증", () => {
  it("TAVILY_API_KEY가 없으면 fetch 호출 전에 오류를 던진다", async () => {
    delete process.env.TAVILY_API_KEY;

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /TAVILY_API_KEY/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("TAVILY_API_KEY가 공백뿐이면 오류를 던진다", async () => {
    process.env.TAVILY_API_KEY = "   ";

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /TAVILY_API_KEY/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["", "   ", "\n\t"])(
    "query가 %j(공백 제거 후 빈 값)이면 오류를 던진다",
    async (query) => {
      await expect(webSearch({ query })).rejects.toThrow(/query/);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("query 앞뒤 공백을 제거해서 보낸다", async () => {
    await webSearch({ query: "  부산 날씨  " });

    expect(getRequest().body.query).toBe("부산 날씨");
  });

  it("maxResults와 topic의 기본값은 5와 general이다", async () => {
    await webSearch({ query: "테스트" });

    const { body } = getRequest();
    expect(body.max_results).toBe(5);
    expect(body.topic).toBe("general");
  });

  it.each([
    { input: 0, expected: 1 },
    { input: -3, expected: 1 },
    { input: 1, expected: 1 },
    { input: 8, expected: 8 },
    { input: 100, expected: 8 },
    { input: 3.9, expected: 3 },
  ])(
    "maxResults $input은 $expected(으)로 정리된다",
    async ({ input, expected }) => {
      await webSearch({ query: "테스트", maxResults: input });

      expect(getRequest().body.max_results).toBe(expected);
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "maxResults가 유한하지 않은 값(%s)이면 오류를 던진다",
    async (maxResults) => {
      await expect(webSearch({ query: "테스트", maxResults })).rejects.toThrow(
        /maxResults/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('topic "news"를 그대로 전달한다', async () => {
    await webSearch({ query: "테스트", topic: "news" });

    expect(getRequest().body.topic).toBe("news");
  });

  it("허용되지 않은 topic이면 오류를 던진다", async () => {
    const invalidTopic = "sports" as unknown as WebSearchParams["topic"];

    await expect(
      webSearch({ query: "테스트", topic: invalidTopic }),
    ).rejects.toThrow(/topic/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("webSearch 요청 형식", () => {
  it("Tavily 검색 엔드포인트에 인증 헤더와 함께 POST로 요청한다", async () => {
    await webSearch({ query: "테스트" });

    const { url, init, body } = getRequest();
    expect(url).toBe("https://api.tavily.com/search");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      Authorization: "Bearer test-key",
    });
    expect(body.search_depth).toBe("basic");
  });

  it("타임아웃용 AbortSignal을 적용한다", async () => {
    await webSearch({ query: "테스트" });

    expect(getRequest().init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("webSearch 출력 정리", () => {
  it("결과가 없으면 안내 문구를 반환한다", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ results: [] }));

    await expect(webSearch({ query: "테스트" })).resolves.toBe(
      "검색 결과가 없습니다.",
    );
  });

  it("[번호] 제목, URL, 요약 순서로 정리한다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          {
            title: "첫 번째",
            url: "https://example.com/1",
            content: "첫 번째 요약",
            score: 0.9,
          },
          {
            title: "두 번째",
            url: "https://example.com/2",
            content: "두 번째 요약",
          },
        ],
      }),
    );

    const output = await webSearch({ query: "테스트" });

    expect(output).toBe(
      [
        "[1] 첫 번째",
        "URL: https://example.com/1",
        "첫 번째 요약",
        "",
        "[2] 두 번째",
        "URL: https://example.com/2",
        "두 번째 요약",
      ].join("\n"),
    );
    expect(output).not.toContain("score");
  });

  it("항목당 요약을 300자로 제한한다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          {
            title: "긴 요약",
            url: "https://example.com/long",
            content: "가".repeat(1000),
          },
        ],
      }),
    );

    const output = await webSearch({ query: "테스트" });
    const summaryLine = output.split("\n")[2] ?? "";

    expect(summaryLine).toHaveLength(300);
    expect(summaryLine.endsWith("…")).toBe(true);
  });

  it("300자 이하 요약은 자르지 않는다", async () => {
    const content = "나".repeat(300);
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          { title: "경계값", url: "https://example.com/edge", content },
        ],
      }),
    );

    const output = await webSearch({ query: "테스트" });

    expect(output.split("\n")[2]).toBe(content);
  });

  it("전체 출력을 2,500자 이하로 제한한다", async () => {
    const results = Array.from({ length: 8 }, (_, index) => ({
      title: `제목${index + 1} ${"T".repeat(100)}`,
      url: `https://example.com/${index + 1}`,
      content: "다".repeat(1000),
    }));
    fetchMock.mockResolvedValue(jsonResponse({ results }));

    const output = await webSearch({ query: "테스트", maxResults: 8 });

    expect(output).toHaveLength(2500);
    expect(output.startsWith("[1] 제목1")).toBe(true);
  });

  it("URL이 없는 항목은 제외하고 번호를 다시 매긴다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          { title: "URL 없음", content: "제외 대상" },
          null,
          "문자열",
          {
            title: "유효",
            url: "https://example.com/ok",
            content: "포함",
          },
        ],
      }),
    );

    const output = await webSearch({ query: "테스트" });

    expect(output).not.toContain("URL 없음");
    expect(output.startsWith("[1] 유효")).toBe(true);
  });

  it("제목이 없으면 대체 문구를 쓰고 요약이 없으면 줄을 생략한다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [{ url: "https://example.com/bare" }],
      }),
    );

    const output = await webSearch({ query: "테스트" });

    expect(output).toBe("[1] (제목 없음)\nURL: https://example.com/bare");
  });

  it("제목과 요약의 연속 공백·줄바꿈을 하나의 공백으로 정리한다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          {
            title: "  여러   줄\n제목  ",
            url: "https://example.com/ws",
            content: "본문\n\n  첫째    둘째",
          },
        ],
      }),
    );

    const output = await webSearch({ query: "테스트" });

    expect(output).toBe(
      "[1] 여러 줄 제목\nURL: https://example.com/ws\n본문 첫째 둘째",
    );
  });

  it("유효한 항목이 하나도 없으면 결과 없음 문구를 반환한다", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ results: [{ title: "URL 없음" }] }),
    );

    await expect(webSearch({ query: "테스트" })).resolves.toBe(
      "검색 결과가 없습니다.",
    );
  });
});

describe("webSearch 에러 처리", () => {
  it("타임아웃이면 시간 초과 메시지를 던진다", async () => {
    const timeoutError = new Error("The operation was aborted due to timeout");
    timeoutError.name = "TimeoutError";
    fetchMock.mockRejectedValue(timeoutError);

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /10초 안에 응답하지 않았습니다/,
    );
  });

  it("네트워크 오류면 원인을 포함한 메시지를 던진다", async () => {
    fetchMock.mockRejectedValue(new TypeError("network down"));

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /요청에 실패했습니다: network down/,
    );
  });

  it("Error가 아닌 값으로 reject돼도 메시지를 만든다", async () => {
    fetchMock.mockRejectedValue("boom");

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /요청에 실패했습니다: boom/,
    );
  });

  it("HTTP 오류 상태면 상태 코드를 포함해 던진다", async () => {
    fetchMock.mockResolvedValue(
      new Response("unauthorized", {
        status: 401,
        statusText: "Unauthorized",
      }),
    );

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /API 오류: 401 Unauthorized/,
    );
  });

  it("응답이 JSON이 아니면 해석 실패 오류를 던진다", async () => {
    fetchMock.mockResolvedValue(new Response("not json", { status: 200 }));

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /JSON으로 해석하지 못했습니다/,
    );
  });

  it.each([
    { name: "results 필드 없음", body: {} },
    { name: "results가 배열이 아님", body: { results: "nope" } },
    { name: "최상위가 배열", body: [] },
    { name: "최상위가 null", body: null },
  ])("응답 형식이 올바르지 않으면 오류를 던진다 ($name)", async ({ body }) => {
    fetchMock.mockResolvedValue(jsonResponse(body));

    await expect(webSearch({ query: "테스트" })).rejects.toThrow(
      /응답 형식이 올바르지 않습니다/,
    );
  });
});
