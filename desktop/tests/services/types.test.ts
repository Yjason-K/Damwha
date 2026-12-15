import { describe, expect, it } from "vitest";
import type { LaunchResult, QuitStopOutcome, StopOutcome } from "../../src/services/types";

/**
 * 주석으로만 지키던 규칙을 타입이 지키는지 본다 (#192). 판정은 `pnpm run lint`(tests/까지 tsc)가 한다 —
 * `@ts-expect-error` 아래 줄이 오류가 아니게 되면 "쓰이지 않는 @ts-expect-error"로 실패한다.
 */
describe("StopOutcome·LaunchResult의 규칙은 타입이 맡는다 (#192)", () => {
  it("깨끗한 정지는 사유도 남은 pid도 싣지 못한다", () => {
    const clean: StopOutcome = { stopped: true, leaked: [] };
    // @ts-expect-error — detail은 stopped:false일 때만
    const withDetail: StopOutcome = { stopped: true, leaked: [], detail: "왜" };
    // @ts-expect-error — 깨끗하다면서 남은 pid가 있을 수 없다
    const withLeak: StopOutcome = { stopped: true, leaked: [42] };
    const dirty: StopOutcome = { stopped: false, leaked: [42], detail: "고아" };
    expect([clean, withDetail, withLeak, dirty]).toHaveLength(4);
  });

  it("cleanedUp은 종료 경로의 결과에만 있고, 서비스 어댑터의 결과에는 실을 수 없다", () => {
    // @ts-expect-error — 어댑터는 cleanedUp을 채우지 않는다
    const adapter: StopOutcome = { stopped: false, leaked: [], detail: "정리함", cleanedUp: true };
    const quit: QuitStopOutcome = { stopped: false, leaked: [], detail: "정리함", cleanedUp: true };
    // @ts-expect-error — 정리했다면 남은 pid가 없다
    const quitLeak: QuitStopOutcome = { stopped: false, leaked: [7], detail: "정리함", cleanedUp: true };
    // 어댑터의 결과는 그대로 종료 경로의 결과다
    const widened: QuitStopOutcome = { stopped: true, leaked: [] } satisfies StopOutcome;
    expect([adapter, quit, quitLeak, widened]).toHaveLength(4);
  });

  it("api의 주소와 기동 nonce는 함께 있거나 함께 없다", () => {
    const plain: LaunchResult = { handle: null, owned: true };
    const api: LaunchResult = { handle: null, owned: true, api: { origin: "http://127.0.0.1:3000", instance: "n" } };
    // @ts-expect-error — origin만 있는 api는 없다
    const half: LaunchResult = { handle: null, owned: true, api: { origin: "http://127.0.0.1:3000" } };
    expect([plain, api, half]).toHaveLength(3);
  });
});
