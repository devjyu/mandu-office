import { isRetryableStatus, LlmApiError } from "./types";

/** 재시도 전 대기 시간. 길이가 곧 최대 재시도 횟수다. */
const RETRY_DELAYS_MS = [1_000, 3_000];
const MAX_RETRY_AFTER_MS = 10_000;
const MAX_JITTER_MS = 500;
/** 남은 시간이 이보다 짧으면 새 요청을 시작하지 않는다. */
const MIN_ATTEMPT_MS = 5_000;

interface FetchWithRetryOptions {
  /** 사용자에게 보이는 오류 메시지용 이름 (예: OpenAI) */
  provider: string;
  /** 로그 접두사용 이름 (예: openai) */
  tag: string;
  url: string;
  headers: Record<string, string>;
  /** 이미 직렬화된 JSON 본문 */
  body: string;
  /** 이 시각(epoch ms) 이후에는 재시도하지 않는다. */
  deadline: number;
  /** 요청 1회의 최대 대기 시간 */
  timeoutMs: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelay(response: Response, attempt: number): number {
  const base = RETRY_DELAYS_MS[attempt] + Math.random() * MAX_JITTER_MS;
  const seconds = Number(response.headers.get("retry-after"));
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.max(base, Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS));
  }
  return base;
}

/**
 * POST 요청을 보내고, 일시적 오류(429/5xx)면 지수 백오프로 재시도한다.
 * 같은 요청을 다시 보내는 것뿐이라 도구가 중복 실행되지 않는다.
 * 네트워크 오류와 타임아웃은 재시도하지 않는다. (타임아웃 1회가 길어 실행 예산을 넘길 수 있다)
 */
export async function fetchWithRetry({
  provider,
  tag,
  url,
  headers,
  body,
  deadline,
  timeoutMs,
}: FetchWithRetryOptions): Promise<Response> {
  let lastStatus: number | undefined;

  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) {
      if (lastStatus !== undefined) throw new LlmApiError(provider, lastStatus);
      throw new Error(`${provider} 요청을 보낼 시간이 부족합니다.`);
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
    });
    if (response.ok) return response;

    lastStatus = response.status;
    const detail = await response.text().catch(() => "");
    console.error(`[llm/${tag}]`, response.status, detail.slice(0, 500));

    if (!isRetryableStatus(response.status) || attempt >= RETRY_DELAYS_MS.length) {
      throw new LlmApiError(provider, response.status);
    }

    const wait = retryDelay(response, attempt);
    console.warn(
      `[llm/${tag}] ${Math.round(wait)}ms 후 재시도 (${attempt + 1}/${RETRY_DELAYS_MS.length})`,
    );
    await sleep(wait);
  }
}
