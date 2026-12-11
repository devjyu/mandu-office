import { afterEach, describe, expect, it, vi } from "vitest";
import { collabTargetsFor, type DelegationTrace } from "@/lib/chat";
import {
  FINAL_ANSWER_RESERVE_MS,
  MAX_BRIEF_LENGTH,
  MAX_DELEGATIONS_PER_REQUEST,
  MAX_TRACE_REPLY_LENGTH,
  MIN_DELEGATION_BUDGET_MS,
  REQUEST_DEADLINE_MS,
  SUBAGENT_TIMEOUT_MS,
  collectTraces,
  createDelegationContext,
  createTrace,
  parseAskAgentInput,
  parseDelegations,
  recordTrace,
  reserveDelegation,
  truncate,
} from "./delegation";

function makeTrace(overrides: Partial<DelegationTrace> = {}): DelegationTrace {
  return {
    agent: "merry",
    brief: "brief",
    reply: "reply",
    status: "ok",
    ms: 100,
    ...overrides,
  };
}

describe("truncate", () => {
  it("max 이하면 그대로 돌려준다", () => {
    expect(truncate("abc", 5)).toBe("abc");
    expect(truncate("abc", 3)).toBe("abc");
  });

  it("max를 넘으면 max 글자로 줄이고 끝에 …을 붙인다", () => {
    const result = truncate("abcdef", 4);
    expect(result).toBe("abc…");
    expect(Array.from(result)).toHaveLength(4);
  });

  it("서러게이트 쌍(이모지)을 중간에서 자르지 않는다", () => {
    expect(truncate("😀😀😀", 2)).toBe("😀…");
  });
});

const MANDU_TARGETS = collabTargetsFor("mandu");

describe("parseAskAgentInput", () => {
  it("올바른 입력을 통과시키고 brief를 trim한다", () => {
    expect(parseAskAgentInput({ agent: "kanu", brief: "  일정 확인  " }, MANDU_TARGETS)).toEqual({
      ok: true,
      agent: "kanu",
      brief: "일정 확인",
    });
  });

  it.each(["dev", "mandu", "unknown", "", 123, null, undefined])(
    "위임할 수 없는 agent(%j)는 거부한다",
    (agent) => {
      const result = parseAskAgentInput({ agent, brief: "내용" }, MANDU_TARGETS);
      expect(result.ok).toBe(false);
    },
  );

  it.each(["", "   ", 123, null, undefined])(
    "비어 있거나 문자열이 아닌 brief(%j)는 거부한다",
    (brief) => {
      const result = parseAskAgentInput({ agent: "merry", brief }, MANDU_TARGETS);
      expect(result.ok).toBe(false);
    },
  );

  it("brief가 최대 길이면 통과하고 1자 넘으면 거부한다", () => {
    expect(
      parseAskAgentInput({ agent: "hodu", brief: "a".repeat(MAX_BRIEF_LENGTH) }, MANDU_TARGETS).ok,
    ).toBe(true);
    expect(
      parseAskAgentInput({ agent: "hodu", brief: "a".repeat(MAX_BRIEF_LENGTH + 1) }, MANDU_TARGETS).ok,
    ).toBe(false);
  });

  it("전문 에이전트는 자기를 뺀 동료와 만두에게만 물을 수 있다", () => {
    const merry = collabTargetsFor("merry");
    expect(parseAskAgentInput({ agent: "hodu", brief: "예산" }, merry).ok).toBe(true);
    expect(parseAskAgentInput({ agent: "mandu", brief: "일정" }, merry).ok).toBe(true);
    expect(parseAskAgentInput({ agent: "merry", brief: "나" }, merry).ok).toBe(false);
    expect(parseAskAgentInput({ agent: "dev", brief: "코드" }, merry).ok).toBe(false);
    expect(collabTargetsFor("dev")).toEqual([]);
  });

  it("길이는 trim한 뒤 기준으로 검사한다", () => {
    const brief = ` ${"a".repeat(MAX_BRIEF_LENGTH)} `;
    expect(parseAskAgentInput({ agent: "uyu", brief }, MANDU_TARGETS).ok).toBe(true);
  });
});

