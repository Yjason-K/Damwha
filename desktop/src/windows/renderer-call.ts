/**
 * 담화 화면이 붙은 창에 거는 렌더러 호출 (이슈 107 DCS-7). main.ts가 창을 잎으로 준다.
 *
 * 죽은 렌더러의 `executeJavaScript`는 거부도 해결도 하지 않는다(#145). 호출 **도중** 죽어도 같아서, 상한이 없는
 * 호출(감지의 `start`)은 상태 기계의 60초를 다 쓰고서야 끝났다. 그래서 죽는 순간 거부한다.
 */
export interface LiveRenderer {
  isDestroyed(): boolean;
  /** `webContents.isCrashed()`. 파괴된 창에서는 던진다. */
  isCrashed(): boolean;
  run(script: string, userGesture?: boolean): Promise<unknown>;
  onGone(listener: () => void): () => void;
}

/** 새로고침으로 렌더러가 다시 뜨면 다시 참이 된다. */
export function isRendererAlive(target: LiveRenderer | null): target is LiveRenderer {
  return target !== null && !target.isDestroyed() && !target.isCrashed();
}

export interface RunOptions {
  /**
   * 호출자가 포기하는 순간(#192). 멈춘(죽지 않은) 렌더러에는 거부도 gone도 오지 않으므로, 호출자의 상한이 이것을
   * 끊어야 리스너가 그 자리에서 떨어진다. 필수다 — 상한 없는 호출을 타입이 막는다.
   */
  signal: AbortSignal;
  userGesture?: boolean;
}

export function runUntilGone(target: LiveRenderer | null, script: string, opts: RunOptions): Promise<unknown> {
  if (target === null || target.isDestroyed()) return Promise.reject(new Error("담화 화면이 붙어 있지 않아요."));
  if (target.isCrashed()) return Promise.reject(new Error("담화 화면의 렌더러가 죽었어요."));
  const { signal } = opts;
  if (signal.aborted) return Promise.reject(new Error("담화 화면 호출을 포기했어요."));
  return new Promise((resolve, reject) => {
    let settled = false;
    const off = target.onGone(() => {
      done();
      reject(new Error("담화 화면의 렌더러가 죽었어요."));
    });
    const onAbort = () => {
      done();
      reject(new Error("담화 화면 호출을 포기했어요."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    function done(): void {
      settled = true;
      signal.removeEventListener("abort", onAbort);
      off();
    }
    // 파괴된 webContents의 executeJavaScript는 동기로 던진다. 부른 직후 포기했거나 렌더러가 죽었으면 보내지
    // 않는다 — 이미 거부된 start가 녹음을 시작하면 안 된다.
    Promise.resolve()
      .then(() => (settled ? undefined : target.run(script, opts.userGesture ?? false)))
      .then(resolve, reject)
      .finally(done);
  });
}
