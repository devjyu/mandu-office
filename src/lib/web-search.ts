/**
 * Tavily Search API 호출 모듈.
 * LLM 토큰 절약을 위해 결과를 짧은 텍스트 요약으로 정리해 반환한다.
 */

export type WebSearchTopic = "general" | "news";

export interface WebSearchParams {
  /** 검색어 (필수, 공백 제거 후 빈 값이면 오류) */
  query: string;
  /** 최대 결과 수 (기본 5, 1~8 범위로 제한) */
  maxResults?: number;
  /** 검색 주제 (기본 "general") */
  topic?: WebSearchTopic;
}

interface TavilyResult {
  title: string;
  url: string;
  content: string;
}

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";
const TIMEOUT_MS = 10000;
const DEFAULT_MAX_RESULTS = 5;
const MIN_MAX_RESULTS = 1;
const MAX_MAX_RESULTS = 8;
const MAX_CONTENT_LENGTH = 300;
const MAX_OUTPUT_LENGTH = 2500;
const NO_RESULTS_MESSAGE = "검색 결과가 없습니다.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1)}…`;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function getApiKey(): string {
  const apiKey = process.env.TAVILY_API_KEY;
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new Error(
      "TAVILY_API_KEY 환경변수가 설정되지 않았거나 비어 있습니다.",
    );
  }
  return apiKey.trim();
}

function normalizeQuery(query: unknown): string {
  if (typeof query !== "string" || query.trim() === "") {
    throw new Error("query는 공백이 아닌 문자열이어야 합니다.");
  }
  return query.trim();
}

function normalizeMaxResults(maxResults: number | undefined): number {
  if (maxResults === undefined) {
    return DEFAULT_MAX_RESULTS;
  }
  if (typeof maxResults !== "number" || !Number.isFinite(maxResults)) {
    throw new Error("maxResults는 유한한 숫자여야 합니다.");
  }
  const integer = Math.trunc(maxResults);
  return Math.min(MAX_MAX_RESULTS, Math.max(MIN_MAX_RESULTS, integer));
}

function normalizeTopic(topic: WebSearchTopic | undefined): WebSearchTopic {
  if (topic === undefined) {
    return "general";
  }
  if (topic !== "general" && topic !== "news") {
    throw new Error('topic은 "general" 또는 "news"여야 합니다.');
  }
  return topic;
}

function parseResults(data: unknown): TavilyResult[] {
  if (!isRecord(data) || !Array.isArray(data.results)) {
    throw new Error("Tavily 응답 형식이 올바르지 않습니다.");
  }

  const results: TavilyResult[] = [];
  for (const item of data.results as unknown[]) {
    if (!isRecord(item)) {
      continue;
    }
    const url = normalizeText(item.url);
    if (url === "") {
      continue;
    }
    results.push({
      title: normalizeText(item.title) || "(제목 없음)",
      url,
      content: normalizeText(item.content),
    });
  }
  return results;
}

function formatResults(results: TavilyResult[]): string {
  if (results.length === 0) {
    return NO_RESULTS_MESSAGE;
  }

  const blocks = results.map((result, index) => {
    const lines = [`[${index + 1}] ${result.title}`, `URL: ${result.url}`];
    if (result.content !== "") {
      lines.push(truncate(result.content, MAX_CONTENT_LENGTH));
    }
    return lines.join("\n");
  });

  return truncate(blocks.join("\n\n"), MAX_OUTPUT_LENGTH);
}

/**
 * Tavily로 웹 검색을 수행하고 텍스트 요약 문자열을 반환한다.
 *
 * @throws API 키 누락, 잘못된 입력, 네트워크/타임아웃 오류, 비정상 응답 시 Error
 */
export async function webSearch(params: WebSearchParams): Promise<string> {
  const apiKey = getApiKey();
  const query = normalizeQuery(params.query);
  const maxResults = normalizeMaxResults(params.maxResults);
  const topic = normalizeTopic(params.topic);

  let response: Response;
  try {
    response = await fetch(TAVILY_SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        topic,
        max_results: maxResults,
        search_depth: "basic",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        `Tavily 검색 요청이 ${TIMEOUT_MS / 1000}초 안에 응답하지 않았습니다.`,
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Tavily 검색 요청에 실패했습니다: ${reason}`);
  }

  if (!response.ok) {
    throw new Error(
      `Tavily 검색 API 오류: ${response.status} ${response.statusText}`.trim(),
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("Tavily 응답을 JSON으로 해석하지 못했습니다.");
  }

  return formatResults(parseResults(data));
}
