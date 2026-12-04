/**
 * 담화 화면이 붙은 창에 거는 렌더러 호출 (이슈 107 DCS-7). electron을 import하지 않는다 — main.ts가 창을 잎으로 준다.
 *
 * 죽은 렌더러의 `executeJavaScript`는 거부도 해결도 하지 않는다(#145). 호출 **도중** 죽어도 같아서, 상한이 없는
 * 호출(감지의 `start`)은 상태 기계의 60초를 다 쓰고서야 끝났다. 그래서 죽는 순간 거부한다.
 */
export interface LiveRenderer {
  isDestroyed(): boolean;
  /** `webContents.isCrashed()`. 파괴된 창에서는 던지므로 `isDestroyed()` 뒤에만 부른다. */
  isCrashed(): boolean;
  run(script: string, userGesture?: boolean): Promise<unknown>;
  /** 렌더러가 죽거나 webContents가 파괴되면 부른다. 돌려주는 함수가 해제다. */
  onGone(listener: () => void): () => void;
}

/** 창이 있고, 파괴되지 않았고, 렌더러가 살아 있다. 새로고침으로 렌더러가 다시 뜨면 다시 참이 된다. */
export function isRendererAlive(target: LiveRenderer | null): target is LiveRenderer {
  return target !== null && !target.isDestroyed() && !target.isCrashed();
}

/**
 * 멈춘(죽지 않은) 렌더러에는 거부도 gone도 오지 않는다. 호출자의 상한이 지난 뒤에도 리스너가 남으면 2초 폴링마다 쌓이므로,
 * 그 상한들(묻기 3초, finish 75초, 상태 기계의 start 60초)보다 긴 이 시간에 포기하고 리스너를 뗀다.
 */
export const RENDERER_CALL_CAP_MS = 120_000;

export function runUntilGone(target: LiveRenderer | null, script: string, userGesture = false): Promise<unknown> {
  if (target === null || target.isDestroyed()) return Promise.reject(new Error("담화 화면이 붙어 있지 않아요."));
  if (target.isCrashed()) return Promise.reject(new Error("담화 화면의 렌더러가 죽었어요."));
  return new Promise((resolve, reject) => {
    const off = target.onGone(() => {
      done();
      reject(new Error("담화 화면의 렌더러가 죽었어요."));
    });
    const timer = setTimeout(() => {
      done();
      reject(new Error(`담화 화면이 ${RENDERER_CALL_CAP_MS}ms 동안 응답하지 않아요.`));
    }, RENDERER_CALL_CAP_MS);
    function done(): void {
      clearTimeout(timer);
      off();
    }
    // 파괴된 webContents의 executeJavaScript는 동기로 던진다 — then 안에서 불러 거부로 바꾼다.
    Promise.resolve()
      .then(() => target.run(script, userGesture))
      .then(resolve, reject)
      .finally(done);
  });
}
