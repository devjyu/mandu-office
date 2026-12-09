import type { AgentId } from "@/lib/chat";
import { runClaude } from "./anthropic";
import { runGemini } from "./gemini";
import { runOpenAI } from "./openai";
import {
  isRetryableStatus,
  LlmApiError,
  type AgentRunParams,
  type Provider,
} from "./types";

export {
  LlmApiError,
  type AgentRunParams,
  type LlmMessage,
  type Provider,
  type ToolCall,
  type ToolDef,
  type ToolOutput,
} from "./types";

const DEFAULT_CLAUDE_MODEL = "claude-sonnet-4-20250514";

/** 한 번의 에이전트 실행에 쓸 수 있는 전체 시간. route의 maxDuration(300초)보다 짧게 잡는다. */
const RUN_BUDGET_MS = 240_000;
/** 대체 모델로 다시 실행하려면 최소한 이만큼은 남아 있어야 한다. */
const MIN_FALLBACK_MS = 20_000;

/**
 * 한 요청의 전체 실행 예산이 끝나는 시각(epoch ms)을 새로 만든다.
 * 만두와 하위 에이전트처럼 한 요청 안에서 여러 번 실행할 때는 이 값을 한 번만 만들어 공유한다.
 */
export function newRunDeadline(): number {
  return Date.now() + RUN_BUDGET_MS;
}

/** 에이전트별 모델 지정 환경변수. 값 형식은 `provider:모델ID`(예: openai:<모델 ID>). */
const MODEL_ENV: Record<AgentId, string> = {
  dev: "DEV_MODEL",
  pixie: "PIXIE_MODEL",
  mandu: "MANDU_MODEL",
  merry: "MERRY_MODEL",
  kanu: "KANU_MODEL",
  dubu: "DUBU_MODEL",
  hodu: "HODU_MODEL",
  uyu: "UYU_MODEL",
};

/**
 * 에이전트별 대체 모델 환경변수. 값은 모델 ID 또는 `provider:모델ID`이고,
 * provider는 기본 모델과 같아야 한다.
 */
const FALLBACK_ENV: Record<AgentId, string> = {
  dev: "DEV_FALLBACK_MODEL",
  pixie: "PIXIE_FALLBACK_MODEL",
  mandu: "MANDU_FALLBACK_MODEL",
  merry: "MERRY_FALLBACK_MODEL",
  kanu: "KANU_FALLBACK_MODEL",
  dubu: "DUBU_FALLBACK_MODEL",
  hodu: "HODU_FALLBACK_MODEL",
  uyu: "UYU_FALLBACK_MODEL",
};

const PROVIDERS: ReadonlySet<string> = new Set(["claude", "openai", "gemini"]);

export interface ModelSpec {
  provider: Provider;
  model: string;
}

/**
 * 에이전트가 쓸 provider와 모델을 정한다.
 * - 환경변수가 비어 있으면 Claude(CLAUDE_MODEL)를 쓴다.
 * - `provider:모델ID` 형식이면 해당 provider를 쓴다.
 * - provider 접두사가 없으면 값 전체를 Claude 모델 ID로 본다.
 */
export function resolveModel(agent: AgentId): ModelSpec {
  const envName = MODEL_ENV[agent];
  const raw = process.env[envName]?.trim();
  if (!raw) {
    return {
      provider: "claude",
      model: process.env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL,
    };
  }

  const separator = raw.indexOf(":");
  if (separator > 0) {
    const prefix = raw.slice(0, separator).trim().toLowerCase();
    if (PROVIDERS.has(prefix)) {
      const model = raw.slice(separator + 1).trim();
      if (!model) {
        throw new Error(`${envName}에 모델 ID가 비어 있습니다: ${raw}`);
      }
      return { provider: prefix as Provider, model };
    }
  }
  return { provider: "claude", model: raw };
}

