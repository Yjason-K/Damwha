import { describe, expect, it } from "vitest";
import {
  SILENCE_HINT_MS,
  STALL_MS,
  SystemAudioHealth,
} from "./system-audio-health";

/**
 * 시스템 오디오의 정체와 무음 (이슈 107 DCS-6). 헬퍼는 aggregate가 도는 동안 재생이 없어도 0을 흘린다 — 그래서
 * "바이트가 안 온다"(정체, 장애)와 "0만 온다"(재생 없음이거나 TCC 거부, 확인 안내)는 다른 신호다.
 */
const zeros = (n: number) => new Uint8Array(n);
const sound = () => new Uint8Array([0, 0, 1, 0]);

describe("SystemAudioHealth", () => {
  it("is healthy before start and ignores bytes that arrive before it", () => {
    const h = new SystemAudioHealth();
    h.onBytes(sound(), 0);
    expect(h.check(100_000)).toEqual({ stalled: false, silent: false });
    h.start(100_000);
    expect(h.check(100_000 + STALL_MS)).toEqual({
      stalled: true,
      silent: false,
    });
  });

  it("calls a gap of STALL_MS without bytes a stall, and one ms less not", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    h.onBytes(sound(), 1_000);
    expect(h.check(1_000 + STALL_MS - 1).stalled).toBe(false);
    expect(h.check(1_000 + STALL_MS).stalled).toBe(true);
  });

  it("recovers as soon as bytes flow again", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    expect(h.check(STALL_MS).stalled).toBe(true);
    h.onBytes(zeros(320), STALL_MS + 10);
    expect(h.check(STALL_MS + 10).stalled).toBe(false);
  });

  it("does not count an empty chunk as progress", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    h.onBytes(new Uint8Array(0), 4_000);
    expect(h.check(STALL_MS).stalled).toBe(true);
  });

  it("hints silence after SILENCE_HINT_MS of exact zeros, not before", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    for (let t = 0; t <= SILENCE_HINT_MS; t += 1_000) h.onBytes(zeros(320), t);
    expect(h.check(SILENCE_HINT_MS - 1).silent).toBe(false);
    expect(h.check(SILENCE_HINT_MS)).toEqual({ stalled: false, silent: true });
  });

  it("clears the silence hint when a non-zero sample arrives", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    for (let t = 0; t <= SILENCE_HINT_MS; t += 1_000) h.onBytes(zeros(320), t);
    expect(h.check(SILENCE_HINT_MS).silent).toBe(true);
    h.onBytes(sound(), SILENCE_HINT_MS + 1);
    expect(h.check(SILENCE_HINT_MS + 1).silent).toBe(false);
  });

  it("reports a stall rather than silence when the bytes stop", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    expect(h.check(SILENCE_HINT_MS)).toEqual({ stalled: true, silent: false });
  });

  it("restarts the silence interval when a stalled stream resumes (Codex 리뷰 P2)", () => {
    // 1분 정체 뒤 0 청크가 오면, 받은 것이 없던 시간을 무음으로 세어 세션에 한 번뿐인 안내를 써 버렸다.
    const h = new SystemAudioHealth();
    h.start(0);
    h.onBytes(zeros(320), SILENCE_HINT_MS);
    expect(h.check(SILENCE_HINT_MS)).toEqual({ stalled: false, silent: false });
    h.onBytes(zeros(320), SILENCE_HINT_MS * 2 - 1);
    expect(h.check(SILENCE_HINT_MS * 2 - 1).silent).toBe(false);
  });

  it("counts any non-zero byte of an odd-length chunk as sound", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    // 정체로 다시 재지 않게 1초마다 0을 흘린 뒤, 끝에 홀수 길이 청크가 온다.
    for (let t = 1_000; t < SILENCE_HINT_MS; t += 1_000)
      h.onBytes(new Uint8Array([0, 0]), t);
    expect(h.check(SILENCE_HINT_MS).silent).toBe(true);
    h.onBytes(new Uint8Array([0, 0, 7]), SILENCE_HINT_MS);
    expect(h.check(SILENCE_HINT_MS).silent).toBe(false);
  });

  it("starts over on a second start", () => {
    const h = new SystemAudioHealth();
    h.start(0);
    expect(h.check(STALL_MS).stalled).toBe(true);
    h.start(100_000);
    expect(h.check(100_000)).toEqual({ stalled: false, silent: false });
  });
});
