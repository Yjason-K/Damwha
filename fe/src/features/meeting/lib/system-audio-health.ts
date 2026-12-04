/**
 * 시스템 오디오의 정체와 무음을 가른다 (이슈 107 DCS-6, 설계 2026-12-04).
 *
 * 데스크톱 헬퍼의 IOProc는 aggregate가 도는 동안 장치 주기로 불리고, 재생되는 소리가 없어도 0을 쓴다. 그래서
 * - 바이트가 오지 않으면 흐름이 멈춘 것이다(출력 장치가 바뀌어 aggregate가 전달을 멈춘 경우로 추정) — 장애로 알린다.
 * - 0만 오면 아무것도 재생되지 않거나 TCC 권한이 없는 것이다(탭이 오류 없이 0만 흘린다). 둘을 가를 수 없으므로
 *   장애로 단정하지 않고 확인을 권하는 근거로만 쓴다.
 * RMS 문턱이 아니라 정확한 0을 본다 — 문턱을 두면 조용한 상대 목소리까지 무음으로 센다.
 */

/** 비어 있지 않은 청크가 이만큼 없으면 정체다. 첫 휴리스틱이고 장치 전환의 정상 공백은 실측 전이다. */
export const STALL_MS = 5_000;
/** 0이 아닌 샘플이 이만큼 없으면 무음 안내를 띄운다. */
export const SILENCE_HINT_MS = 60_000;

export interface SystemAudioVerdict {
  stalled: boolean;
  silent: boolean;
}

export class SystemAudioHealth {
  private started = false;
  private lastBytesAt = 0;
  private lastSoundAt = 0;

  /** 녹음 시계가 0이 되는 자리(begin ACK)에서 부른다. 그 전의 바이트는 세지 않는다. */
  start(now: number): void {
    this.started = true;
    this.lastBytesAt = now;
    this.lastSoundAt = now;
  }

  onBytes(bytes: Uint8Array, now: number): void {
    if (!this.started || bytes.length === 0) return;
    // 정체에서 돌아왔다 — 받은 것이 없던 시간은 무음이 아니다. 무음 구간을 여기서 다시 잰다.
    if (now - this.lastBytesAt >= STALL_MS) this.lastSoundAt = now;
    this.lastBytesAt = now;
    // 홀수 바이트로 잘린 청크도 바이트 하나라도 0이 아니면 소리다 — 완전한 int16 샘플에서는 샘플 판정과 같다.
    if (bytes.some((b) => b !== 0)) this.lastSoundAt = now;
  }

  check(now: number): SystemAudioVerdict {
    if (!this.started) return { stalled: false, silent: false };
    const stalled = now - this.lastBytesAt >= STALL_MS;
    return {
      stalled,
      silent: !stalled && now - this.lastSoundAt >= SILENCE_HINT_MS,
    };
  }
}