/**
 * 대체 모델을 정한다. 없거나 설정이 잘못되면 null (대체 없이 원래 오류를 그대로 낸다).
 * - provider 접두사가 없으면 기본 모델과 같은 provider의 모델 ID로 본다.
 * - 기본 모델과 provider가 다르면 경고 로그를 남기고 무시한다.
 */
function resolveFallbackModel(agent: AgentId, provider: Provider): ModelSpec | null {
  const envName = FALLBACK_ENV[agent];
  const raw = process.env[envName]?.trim();
  if (!raw) return null;

  let model = raw;
  const separator = raw.indexOf(":");
  if (separator > 0) {
    const prefix = raw.slice(0, separator).trim().toLowerCase();
    if (PROVIDERS.has(prefix)) {
      if (prefix !== provider) {
        console.warn(
          `[llm] ${envName}의 provider(${prefix})가 기본 모델(${provider})과 달라 무시합니다.`,
        );
        return null;
      }
      model = raw.slice(separator + 1).trim();
    }
  }
  if (!model) {
    console.warn(`[llm] ${envName}에 모델 ID가 비어 있어 무시합니다.`);
    return null;
  }
  return { provider, model };
}

function dispatch(spec: ModelSpec, params: Omit<AgentRunParams, "model">): Promise<string> {
  const full: AgentRunParams = { ...params, model: spec.model };
  switch (spec.provider) {
    case "openai":
      return runOpenAI(full);
    case "gemini":
      return runGemini(full);
    default:
      return runClaude(full);
  }
}

/**
 * 에이전트에 지정된 provider의 도구 호출 루프를 실행한다.
 *
 * `deadline`(epoch ms)을 넘기면 그 시각까지만 실행한다. 한 요청 안에서 여러 에이전트가
 * 같은 예산을 나눠 쓸 때 사용한다. 생략하면 지금부터 전체 예산(240초)을 쓴다.
 * 넘긴 값이 전체 예산을 넘어도 지금부터 240초까지로 제한한다.
 *
 * 기본 모델이 재시도 후에도 일시 오류(429/5xx)로 실패하면 *_FALLBACK_MODEL로 처음부터 한 번 더 실행한다.
 * 단, 도구가 한 번이라도 실행됐다면 중복 실행(add_task, create_pr 등)을 막기 위해 대체 실행하지 않는다.
 */
export async function runAgentLoop(
  agent: AgentId,
  params: Omit<AgentRunParams, "model" | "deadline"> & { deadline?: number },
): Promise<string> {
  const { deadline: requestedDeadline, ...rest } = params;
  const maxDeadline = newRunDeadline();
  const deadline =
    requestedDeadline !== undefined && Number.isFinite(requestedDeadline)
      ? Math.min(requestedDeadline, maxDeadline)
      : maxDeadline;
  const primary = resolveModel(agent);

  let toolsRan = false;
  const executeTool: AgentRunParams["executeTool"] = (call) => {
    toolsRan = true;
    return rest.executeTool(call);
  };
  const runParams = { ...rest, executeTool, deadline };

  try {
    return await dispatch(primary, runParams);
  } catch (error) {
    if (!(error instanceof LlmApiError) || !isRetryableStatus(error.status)) {
      throw error;
    }
    if (toolsRan) {
      console.error(
        `[llm] ${agent}: 도구 실행 후 일시 오류(${error.status})가 나 대체 모델을 쓰지 않습니다.`,
      );
      throw error;
    }
    const fallback = resolveFallbackModel(agent, primary.provider);
    if (!fallback || fallback.model === primary.model) throw error;
    if (deadline - Date.now() < MIN_FALLBACK_MS) {
      console.error(`[llm] ${agent}: 남은 시간이 부족해 대체 모델을 쓰지 않습니다.`);
      throw error;
    }

    console.warn(
      `[llm] ${agent}: ${primary.model} 실패(${error.status}) → 대체 모델 ${fallback.model}로 재실행`,
    );
    return dispatch(fallback, runParams);
  }
}
