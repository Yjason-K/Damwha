import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  describeChildGone,
  describeError,
  describeFailLoad,
  installMainErrorLogging,
} from "../../src/diagnostics/main-errors";

/**
 * main 프로세스의 오류를 supervisor.log에 남긴다 (이슈 107 DCS-7). 고치기 전에는 main의 예외·거부, GPU·유틸리티 자식의
 * 죽음, 화면 로드 실패가 어디에도 남지 않아 "앱이 이상했다"는 제보에 단서가 없었다.
 */
describe("describeError", () => {
  it("uses the stack of an Error", () => {
    const e = new Error("boom");
    expect(describeError(e)).toContain("Error: boom");
    expect(describeError(e)).toContain("main-errors.test");
  });

  it("describes non-Error values", () => {
    expect(describeError("text")).toBe("text");
    expect(describeError(42)).toBe("42");
    expect(describeError(undefined)).toBe("undefined");
    expect(describeError({ code: "E" })).toBe('{"code":"E"}');
  });

  it("never throws, even for values that refuse to become strings", () => {
    const hostile = {
      toString() {
        throw new Error("no");
      },
      toJSON() {
        throw new Error("no");
      },
    };
    expect(() => describeError(hostile)).not.toThrow();
    expect(describeError(Object.create(null))).toBe("{}");
  });

  it("caps a huge description", () => {
    expect(describeError("x".repeat(10_000)).length).toBeLessThanOrEqual(4_001);
  });
});

describe("installMainErrorLogging", () => {
  it("logs uncaught exceptions through the monitor — Electron's own handling stays", () => {
    const proc = new EventEmitter();
    const lines: string[] = [];
    installMainErrorLogging(proc, (l) => lines.push(l));
    // 모니터는 기본 처리(Electron의 오류 대화상자)를 바꾸지 않는다. `uncaughtException` 리스너를 달면 바뀐다.
    expect(proc.listenerCount("uncaughtException")).toBe(0);
    proc.emit("uncaughtExceptionMonitor", new Error("boom"), "uncaughtException");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^main 프로세스 예외 \(uncaughtException\) — Error: boom/);
  });

  it("logs unhandled rejections, including non-Error reasons", () => {
    const proc = new EventEmitter();
    const lines: string[] = [];
    installMainErrorLogging(proc, (l) => lines.push(l));
    proc.emit("unhandledRejection", "just a string", Promise.resolve());
    expect(lines).toEqual(["main 프로세스의 처리 안 된 거부 — just a string"]);
  });

  it("swallows a throwing logger so the handler itself cannot crash main", () => {
    const proc = new EventEmitter();
    installMainErrorLogging(proc, () => {
      throw new Error("disk");
    });
    expect(() => proc.emit("unhandledRejection", new Error("x"), Promise.resolve())).not.toThrow();
    expect(() => proc.emit("uncaughtExceptionMonitor", new Error("x"), "uncaughtException")).not.toThrow();
  });
});

describe("describeChildGone", () => {
  it("describes a dead GPU or utility process", () => {
    expect(describeChildGone({ type: "GPU", reason: "crashed", exitCode: 5 })).toBe(
      "자식 프로세스가 종료됐어요 — GPU (crashed, exitCode 5)",
    );
    expect(
      describeChildGone({ type: "Utility", reason: "oom", exitCode: -1, serviceName: "audio.mojom.AudioService" }),
    ).toBe("자식 프로세스가 종료됐어요 — Utility audio.mojom.AudioService (oom, exitCode -1)");
  });

  it("stays quiet on a clean exit — nothing died", () => {
    expect(describeChildGone({ type: "Utility", reason: "clean-exit", exitCode: 0 })).toBeNull();
  });
});

describe("describeFailLoad", () => {
  const base = {
    errorCode: -102,
    errorDescription: "ERR_CONNECTION_REFUSED",
    validatedURL: "http://127.0.0.1:3000/meetings?token=secret#x",
    isMainFrame: true,
  };

  it("describes a failed main-frame load without the query string", () => {
    const line = describeFailLoad(base);
    expect(line).toBe("화면을 불러오지 못했어요 — ERR_CONNECTION_REFUSED (-102) http://127.0.0.1:3000/meetings");
    expect(line).not.toContain("secret");
  });

  it("skips aborted navigations — a reload or a redirect, not a failure", () => {
    expect(describeFailLoad({ ...base, errorCode: -3, errorDescription: "ERR_ABORTED" })).toBeNull();
  });

  it("skips subframes", () => {
    expect(describeFailLoad({ ...base, isMainFrame: false })).toBeNull();
  });

  it("keeps a URL it cannot parse, minus anything after ? or #", () => {
    expect(describeFailLoad({ ...base, validatedURL: "not a url?x=1" })).toContain("not a url");
    expect(describeFailLoad({ ...base, validatedURL: "not a url?x=1" })).not.toContain("x=1");
  });
});
