import { runQuitFlow, type FlowLatch, type QuitFlowDeps } from "./quit-flow";

/**
 * 앱 종료의 상태 — 종료 진행(`quitting`)과 메뉴에서 고른 되돌리기 예약(`pendingRestore`·`restoreCommitted`).
 * `before-quit` 핸들러 본문이 여기 있고, main.ts에는 `app.on("before-quit", …)` 한 줄과 잎만 남는다 (이슈 #177 2단계).
 *
 * 순서·확인·핸드셰이크는 quit-flow.ts의 runQuitFlow가 정한다. 여기는 그 흐름을 **언제 시작하고, 끝난 뒤 무엇을 되돌리는가**를
 * 맡는다 — 진입 래치 판정, preventDefault, 감지 일시 중단, 되돌리기 저널, 그리고 예외·취소 뒤의 복구.
 *
 * electron을 import하지 않는다. `app.quit()`·`app.relaunch()`·대화상자·저널 쓰기는 deps다.
 */

/** runQuitFlow에 그대로 넘기는 잎 — 코디네이터가 소유하는 beginQuit·commit·quit은 빠진다. */
export type QuitLeaves = Omit<QuitFlowDeps, "beginQuit" | "commit" | "quit">;

export interface QuitCoordinatorDeps extends QuitLeaves {
  /** main.ts가 하나 만들어 창 닫기와 같이 쓰는 래치 (스펙 §5 "공유 객체"). */
  flows: Pick<FlowLatch, "quit" | "running">;
  /** before-quit 진입 때 동기로 (detectionControl.suspend("quit")). */
  suspendDetection(): void;
  /** 흐름이 종료 없이 끝났을 때 (detectionControl.resume("quit")). */
  resumeDetection(): void;
  /** 되돌릴 수 없는 지점의 정리 목록. isQuitting()이 이미 참인 뒤 불린다. */
  cleanup(): void;
  /** 되돌리기 저널을 쓴다. 던지면 예약 실패. */
  writeRestoreJournal(snapshot: string): void;
  /** 예약 실패 대화상자. 기다리지 않는다. */
  showRestoreError(e: unknown): void;
  relaunch(): void;
  /** app.quit(). */
  appQuit(): void;
}

export interface QuitCoordinator {
  /** before-quit 한 번. preventDefault는 막아야 할 때만 동기로 부른다. */
  onBeforeQuit(preventDefault: () => void): void;
  isQuitting(): boolean;
  /** 메뉴의 되돌리기. 부른 쪽이 이어서 app.quit()을 부른다. */
  requestRestore(snapshot: string): void;
}

