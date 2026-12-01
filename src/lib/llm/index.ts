import type { AgentId } from "@/lib/chat";
import { runClaude } from "./anthropic";
import { runGemini } from "./gemini";
import { runOpenAI } from "./openai";
import type { AgentRunParams, Provider } from "./types";

export {
  LlmApiError,
  type AgentRunParams,
  type Provider,
  type ToolCall,
  type ToolDef,
  type ToolOutput,
} from "./types";

const DEFAULT_CLAUDE_MODEL = "claude-sonnet-4-20250514";

/** 에이전트별 모델 지정 환경변수. 값 형식은 `provider:모델ID`(예: openai:<모델 ID>). */
const MODEL_ENV: Record<AgentId, string> = {
  dev: "DEV_MODEL",
  mandu: "MANDU_MODEL",
  merry: "MERRY_MODEL",
  kanu: "KANU_MODEL",
  dubu: "DUBU_MODEL",
  hodu: "HODU_MODEL",
  uyu: "UYU_MODEL",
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

/** 에이전트에 지정된 provider의 도구 호출 루프를 실행한다. */
export function runAgentLoop(
  agent: AgentId,
  params: Omit<AgentRunParams, "model">,
): Promise<string> {
  const { provider, model } = resolveModel(agent);
  const full: AgentRunParams = { ...params, model };
  switch (provider) {
    case "openai":
      return runOpenAI(full);
    case "gemini":
      return runGemini(full);
    default:
      return runClaude(full);
  }
}
