# desktop `main.ts` 상태를 코디네이터로 나눈다 — 결과

- 작성일: 2026-12-11
- 스펙: [`specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md)
- 계획: [1단계](../plans/2026-12-10-desktop-main-coordinators-stage1.md) · [2단계](../plans/2026-12-10-desktop-main-coordinators-stage2.md) ·
  [3단계](../plans/2026-12-10-desktop-main-coordinators-stage3.md) · [4a단계](../plans/2026-12-10-desktop-main-coordinators-stage4a.md) ·
  [4b단계](../plans/2026-12-11-desktop-main-coordinators-stage4b.md)
- 이슈: #177

## 1. 단계와 PR

| 단계 | 새 모듈 | PR | 병합 커밋 |
|---|---|---|---|
| 1 | `windows/main-window-controller` | #181 | `cd96d91b` |
| 2 | `app/quit-coordinator` | #182 | `ebfb21d3` |
| 3 | `update/update-wiring`, `windows/menu-wiring` | #183 | `5fbcdc21` |
| 4a | `app/service-lifecycle` | #184 | `bb172ac0` |
| 4b | `app/status-feed`, `app/readiness-watch`, `windows/status-actions`, `windows/renderer-target`, `app/ui-origin-migration`의 `createUiMigrationOnce` | 브랜치 `refactor/issue-177-stage4b-status-actions` | — |

모든 단계가 dev 기준 브랜치에서 나갔고, 앞 단계가 병합된 뒤 다음 단계를 시작했다(스펙 §5).

## 2. 검증

단계마다 같은 명령을 돌렸다. 4b 브랜치의 결과:

| 명령 | 결과 |
|---|---|
| `pnpm desktop lint` | 통과 |
| `pnpm desktop test` | 102 files / 1710 tests 통과 (시작 전 dev `2c630f9a` 대비 새 테스트 파일 9개) |
| `pnpm -r run typecheck` | 통과 |
| `rm -rf desktop/out && pnpm desktop:build` (packaged + `check-bundle`) | 1단계·4a·4b에서 `Bundle hygiene: all checks passed.` |
| 지운 한글 문자열 대조 (`git diff -U0`의 `-` 줄 → `main.ts`·새 모듈) | 단계마다 전부 남음. 4b의 `요청을 처리하지 못했어요 — ${reasonOf(e)}`는 같은 함수를 deps(`describe`)로 받아 `${deps.describe(e)}`가 됐다 |
| Codex 리뷰 | 단계마다 계획·코드 둘 다. 계획 리뷰의 Important는 계획에 반영했고, 코드 리뷰는 1~4b 모두 Critical·Important 없음. 4b의 Minor 하나(packaged 화면이 이전을 기다리는지 고정 안 됨)는 지연 프라미스 테스트로 고정했다 — `await`를 빼는 변이를 잡는다 |
| GitHub CI | #181~#184 통과. #184는 macOS 러너가 배정되지 않아 15분 뒤 취소돼 재실행으로 통과(코드 무관) |

수동 확인(dev 앱, `pnpm desktop:dev`):
- 2단계: 창 닫기·다시 열기, 녹음 중 ⌘Q 확인 대화상자, 대화상자 중 ⌘Q 무시 로그, 취소 시 녹음 유지, 확정 시 정상 종료.
- 3단계: 앱·서비스 메뉴 설치, 업데이트 확인 대화상자, 회의 감지 토글이 `detection-state.json`에 반영, 상태 창, 창 재부착, 유휴 ⌘Q.
- 4a: 기동·네 서비스 준비·화면 부착, 상태 창, 상태 창에서 worker 다시 시작, 창 닫기·다시 열기, 메뉴 "다시 시도", 종료(worker→embed→api→postgres, 예외 로그·잔여 프로세스 없음).
- 4b: 이 보고 시점에는 하지 않았다. PR 본문에 결과를 적는다.

## 3. 완료 조건 판정 (스펙 §2)

| 조건 | 판정 | 근거 |
|---|---|---|
| §4 상태 목록의 모든 항목이 소유 코디네이터를 갖거나 남는 이유가 적혀 있다 | **충족** | 아래 §4 대조. `main.ts` 최상위에 `let`이 하나도 없다 |
| 각 코디네이터의 핵심 전이에 단위 테스트 | 충족 | 새 테스트 파일 9개. 4a는 모듈을 테스트보다 먼저 써서 변이 6개로 보완했고(5개 검출, 1개는 도달 불가한 이중 방어로 판정), 4b는 테스트를 먼저 썼다 |
| `main.ts`가 잎과 등록 쪽으로 줄어든다 (500~700줄은 지향점) | 부분 | 2,120 → 1,626줄. 지향점에 닿지 않았다 — 아래 §5 |
| 실패 조건: 계약 로그 문구·§6 종료 순서 변경 | 없음 | 문자열 대조, 2단계 수동 확인 |
| 실패 조건: 코디네이터가 electron을 값으로 import | 없음 | 새 모듈은 electron 타입 import도 하지 않는다(`windows/menu-template.ts`의 기존 타입 import만 있다) |
| 실패 조건: 날 필드를 여러 코디네이터가 직접 쓴다 | 없음 | 상태는 각 팩토리 클로저 안. `flows`·`modals`만 같은 인스턴스를 나눠 받는다 |
| 실패 조건: 생성 시점에 다른 코디네이터 상태를 값으로 복사 | 없음 | deps는 모두 화살표로 받아 부를 때 읽는다 |

## 4. 스펙 §4 표 대조

| 상태 | 스펙의 소유자 | 실제 소유자 |
|---|---|---|
| `win`, `attachedWindow`, `updateAttached` | `windows/main-window-controller` | 같음 |
| `quitting`, `pendingRestore`, `restoreCommitted` | `app/quit-coordinator` | 같음 |
| `updateFlow`, `updateScheduler`, `menuHandlers` | 업데이트·메뉴 배선 | `update/update-wiring`, `windows/menu-wiring` |
| `generation`, `starting`, `supervisor`, `retryCount`, `retryTimer`, `lastStartFailure`, `launchCtx`, `quitReapTarget`, `knownDbMode`, `configWarning`, `restartNotice`, `repoRoot`, `knownWorkerDescendants`, `guardIo` | `app/service-lifecycle` | 같음 |
| `apiFileSync`, `lastStatusLine` | `app/service-lifecycle` | **`app/status-feed`** (편차) |
| `modelReadiness`, `readModelReadiness`, `readinessTimer` | `app/service-lifecycle` | **`app/readiness-watch`** (편차) |
| `restartingServices`, `actionNotice` | 수명주기 또는 별도 모듈(§10) | `windows/status-actions` |
| `vite`, `viteApiBase` | `app/service-lifecycle` | **`windows/renderer-target`** (편차) |
| `uiMigrating`, `uiMigration` | `app/service-lifecycle` | **`app/ui-origin-migration`의 `createUiMigrationOnce`** (편차) |
| `flows`, `modals` | `main.ts`가 하나 만들어 주입 | 같음 |
| `statusWindow` 등 이미 팩토리인 코디네이터 | `main.ts`의 조립 | 같음 |

편차 넷은 4b 계획의 "소유자 판정"에 적은 판단이다. `service-lifecycle.ts`가 4a만으로 이미 크고, 네 묶음은 서로의 상태를
읽지 않으며 수명주기 상태도 조회로만 읽는다. 그래서 책임마다 파일 하나로 나눴다. 정지 경로는 `statusFeed.removeApiFile()`과
`rendererTarget.takeVite()`만 host로 부른다.

## 5. 남은 `main.ts` (1,626줄)

최상위 상태(`let`)는 없다. 남은 것은 세 갈래다.
- **코디네이터 조립** — `create*` 호출 열여섯과 그 deps 객체. 가장 큰 것은 수명주기 host(약 200줄)인데, 본문이 옛
  `createSupervisorFor`·`guardOnce`의 잎(설정 읽기, LaunchContext 조립, postgres 스펙, 데이터 가드 실행)이다.
- **electron 잎** — `createWindow`·`openWindow`(BrowserWindow와 webContents 이벤트), 대화상자(`ask`·`confirmQuit`·
  `askGraceExpired`·`showQuitNotice`·`passDataGuard`·`announceRestartNotice`), 렌더러 왕복(`isRecordingIn`·`stopRecordingIn`·
  `flushNotesIn`·`runInAttached`), 포트·프로세스 조회(`isPortOccupied`·`verifyOwnListener`·`listExternalWorkers`·
  `modelReadinessReader`), 경로(`bundleDir`·`cliLauncher`·`logPathOf`).
- **상태 없는 조회** — `currentApiOrigin`·`currentApiTarget`·`allowedOrigins`·`shellStatusOf`·`servicesViewNow`·
  `currentDatabaseMode`·`debugCommand`·`restoreAllowedNow`·`ownWorkerHandle`·`stopOwnWorker`, 그리고 `whenReady` 이하의
  이벤트 등록(약 145줄).

한 덩어리의 책임으로 보이는 것은 수명주기 host의 잎이다. 그것을 옮기려면 electron 잎(`app.getPath`·`dialog`)을 또 한 겹의
deps로 감싸야 하고, 테스트가 새로 고정할 판단은 없다. 스펙 §2의 기준("남은 코드에 한 덩어리의 책임이 보일 때만 5단계")에 비춰
**5단계를 따로 정하지 않는다**. 줄 수를 맞추려고 책임 없는 모듈을 만드는 것은 비목표다.
