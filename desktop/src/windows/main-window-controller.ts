import type { ShellStatus } from "./shell-window";

/**
 * 메인 창과 그 창에 담화 화면이 붙었는가를 **소유**한다 (이슈 #177 1단계, 스펙
 * docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md §7).
 *
 * 예전에는 `win`·`attachedWindow`·`updateAttached`가 main.ts 전역이었다. main.ts는 electron을 값으로
 * import해 vitest가 부를 수 없으므로, 그 셋을 누가 언제 바꾸는지는 테스트로 고정되지 않았다. 이 파일은
 * electron을 import하지 않는다 — 창을 만들고 셸 화면을 거는 잎은 main.ts가 주입한다.
 *
 * 세 상태의 뜻:
 * - current: 지금의 메인 창. 'closed'가 와야 내려간다. 파괴 판정(isDestroyed)은 부르는 쪽이 한다.
 * - attached: 담화 화면을 붙여 둔 창. boolean이 아니라 **창 자체**를 드는 이유는 shell-latch.ts에 있다 —
 *   창이 닫히거나 갈리면 이 값은 자동으로 낡고, mayRenderShell이 그것을 본다. boolean 래치는
 *   자기가 기술하는 창보다 오래 살아서, 창을 한 번 닫으면 그 뒤 어떤 상태도 화면에 닿지
 *   못했다 (Task 12 리뷰 Critical-1).
 * - updateTarget: 담화 화면이 **실제로** 붙은 창 (Phase 6b-1 스펙 §4.4). attached는 loadURL 전에 서므로
 *   그 증거가 못 된다(스펙 §3-6) — loadURL이 성공한 뒤에만 여기 둔다. showShell이 둘을 함께 지운다.
 */
export interface MainWindowHost<W> {
  /** 창을 만든다 (main.ts의 createWindow — new BrowserWindow와 webContents 배선). */
  create(): W;
  /** 창의 'closed'에 듣는다. */
  onClosed(win: W, cb: () => void): void;
  /** 셸 화면을 건다 (shell-window.ts의 showStatus). */
  showStatus(target: W, status: ShellStatus): Promise<void>;
}

export interface AttachHooks<W> {
  /** loadURL 뒤에도 여전히 붙어 있을 때만. updateTarget이 이미 target으로 선 뒤 불린다. */
  attached(target: W): void;
  /** load가 성공했으면 붙어 있든 아니든 조건 없이. 거부되면 불리지 않는다. */
  settled(): void;
}

export interface MainWindowController<W> {
  /** 창을 만들고 current로 세운다. 창 생성은 이 한 자리뿐이다. */
  open(): W;
  current(): W | null;
  attached(): W | null;
  updateTarget(): W | null;
  /** 셸 화면을 건다. 두 래치를 먼저 내린다 — 그래야 그 뒤의 상태 변화가 이 화면에 닿는다. */
  showShell(target: W, status: ShellStatus): Promise<void>;
  /**
   * 담화 화면을 붙인다. true면 붙었다(updateTarget = target), false면 load 도중 showShell이
   * 끼어들었다. load의 거부는 그대로 던진다.
   */
  attach(target: W, load: () => Promise<void>, hooks: AttachHooks<W>): Promise<boolean>;
}

export function createMainWindowController<W>(host: MainWindowHost<W>): MainWindowController<W> {
  let current: W | null = null;
  let attached: W | null = null;
  let updateTarget: W | null = null;

  return {
    open() {
      const created = host.create();
      current = created;
      host.onClosed(created, () => {
        // 더 새 창이 이미 차지했으면 그것을 지우지 않는다.
        if (current === created) current = null;
      });
      return created;
    },
    current: () => current,
    attached: () => attached,
    updateTarget: () => updateTarget,
    showShell(target, status) {
      attached = null;
      updateTarget = null;
      return host.showStatus(target, status);
    },
    async attach(target, load, hooks) {
      // load가 끝난 뒤에 올리면 그 사이에 들어온 상태 갱신이 방금 붙인 앱 화면을 준비
      // 화면으로 되돌린다. 붙이기 **전에** 올린다.
      attached = target;
      await load();
      // 새 버전 알림이 "붙었다"로 읽는 것은 여기서부터다 — load가 성공했고, 그 사이 showShell이
      // 이 창을 준비 화면으로 되돌리지 않았을 때만 (Phase 6b-1 스펙 §3-6).
      const stillAttached = attached === target;
      if (stillAttached) {
        updateTarget = target;
        hooks.attached(target);
      }
      hooks.settled();
      return stillAttached;
    },
  };
}
