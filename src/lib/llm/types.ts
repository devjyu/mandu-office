import type { ResolvedAttachment } from "@/lib/attachment-types";
import type { ChatMessage } from "@/lib/chat";

export type Provider = "claude" | "openai" | "gemini";

/** provider 공통 도구 정의. 각 어댑터가 자기 형식으로 변환한다. */
export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolOutput {
  content: string;
  isError?: boolean;
}

/**
 * 어댑터에 넘기는 대화 메시지. ChatMessage에 첨부를 더한 형태라 기존 ChatMessage[]도 그대로 넘길 수 있다.
 * 첨부는 user 메시지에만 반영하고, assistant 메시지의 attachments는 무시한다.
 */
export interface LlmMessage extends ChatMessage {
  attachments?: ResolvedAttachment[];
}

/** 텍스트 첨부를 모델에 보낼 때의 본문. 파일 이름을 머리말로 붙인다. */
export function formatTextAttachment(name: string, text: string): string {
  return `[첨부 파일: ${name}]\n${text}`;
}

/** user 메시지의 첨부 목록. assistant 메시지이거나 첨부가 없으면 빈 배열. */
export function userAttachments(message: LlmMessage): ResolvedAttachment[] {
  return message.role === "user" ? (message.attachments ?? []) : [];
}

export interface AgentRunParams {
  model: string;
  system: string;
  history: LlmMessage[];
  tools: ToolDef[];
  /** 도구 실행 최대 횟수. 마지막 한 번은 도구 없이 최종 답변만 받는다. */
  maxRounds: number;
  executeTool: (call: ToolCall) => Promise<ToolOutput>;
  /** 이 시각(epoch ms) 이후에는 재시도하지 않는다. runAgentLoop가 정한다. */
  deadline: number;
  /** 모델 응답을 받을 때마다 토큰 사용량을 알린다(도구 단계마다 한 번). 선택. */
  onUsage?: (usage: LlmUsage) => void;
}

/** 모델 호출 한 번의 토큰 사용량 */
export interface LlmUsage {
  provider: Provider;
  model: string;
  /** 입력 토큰(캐시 읽기·쓰기 포함) */
  inputTokens: number;
  /** 출력 토큰(추론 토큰 포함) */
  outputTokens: number;
}

/** 숫자가 아니거나 음수면 0. 응답에 usage가 빠져도 기록이 깨지지 않게 한다. */
export function tokenCount(...values: unknown[]): number {
  return values.reduce<number>(
    (sum, value) =>
      sum + (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0),
    0,
  );
}

/** provider API가 오류 응답을 돌려줬을 때 던진다. 응답 본문은 로그에만 남기고 여기에는 담지 않는다. */
export class LlmApiError extends Error {
  readonly provider: string;
  readonly status?: number;

  constructor(provider: string, status?: number) {
    super(`${provider} API 오류 (${status ?? "연결 실패"})`);
    this.name = "LlmApiError";
    this.provider = provider;
    this.status = status;
  }
}

/** 같은 요청을 다시 보내면 성공할 수 있는 일시적 오류 상태 코드 (529는 Anthropic 과부하) */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504, 529]);

export function isRetryableStatus(status: number | undefined): boolean {
  return status !== undefined && RETRYABLE_STATUSES.has(status);
}

export const TRUNCATED_NOTICE =
  "(응답이 길이 제한에 걸려 중단됐어요. 요청을 더 작게 나눠 주세요.)";

export const REFUSED_MESSAGE = "이 요청에는 답변할 수 없어요.";

export function exhaustedMessage(maxRounds: number): string {
  return `도구 실행 한도(${maxRounds}회) 안에 작업을 마치지 못했어요. 요청을 더 작게 나눠 주세요.`;
}
