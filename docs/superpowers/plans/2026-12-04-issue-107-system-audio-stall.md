# 시스템 오디오 정체·무음 감지 — 구현 계획

**Spec:** [2026-12-04-issue-107-system-audio-stall-design.md](../specs/2026-12-04-issue-107-system-audio-stall-design.md)

**목표:** 시스템 오디오 바이트가 끊기면 `stalled`로, 0만 오래 오면 무음 안내로 알리고, 카드로 시작한 녹음은 데스크톱 카드로도 정체를 보인다.

**브랜치:** `fix/issue-107-capture-failure` (dev `a7ce3dc3`에서)

## 작업 1 — 판정 모듈 (fe)

- 테스트 먼저: `fe/src/features/meeting/lib/system-audio-health.test.ts`
  - 시작 전 바이트 무시, 빈 청크 무시, 5초 경계(4999 → 정상, 5000 → 정체), 회복, 60초 0 → 무음, 0이 아닌 바이트가 무음을 끔,
    정체가 무음을 끔, 홀수 길이 청크.
- 구현: `system-audio-health.ts` — `SystemAudioHealth { start(now); onBytes(bytes, now); check(now): { stalled, silent } }`,
  `STALL_MS = 5_000`, `SILENCE_HINT_MS = 60_000`.

## 작업 2 — 레코더 배선 (fe)

- 테스트 먼저(`live-recorder.test.ts`의 `systemAudioStream` 하네스, 가짜 타이머):
  - 정체 → `stalled`, 회복 → `on`, 0만 60초 → `systemAudioSilent`, `lost`는 종결이고 정체를 덮음,
    준비 단계·ACK 대기 중 종료 → `lost`, stop 뒤에는 상태가 바뀌지 않음, 정체 두 번.
- 구현: `SystemAudioState`에 `stalled`, `RecorderStatus.systemAudioSilent`, `deps.now?`(기본 `performance.now`),
  `begin`에서 감시 시작(1초 `setInterval`), `pumpSystemAudio`에서 `onBytes`, `runRelease`·`lost`에서 타이머 정리.

## 작업 3 — 세션 알림·스냅숏 (fe)

- 테스트 먼저(`live-session.test.tsx`): 정체 토스트가 구간마다 한 번, 무음 토스트 세션에 한 번, `lost` 토스트는 정체 뒤에도 뜸,
  스냅숏 `systemAudioStalled`.
- 구현: `live-session.ts` 토스트 둘, `RecordingSnapshot.systemAudioStalled`.

## 작업 4 — 데스크톱 카드 (desktop)

- 테스트 먼저(`meeting-detection.test.ts`, `detect-view` 테스트): 정체 시작 → 카드 펼침(`stalled: true`), 펼친 동안 회복 → 표시 지움,
  `lost`가 정체보다 앞섬, 접힌 뒤 회복은 아무것도 안 함. 뷰: 정체 제목 문구(ko·en).
- 구현: `RecordingSnapshot.systemAudioStalled`(없으면 false로 읽음), `CardView.recording.stalled`, `detect-view.ts`·`dictionary.ts`.

## 작업 5 — 문서·검증

- `fe/CLAUDE.md` 시스템 오디오 문단, `desktop/CLAUDE.md` 시스템 오디오 문단에 한 줄씩.
- `pnpm fe test`·`pnpm fe lint`·`pnpm --dir fe exec tsc -b`·`pnpm --filter damwha-desktop test`·`lint`.
- 결과 문서 `docs/superpowers/reports/2026-12-04-issue-107-system-audio-stall-results.md`.
