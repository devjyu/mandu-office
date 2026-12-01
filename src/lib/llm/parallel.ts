import type { ToolOutput } from "./types";

/**
 * 한 라운드의 도구 호출을 동시에 실행하고, 결과를 호출 순서대로 돌려준다.
 *
 * 전부 끝날 때까지 기다린 뒤 실패한 것이 있으면 첫 오류를 던진다.
 * (한 도구가 던졌을 때 나머지가 백그라운드에서 계속 도는 상태로 남지 않게 한다)
 */
export async function runInParallel<T>(
  items: readonly T[],
  run: (item: T, index: number) => Promise<ToolOutput>,
): Promise<ToolOutput[]> {
  // async 래퍼로 감싸 run이 동기적으로 던져도 거부된 Promise로 다룬다.
  const settled = await Promise.allSettled(
    items.map(async (item, index) => run(item, index)),
  );

  const outputs: ToolOutput[] = [];
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason;
    outputs.push(result.value);
  }
  return outputs;
}
