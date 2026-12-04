# 시스템 오디오 정체·무음 감지 — 결과

- 스펙: [2026-12-04-issue-107-system-audio-stall-design.md](../specs/2026-12-04-issue-107-system-audio-stall-design.md)
- 계획: [2026-12-04-issue-107-system-audio-stall.md](../plans/2026-12-04-issue-107-system-audio-stall.md)
- 브랜치: `fix/issue-107-capture-failure` (dev `a7ce3dc3`에서)

## 검증

| 명령 | 결과 |
|---|---|
| `pnpm fe test` | 106 files, 1072 passed |
| `pnpm --dir fe exec tsc -b` | 통과 |
| `pnpm fe lint` | 0 errors, 1 warning (기존 `saved-utterance-dashboard.tsx`, 이번 변경과 무관) |
| `pnpm --filter damwha-desktop test` | 93 files, 1632 passed |
| `pnpm --filter damwha-desktop lint` | 통과 |
| Codex 브랜치 리뷰 | 1차 P2 둘(정체 뒤 거짓 무음, 마이크 전환이 정체 안내를 가림) → 고침. 2차 지적 없음 |

## 완료 기준

| 기준 | 판정 | 근거 |
|---|---|---|
| C1 바이트 5초 끊김 → `stalled`, 회복 → `on` | 충족 | `system-audio-health.test.ts`, `live-recorder.test.ts` "stall and silence" |
| C2 0만 60초 → 무음, 소리 → 해제 | 충족 | 같은 두 파일. 정체에서 돌아오면 무음 구간을 다시 잰다(리뷰 반영) |
| C3 준비 단계 바이트·빈 청크 무시, `lost` 종결, 반납 뒤 불변 | 충족 | 같은 두 파일. 준비 단계 종료도 `lost` |
| C4 토스트 규칙 | 충족 | `live-session.test.tsx` "시스템 오디오 정체·무음" |
| C5 카드 펼침·회복 시 표시 해제·`lost` 우선 | 충족 | `meeting-detection.test.ts` "시스템 오디오 정체", `detect-window.test.ts` |
| C6 실기기 확인 | **미검증** | 사용자 몫. 출력 장치 변경 때 실제로 바이트가 멈추는지, TCC 거부가 정확한 0인지, 5초·60초 문턱의 오탐 |

## 알려진 한계

- 무음 안내는 fe 토스트뿐이다 — 카드로 시작한 녹음에서 담화 창이 뒤에 있으면 보이지 않는다.
- desktop은 2초마다 묻기 때문에, 폴링 사이에 시작하고 끝난 정체는 카드에 안 뜰 수 있다(토스트는 뜬다).
- 헬퍼는 여전히 시작할 때의 출력 장치에 묶인다. 이번 작업은 감지만 하고, 자동 복구는 하지 않는다.