export function createQuitCoordinator(deps: QuitCoordinatorDeps): QuitCoordinator {
  let quitting = false;
  /** 메뉴에서 고른 되돌리기. before-quit의 commit이 저널을 쓰고, quit이 relaunch한다 (§6.2·§7.2). */
  let pendingRestore: { snapshot: string } | null = null;
  let restoreCommitted = false;
  const { flows } = deps;

  return {
    isQuitting: () => quitting,
    requestRestore: (snapshot) => {
      pendingRestore = { snapshot };
    },
    onBeforeQuit: (preventDefault) => {
      const gate = flows.quit.press();
      // 우리 자신의 app.quit()이다. 여기서 막으면 preventDefault의 짝이 사라져 앱이 창도 없이
      // 남아 다시는 끝나지 않는다.
      if (gate === "let-it-quit") return;
      preventDefault();
      if (gate === "ignore") {
        // 흐름이 도는 중의 ⌘Q. 통과시키면 Electron이 즉시 창을 파괴하고 프로세스를 끝내
        // 녹음의 꼬리를 잃거나(P2-C13) detached 자식을 고아로 남긴다(P1-C5·P2-C4). 새 흐름을
        // 시작하면 같은 질문을 두 번 받는다. 그 흐름이 창 닫기여도 같다(재리뷰 4의 N3) — 그때는
        // 창 닫기가 끝난 뒤 다시 누르면 된다. 판정은 quit-flow.ts의 decideQuitEvent에 있다.
        deps.log(
          flows.running() === "close"
            ? "창을 닫는 중에 종료를 눌렀어요 — 창 닫기가 끝난 뒤 다시 종료해 주세요."
            : "종료하는 중에 종료를 다시 눌렀어요 — 진행 중인 마무리를 기다립니다.",
        );
        return;
      }
      // preventDefault를 부른 이번 종료의 짝. 통과 래치는 **여기서만** 올라간다.
      const quitNow = () => {
        flows.quit.allow();
        deps.appQuit();
      };
      // quitting을 여기서 올리지 않는다. 확인 대화상자에서 "취소"를 고르면 앱은 계속
      // 살아야 하는데, 래치가 먼저 올라가 있으면 그 뒤로 activeWindow가 영원히 null을
      // 돌려줘(spawn-guard) 재시도도 상태 갱신도 죽는다 — 종료하지 않은 앱이 종료된 앱처럼
      // 군다. 되돌릴 수 없는 지점(beginQuit)에서 올린다.
      // beginQuit이 아니라 여기다 — 그 앞의 녹음 조회·확인 대기 중에 카드 시작이 끼어들면 안 된다.
      deps.suspendDetection();
      void runQuitFlow({
        inFlight: deps.inFlight,
        confirm: deps.confirm,
        captureDescendants: deps.captureDescendants,
        beginQuit: () => {
          quitting = true;
          deps.cleanup();
        },
        showQuitting: deps.showQuitting,
        stopRecording: deps.stopRecording,
        handshakeTimeoutMs: deps.handshakeTimeoutMs,
        flushNotes: deps.flushNotes,
        noteFlushTimeoutMs: deps.noteFlushTimeoutMs,
        screenTimeoutMs: deps.screenTimeoutMs,
        stopServices: deps.stopServices,
        log: deps.log,
        warn: deps.warn,
        // 메뉴의 되돌리기 (스펙 §6.2). 종료가 확정된 뒤·beginQuit 전에 저널을 쓴다 — 쓰지 못하면 사람에게 알리고 종료하지 않는다.
        commit:
          pendingRestore === null
            ? undefined
            : async () => {
                const sid = pendingRestore!.snapshot;
                try {
                  deps.writeRestoreJournal(sid);
                  restoreCommitted = true;
                  deps.log(`되돌리기: 예약했다 — 스냅샷 ${sid}`);
                } catch (e) {
                  pendingRestore = null;
                  deps.showRestoreError(e);
                  throw e;
                }
              },
        quit: () => {
          if (restoreCommitted) deps.relaunch();
          quitNow();
        },
      }).catch((e: unknown) => {
        // preventDefault로 이번 종료를 막았으므로 app.quit()이 반드시 다시 불려야 한다 —
        // 여기서 삼키면 앱이 창도 없이 남아 첫 ⌘Q 뒤로 영영 끝나지 않는다 (Phase 1이 값을
        // 치른 자리다). **확인 대화상자·inFlight·스냅샷의 거부는 더 이상 여기 오지 않는다**:
        // 예전에는 그것들이 이 catch에 걸려 서비스를 하나도 내리지 않고 끝났고(최종 리뷰 I-2),
        // 지금은 runQuitFlow가 그 경우에도 정상 종료 경로(서비스 정지 포함)를 탄다. 여기 오는 것은
        // beginQuit 뒤의 잎이 던진 예외(stopServices 자체의 거부, 경고 표시 실패)뿐이고, 그때
        // quit()은 흐름의 finally가 이미 불렀다 — 아래는 그 짝을 한 번 더 보장할 뿐이다.
        deps.log(`종료 중 예외 — ${e instanceof Error ? e.message : String(e)}`);
        quitting = true;
        quitNow();
      })
        .finally(() => {
          // "취소"를 고르면 앱은 그대로 산다. 그때 진입 래치를 내려야 다음 ⌘Q가 다시 묻는다 —
          // 올려 둔 채로 두면 사용자가 앱을 영영 끌 수 없다. 흐름이 실제로 종료로 끝났으면
          // quitAllowed가 이미 올라가 있어 이 하강은 판정에 닿지 못한다.
          flows.quit.settle();
          // 녹음 확인에서 "취소"하면 다음 ⌘Q가 되돌리기로 이어지지 않게 한다.
          if (!quitting) {
            pendingRestore = null;
            deps.resumeDetection();
          }
        });
    },
  };
}
