import { describe, expect, it, vi } from "vitest";

import { createPlaybackGuard } from "./playback-guard";

const abort = () => new DOMException("interrupted", "AbortError");
const unsupported = () => new DOMException("no source", "NotSupportedError");

describe("createPlaybackGuard (이슈 100)", () => {
  it("재생 시도의 play() 거절을 한 번 알린다", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    const attempt = g.start();
    g.rejected(attempt, unsupported());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("AbortError(일시정지·교체로 끊긴 play)는 알리지 않는다", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    g.rejected(g.start(), abort());
    expect(onFail).not.toHaveBeenCalled();
  });

  it("재생 중에 난 미디어 오류도 알린다 — play()가 이미 성공한 뒤", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    g.start();
    g.mediaError();
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("재생을 요청하지 않았을 때의 미디어 오류(미리 불러오기 실패)는 알리지 않는다", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    g.mediaError();
    g.start();
    g.stop();
    g.mediaError();
    expect(onFail).not.toHaveBeenCalled();
  });

  it("같은 시도의 미디어 오류와 play() 거절은 한 번만 알린다", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    const attempt = g.start();
    g.mediaError();
    g.rejected(attempt, unsupported());
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("멈춘 뒤나 새 시도가 시작된 뒤 도착한 옛 시도의 거절은 무시한다", () => {
    const onFail = vi.fn();
    const g = createPlaybackGuard(onFail);
    const old = g.start();
    g.stop(); // 일시정지, 또는 status가 바뀌어 <audio>가 리마운트되며 playing이 풀림
    g.rejected(old, unsupported());
    const old2 = g.start();
    g.start(); // 다시 재생
    g.rejected(old2, unsupported());
    expect(onFail).not.toHaveBeenCalled();
  });
});
