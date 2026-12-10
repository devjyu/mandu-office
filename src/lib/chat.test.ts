import { describe, expect, it } from "vitest";
import {
  AGENT_IDS,
  AGENT_LABELS,
  AGENT_TAGS,
  DELEGATE_TARGETS,
  DELEGATE_TARGET_SUMMARY,
  TAG_AGENTS,
  isDelegateTarget,
  resolveAgentForMessage,
} from "@/lib/chat";

describe("에이전트 registry", () => {
  it("모든 에이전트에 라벨과 태그가 있다", () => {
    for (const id of AGENT_IDS) {
      expect(AGENT_LABELS[id]).toMatch(/\S+ \S+/);
      expect(AGENT_TAGS[id]).toMatch(/^#\S+$/);
    }
    expect(new Set(Object.values(AGENT_TAGS)).size).toBe(AGENT_IDS.length);
  });

  it("위임 대상은 데브·픽시·만두를 제외한다", () => {
    expect(DELEGATE_TARGETS).toEqual(["merry", "kanu", "dubu", "hodu", "uyu", "tudy"]);
    expect(isDelegateTarget("mandu")).toBe(false);
    expect(isDelegateTarget("merry")).toBe(true);
    expect(DELEGATE_TARGET_SUMMARY).toBe(
      "merry(웨딩), kanu(일정·인맥), dubu(반려견), hodu(재테크), uyu(운동·건강), tudy(자격증 공부)",
    );
  });

  it("TAG_AGENTS는 registry 순서를 따른다", () => {
    expect(TAG_AGENTS.map(([, id]) => id)).toEqual(AGENT_IDS);
  });
});

describe("resolveAgentForMessage", () => {
  it("앞 공백을 무시하고 태그로 에이전트를 고른다", () => {
    expect(resolveAgentForMessage("  #메리 드레스 투어", "general")).toBe("merry");
    expect(resolveAgentForMessage("#데브 CI 봐 줘", "general")).toBe("dev");
  });

  it("태그가 없으면 방의 기본 에이전트가 답한다", () => {
    expect(resolveAgentForMessage("안녕", "general")).toBe("mandu");
    expect(resolveAgentForMessage("안녕", "dev")).toBe("dev");
  });

  it("문장 중간의 태그는 무시한다", () => {
    expect(resolveAgentForMessage("오늘 #메리 일정", "general")).toBe("mandu");
  });
});