describe("createTrace", () => {
  it("brief와 reply를 각각의 최대 길이로 줄인다", () => {
    const trace = createTrace({
      agent: "dubu",
      brief: "b".repeat(MAX_BRIEF_LENGTH + 100),
      reply: "r".repeat(MAX_TRACE_REPLY_LENGTH + 100),
      status: "ok",
      ms: 10,
    });
    expect(Array.from(trace.brief)).toHaveLength(MAX_BRIEF_LENGTH);
    expect(trace.brief.endsWith("…")).toBe(true);
    expect(Array.from(trace.reply)).toHaveLength(MAX_TRACE_REPLY_LENGTH);
    expect(trace.reply.endsWith("…")).toBe(true);
  });

  it("짧은 값은 그대로 두고 나머지 필드를 유지한다", () => {
    expect(
      createTrace({
        agent: "merry",
        brief: "a",
        reply: "b",
        status: "timeout",
        ms: 5,
      }),
    ).toEqual({ agent: "merry", brief: "a", reply: "b", status: "timeout", ms: 5 });
  });

  it("ms를 반올림하고 음수·비정상 값은 0으로 만든다", () => {
    const ms = (value: number) =>
      createTrace({ agent: "merry", brief: "a", reply: "b", status: "ok", ms: value }).ms;
    expect(ms(12.6)).toBe(13);
    expect(ms(-5)).toBe(0);
    expect(ms(Number.NaN)).toBe(0);
    expect(ms(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("parseDelegations", () => {
  it("배열이 아니면 undefined", () => {
    expect(parseDelegations(undefined)).toBeUndefined();
    expect(parseDelegations(null)).toBeUndefined();
    expect(parseDelegations("x")).toBeUndefined();
    expect(parseDelegations({})).toBeUndefined();
  });

  it("빈 배열이면 undefined", () => {
    expect(parseDelegations([])).toBeUndefined();
  });

  it("올바른 항목을 그대로 돌려준다", () => {
    const trace = makeTrace({ ms: 12.5 });
    expect(parseDelegations([trace])).toEqual([trace]);
  });

  it("형식이 맞지 않는 항목은 버린다", () => {
    const good = makeTrace({ agent: "kanu" });
    const result = parseDelegations([
      null,
      "문자열",
      42,
      { ...good, agent: "dev" },
      { ...good, status: "unknown" },
      { ...good, brief: 1 },
      { ...good, reply: undefined },
      good,
    ]);
    expect(result).toEqual([good]);
  });

  it("유효한 항목이 하나도 없으면 undefined", () => {
    expect(parseDelegations([{ agent: "dev" }, null])).toBeUndefined();
  });

  it("ms가 숫자가 아니거나 음수면 0으로 만든다", () => {
    const [a, b, c, d] = parseDelegations([
      { ...makeTrace(), ms: "100" },
      { ...makeTrace(), ms: -5 },
      { ...makeTrace(), ms: Number.NaN },
      { ...makeTrace(), ms: undefined },
    ]) ?? [];
    expect([a?.ms, b?.ms, c?.ms, d?.ms]).toEqual([0, 0, 0, 0]);
  });

  it("앞의 건수 상한(위임 최대 건수의 2배)까지만 읽는다", () => {
    const items = Array.from({ length: MAX_DELEGATIONS_PER_REQUEST * 3 }, () =>
      makeTrace(),
    );
    expect(parseDelegations(items)).toHaveLength(MAX_DELEGATIONS_PER_REQUEST * 2);
  });
});

describe("createDelegationContext", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("깊이 0, 건수 0, 빈 트레이스로 시작한다", () => {
    const ctx = createDelegationContext(1_000);
    expect(ctx).toEqual({ depth: 0, count: 0, traces: [], deadline: 1_000 });
  });

  it("deadline을 생략하면 지금 + 요청 제한 시간으로 정한다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T00:00:00Z"));
    const ctx = createDelegationContext();
    expect(ctx.deadline).toBe(Date.now() + REQUEST_DEADLINE_MS);
  });
});

describe("reserveDelegation", () => {
  const now = 1_000_000;

  it("여유가 충분하면 슬롯과 하위 에이전트 제한 시간을 돌려주고 건수를 올린다", () => {
    const ctx = createDelegationContext(now + REQUEST_DEADLINE_MS);
    expect(reserveDelegation(ctx, now)).toEqual({
      ok: true,
      slot: 0,
      timeoutMs: SUBAGENT_TIMEOUT_MS,
    });
    expect(ctx.count).toBe(1);
    expect(reserveDelegation(ctx, now)).toMatchObject({ ok: true, slot: 1 });
    expect(ctx.count).toBe(2);
  });

  it("위임받은 에이전트(깊이 1)는 다시 위임할 수 없다", () => {
    const ctx = createDelegationContext(now + REQUEST_DEADLINE_MS);
    ctx.depth = 1;
    const result = reserveDelegation(ctx, now);
    expect(result.ok).toBe(false);
    expect(ctx.count).toBe(0);
  });

  it("최대 건수에 도달하면 거부하고 건수를 올리지 않는다", () => {
    const ctx = createDelegationContext(now + REQUEST_DEADLINE_MS);
    for (let i = 0; i < MAX_DELEGATIONS_PER_REQUEST; i++) {
      expect(reserveDelegation(ctx, now).ok).toBe(true);
    }
    const result = reserveDelegation(ctx, now);
    expect(result.ok).toBe(false);
    expect(ctx.count).toBe(MAX_DELEGATIONS_PER_REQUEST);
  });

  it("남은 시간이 최종 답변 예비 시간 + 최소 예산보다 적으면 거부한다", () => {
    const threshold = FINAL_ANSWER_RESERVE_MS + MIN_DELEGATION_BUDGET_MS;
    const tooLate = createDelegationContext(now + threshold - 1);
    expect(reserveDelegation(tooLate, now).ok).toBe(false);
    expect(tooLate.count).toBe(0);

    const justEnough = createDelegationContext(now + threshold);
    expect(reserveDelegation(justEnough, now)).toEqual({
      ok: true,
      slot: 0,
      timeoutMs: MIN_DELEGATION_BUDGET_MS,
    });
  });

  it("남은 시간이 적으면 하위 에이전트 제한 시간을 그만큼 줄인다", () => {
    const ctx = createDelegationContext(now + FINAL_ANSWER_RESERVE_MS + 40_000);
    expect(reserveDelegation(ctx, now)).toMatchObject({ ok: true, timeoutMs: 40_000 });
  });

  it("이미 마감이 지났으면 거부한다", () => {
    const ctx = createDelegationContext(now - 1);
    expect(reserveDelegation(ctx, now).ok).toBe(false);
  });
});

describe("recordTrace / collectTraces", () => {
  it("기록된 트레이스가 없으면 undefined", () => {
    const ctx = createDelegationContext(0);
    expect(collectTraces(ctx)).toBeUndefined();
  });

  it("끝나지 않은 슬롯은 건너뛰고 슬롯 순서대로 모은다", () => {
    const ctx = createDelegationContext(0);
    const first = makeTrace({ agent: "merry" });
    const third = makeTrace({ agent: "uyu" });
    recordTrace(ctx, 2, third);
    expect(collectTraces(ctx)).toEqual([third]);
    recordTrace(ctx, 0, first);
    expect(collectTraces(ctx)).toEqual([first, third]);
  });
});
