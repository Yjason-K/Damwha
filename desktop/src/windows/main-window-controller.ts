import type { ShellStatus } from "./shell-window";

/**
 * 메인 창과 그 창에 담화 화면이 붙었는가를 **소유**한다 (이슈 #177 1단계, 스펙
 * docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md §7).
 *
 * 예전에는 `win`·`attachedWindow`·`updateAttached`가 main.ts 전역이었다. main.ts는 electron을 값으로
 * import해 vitest가 부를 수 없으므로, 그 셋을 누가 언제 바꾸는지는 테스트로 고정되지 않았다. 창을 만들고
 * 셸 화면을 거는 잎은 main.ts가 주입한다.
 *
 * 세 상태의 뜻:
 * - current: 지금의 메인 창. 파괴 판정(isDestroyed)은 부르는 쪽이 한다.
 * - attached: 담화 화면을 붙여 둔 창. boolean이 아니라 **창 자체**를 드는 이유는 shell-latch.ts에 있다 —
 *   창이 닫히거나 갈리면 이 값은 자동으로 낡고, mayRenderShell이 그것을 본다. boolean 래치는
 *   자기가 기술하는 창보다 오래 살아서, 창을 한 번 닫으면 그 뒤 어떤 상태도 화면에 닿지
 *   못했다 (Task 12 리뷰 Critical-1).
 * - updateTarget: 담화 화면이 **실제로** 붙은 창 (Phase 6b-1 스펙 §4.4). attached는 loadURL 전에 서므로
 *   그 증거가 못 된다(스펙 §3-6).
 */
export interface MainWindowHost<W> {
  create(): W;
  onClosed(win: W, cb: () => void): void;
  showStatus(target: W, status: ShellStatus): Promise<void>;
}

/** beginAttach가 준 표. 그 뒤 showShell이나 다른 beginAttach가 오면 낡는다. */
export interface AttachToken<W> {
  readonly target: W;
  readonly generation: number;
}

export interface MainWindowController<W> {
  /** 창을 만들고 current로 세운다. 창 생성은 이 한 자리뿐이다. */
  open(): W;
  current(): W | null;
  attached(): W | null;
  updateTarget(): W | null;
  /** 셸 화면을 건다. 래치를 내려야 그 뒤의 상태 변화가 이 화면에 닿는다. */
  showShell(target: W, status: ShellStatus): Promise<void>;
  /**
   * attached를 올린다. loadURL이 끝난 뒤에 올리면 그 사이에
   * 들어온 상태 갱신이 방금 붙인 앱 화면을 준비 화면으로 되돌린다.
   */
  beginAttach(target: W): AttachToken<W>;
  /**
   * loadURL이 **성공한 뒤** 부른다. 그 사이 showShell도 다른 beginAttach도 없었으면 updateTarget을 올리고 true.
   * 창이 아니라 세대로 판정한다(#192) — 창만 보면 셸로 되돌린 뒤 같은 창을 다시 붙이는 사이 끝난 앞 load가 통과한다.
   */
  finishAttach(token: AttachToken<W>): boolean;
}

export function createMainWindowController<W>(host: MainWindowHost<W>): MainWindowController<W> {
  let current: W | null = null;
  let attached: W | null = null;
  let updateTarget: W | null = null;
  /** showShell·beginAttach마다 오른다. */
  let generation = 0;

  return {
    open() {
      const created = host.create();
      current = created;
      host.onClosed(created, () => {
        if (current === created) current = null;
      });
      return created;
    },
    current: () => current,
    attached: () => attached,
    updateTarget: () => updateTarget,
    showShell(target, status) {
      generation++;
      attached = null;
      updateTarget = null;
      return host.showStatus(target, status);
    },
    beginAttach(target) {
      attached = target;
      return { target, generation: ++generation };
    },
    finishAttach(token) {
      // 새 버전 알림이 "붙었다"로 읽는 것은 여기서부터다 — load가 성공했고, 그 사이 showShell이 이 창을 준비
      // 화면으로 되돌리지도, 다른 attach가 앞지르지도 않았을 때만 (Phase 6b-1 스펙 §3-6).
      if (token.generation !== generation) return false;
      updateTarget = token.target;
      return true;
    },
  };
}

/**
 * 창을 다시 연 뒤 담화 화면을 붙이는 순서 (#189-11). 잎은 main.ts가 준다.
 *
 * 화면 주소를 기다리는 동안(dev는 Vite 준비를 최대 30초) 창이 닫히거나 새 창으로 갈리거나 종료가 시작될 수 있다.
 * 그래서 기다린 뒤에, 그리고 load가 끝난 뒤에 다시 `stillCurrent`를 본다 — 앞을 빼면 닫힌 창에 loadURL을 부르거나
 * 종료 화면을 앱 화면으로 덮고, 뒤를 빼면 이미 떠난 창을 "붙었다"고 알린다.
 *
 * begin → `await load` → finish의 await 경계는 하나다. `load`는 loadURL의 프라미스를 그대로 돌려줘야 한다.
 * 반환값은 load를 불렀는가.
 */
export interface ReattachSteps {
  /** 이 창이 아직 이 세대의 메인 창이고 종료 중이 아닌가. */
  stillCurrent(): boolean;
  target(): Promise<{ url: string } | { error: string }>;
  showError(error: string): Promise<void>;
  load(url: string): Promise<void>;
  /** 붙은 뒤에만 — 새 버전 알림·언어 브리지·감지 재평가. */
  attached(): void;
}

export async function attachRenderer<W>(
  ctrl: MainWindowController<W>,
  win: W,
  steps: ReattachSteps,
): Promise<boolean> {
  const renderer = await steps.target();
  if (!steps.stillCurrent()) return false;
  if ("error" in renderer) {
    await steps.showError(renderer.error);
    return false;
  }
  const token = ctrl.beginAttach(win);
  await steps.load(renderer.url);
  if (steps.stillCurrent() && ctrl.finishAttach(token)) steps.attached();
  return true;
}
