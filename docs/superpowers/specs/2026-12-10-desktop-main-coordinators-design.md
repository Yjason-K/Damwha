# desktop `main.ts` 상태를 코디네이터로 나눈다

- 작성일: 2026-12-10
- 선행 branch/commit: `dev` / `2c630f9a` (PR #178 병합 직후)
- 근거: GitHub 이슈 #177
- 사용자 결정: 상태는 코디네이터가 소유한다(방식 A). 꺼내는 순서는 창 → 종료 → 업데이트·메뉴 → 서비스 수명주기(역순).
  줄 수 목표(500~700줄)는 지향점이고, 완료 조건은 §2의 상태 목록이다.
- 설계 리뷰: 빌더 점검(서브에이전트)과 Codex 두 차례. 줄 수 목표의 구속력, `knownWorkerDescendants` 소유, `flows`·`modals` 공유,
  미배정 상태, 종료 순서 축약, 4단계 테스트 기술(1차)과 감지 일시 중단·조건부 핸드셰이크·예외 경로의 `quit` 두 번 호출·
  부착 뒤 부수 효과·재시도 관문(2차)을 지적받아 반영했다.
- 대체 범위: 없음. `desktop/CLAUDE.md`의 `src/` 구조 표가 단계마다 갱신된다.

## 1. 왜

`desktop/src/main.ts`는 2,120줄이다. `app/quit-flow`·`window-flow`·`retry-policy`·`data-guard`처럼 **판단과 순서**는
이미 deps 주입 모듈로 나갔지만, **상태**는 파일 최상단에 남아 있다. 나간 흐름들도 그 상태를 콜백으로 읽고 쓴다.
`main.ts`는 electron을 값으로 import해 Vitest가 부를 수 없으므로(`desktop/CLAUDE.md` "지키는 것"), 누가 언제 상태를
바꾸는지는 테스트로 고정되지 않는다. 최근 회귀 #107·#133·#145·#148이 그 경계에서 났다.

목표는 상태를 그것을 바꾸는 책임과 함께 모듈로 옮겨, 그 전이를 Vitest로 고정하는 것이다.

## 2. 목표·비목표·실패 조건

목표
- §4 상태 목록의 모든 항목이 소유 코디네이터를 갖거나, `main.ts`에 남는 이유가 적혀 있다. **이것이 완료 조건이다.**
- 각 코디네이터의 핵심 전이에 단위 테스트를 단다.
- `main.ts`는 electron 잎 생성과 최상위 이벤트 등록 쪽으로 줄어든다. 500~700줄은 지향점이다. 4단계가 끝나면 줄 수와
  "잎과 등록만 남았는가"를 함께 재고, 남은 코드에 한 덩어리의 책임이 보일 때만 5단계를 따로 정한다.

비목표
- 동작 변경, 버그 수정, 로그 문구·대화상자 문구 변경. 리팩터 중 발견한 버그는 이슈로 따로 올린다.
- 이미 나간 `app/`·`windows/` 모듈의 재설계. 필요한 만큼만 호출부를 바꾼다.
- 줄 수를 맞추려고 책임 없는 모듈을 만드는 일.
- fe·be·worker 변경.

실패 조건(기술적으로 돌아가도 실패로 본다)
- `desktop/CLAUDE.md`에 계약으로 적힌 로그 문구가 바뀌거나, §6의 종료 순서가 바뀐다.
- 코디네이터가 electron을 값으로 import한다.
- **날 필드**를 여러 코디네이터가 직접 쓴다(방식 B로의 후퇴). 좁은 API를 가진 객체(`flows`·`modals`)를 같은 인스턴스로
  나눠 받는 것은 여기에 해당하지 않는다(§5).
- 코디네이터가 다른 코디네이터의 상태를 팩토리 생성 시점에 값으로 복사해 둔다(§5의 "살아 있는 조회").

## 3. 접근

| 방식 | 내용 | 득실 | 판정 |
|---|---|---|---|
| A. 코디네이터가 상태 소유 | `createX(deps)`가 상태를 클로저에 숨기고 조회·명령만 내준다 | 경계가 분명하고 테스트가 쉽다. 읽는 곳마다 조회 메서드가 필요하다 | **채택**(사용자) |
| B. 공용 `AppState` 객체 | 코디네이터들이 한 객체를 주입받는다 | 옮기기 쉽다. 누가 무엇을 바꾸는지 지금처럼 흐리다 | 기각 — 이슈의 목적을 약화 |

순서: 이슈 순서(수명주기 먼저)는 효과가 크지만 첫 PR이 약 800줄이고 `supervisor` 조회를 약 20곳에 심는다.
**역순(작은 창 묶음 먼저)** 은 패턴과 테스트 틀을 먼저 굳히고, 수명주기를 꺼낼 때 창·종료 쪽 조회가 이미 있어 의존이 줄어든다.
사용자가 역순을 골랐다.

줄 수 목표: (a) 500~700줄을 구속 조건으로 두면 미배정 코드까지 4단계에 몰려 4a·4b·5단계가 생기고, dev Vite 재기동 판단
(`rendererTarget`)과 종료 정리처럼 시점이 민감한 코드를 임의의 경계로 옮기게 된다. (b) 지향점으로 두고 상태 목록을 완료 조건으로
삼는다. 사용자가 (b)를 골랐다(Codex도 같은 의견).

## 4. 상태 목록과 소유자

`let`만이 아니라 `const`로 잡혀 있어도 안이 바뀌는 객체·타이머를 포함한다. 줄 번호는 `2c630f9a` 기준.

| 상태 | 성격 | 소유 | 단계 |
|---|---|---|---|
| `win`, `attachedWindow`, `updateAttached` | 창·부착 래치 | `windows/main-window-controller` | 1 |
| `quitting`, `pendingRestore`, `restoreCommitted` | 종료 진행·되돌리기 예약 | `app/quit-coordinator` | 2 |
| `updateFlow`, `updateScheduler`, `menuHandlers` | 업데이트·메뉴 | 업데이트·메뉴 배선 | 3 |
| `generation`, `starting`, `supervisor`, `retryCount`, `retryTimer`, `lastStartFailure`, `launchCtx`, `quitReapTarget`, `knownDbMode`, `configWarning`, `restartNotice`, `repoRoot` | 기동 세대·감독자·재시도 | `app/service-lifecycle` | 4 |
| `knownWorkerDescendants` | worker 자손 스냅샷 | `app/service-lifecycle` | 4 |
| `guardIo` (`createIoTracker`) | 데이터 가드 IO 추적. 정지 경로가 기다린다 | `app/service-lifecycle` | 4 |
| `apiFileSync` | API 주소 파일 동기화 | `app/service-lifecycle` | 4 |
| `vite`, `viteApiBase` | dev Vite 자식과 그 API 기준 | `app/service-lifecycle` (`rendererTarget`과 정지 경로가 함께 다룬다) | 4 |
| `modelReadiness`, `readModelReadiness`, `readinessTimer` | 모델 준비도 주기 조회 | `app/service-lifecycle` | 4 |
| `lastStatusLine` | 상태 로그 중복 억제 | `app/service-lifecycle` (`renderStatus`) | 4 |
| `restartingServices`, `actionNotice` | 상태 창의 재시작 액션 | `app/service-lifecycle` 또는 별도 상태 창 액션 모듈 | 4 |
| `uiMigrating`, `uiMigration` | 실행당 한 번 도는 UI origin 이전, 앱 프로토콜이 진행 여부를 읽는다 | `app/service-lifecycle` (`supervisor`를 읽는다) | 4 |
| `flows` (`createFlowLatch`) | 창 닫기·종료 공유 래치 | `main.ts`가 하나 만들어 같은 인스턴스를 주입 | 남김 — §5 |
| `modals` (`createModalTracker`) | 열린 모달 추적 | `main.ts`가 하나 만들어 주입 | 남김 — §5 |
| `statusWindow`, `languageBridge`, `detectionStore`, `detection`, `detectWindow`, `pillWindow`, `detectionControl`, `systemAudio`, `migrationWatch`, `reloadConfig` | 이미 팩토리로 만든 코디네이터 | `main.ts`의 조립 | 남김 — 이미 자기 상태를 소유한다 |

`main.ts`에 남는 조회 helper(`shellStatusOf`, `servicesViewNow`, `currentApiOrigin`, `currentDatabaseMode`, `debugCommand`,
`restoreAllowedNow`, `announceRestartNotice`)는 상태를 갖지 않는다. 4단계에서 코디네이터 조회로 읽게 바꾸거나 코디네이터로 함께
옮긴다 — 어느 쪽이든 상태를 직접 쓰지 않으면 된다.

## 5. 공통 규칙

- 파일은 `create<Name>(deps)` 팩토리 하나를 내보낸다. electron 타입이 필요하면 `createStatusWindow<W>`처럼 창 타입을 제네릭으로 받는다.
- electron 잎(`new BrowserWindow`, `dialog.*`, `app.*`)은 `main.ts`가 만들어 deps로 넘긴다.
- 상태는 팩토리 클로저 안에 있다. 내보내는 것은 읽기 함수와 전이 명령뿐이다. 필드를 직접 노출하지 않는다.
- **살아 있는 조회:** 다른 코디네이터의 상태는 deps의 함수(`() => controller.current()`, `() => quit.isQuitting()`)로 받아
  쓸 때마다 부른다. 팩토리를 만들 때 값을 받아 두지 않는다. 창 부착은 서비스 준비·세대를, 서비스 쪽은 현재 창·종료 여부를
  서로 읽는다(`main.ts:577`, `:1978` 근처).
- **공유 객체:** `flows`와 `modals`는 `main.ts`가 하나씩 만들어 같은 인스턴스(또는 그 좁은 인터페이스)를 필요한 곳에 넘긴다.
  코디네이터마다 새로 만들지 않는다. `flows`는 창 닫기와 종료가 같은 진행 흐름을 두고 다퉈야 하므로 반드시 하나다.
- 옮긴 코드의 주석은 함께 옮긴다. 주석이 `main.ts`의 함수 이름을 가리키면 새 이름으로 고친다.
- `tests/`는 `src/`와 같은 트리다. 새 모듈마다 테스트 파일 하나.
- 한 PR은 한 단계다. 각 PR은 dev 기준 브랜치에서 나가고, 앞 단계가 머지된 뒤 다음 단계를 시작한다.

## 6. 지켜야 할 종료 순서

`before-quit` 핸들러(`main.ts:2001-2117`)와 `app/quit-flow.ts`의 `runQuitFlow`(`quit-flow.ts:185-296`)가 정하는 실제 순서다.
2단계와 4단계는 이 순서를 바꾸지 않는다.

0. `before-quit` 핸들러가 동기로 `flows.quit.press()` 판정 → `preventDefault` → `detectionControl.suspend("quit")`를 하고
   `runQuitFlow`를 부른다. 감지 일시 중단은 확인 대화상자보다 **앞**이다 — 녹음 조회·확인 중에 카드 시작이 끼어들면 안 된다.
1. 자손 스냅샷(`captureDescendants`) — 확인 전에 한 번.
2. 진행 중 조회(`inFlight`)와 확인(`decideQuit` → `confirm`).
3. `commit`(되돌리기 예약이 있을 때). 실패하면 종료하지 않는다.
4. `beginQuit` — 되돌릴 수 없는 지점. 여기서 `quitting`이 오르고, 재시도·준비도 타이머·업데이트 스케줄러·시스템 오디오·감지를 정리한다.
5. 노트 flush(`flushNotes`, 시간 제한).
6. 녹음 핸드셰이크(`stopRecording`, 시간 제한) — **`decision.stopRecording`일 때만**(`quit-flow.ts:254`). 녹음 중이 아니면
   핸드셰이크 없이 곧바로 7로 간다.
7. 종료 화면(`showQuitting`, 시간 제한). 핸드셰이크가 있으면 반드시 그 뒤다 — 화면이 렌더러 문서를 파괴한다.
8. 자손 스냅샷 다시.
9. 서비스 정지(`stopServices`) → 필요하면 경고(`warn`) → `quit`.

`before-quit`의 `preventDefault`는 동기로 부르고, 확인에서 "취소"하면 `flows.quit.settle()`·`pendingRestore` 해제·감지 재개로
되돌린다. `beginQuit` 뒤 보호 구간의 예외에서는 `runQuitFlow`의 `finally`가 `quit`을 부른 뒤 바깥 `catch`가 `quitNow()`를 한 번 더 부른다
(`quit-flow.ts:295`, `main.ts:2092-2106`) — `app.quit()`이 두 번 불릴 수 있는 것이 현행이고, 이 리팩터는 그것을 바꾸지 않는다. 업데이트 스케줄러는 `before-quit` 진입이 아니라 `beginQuit`에서 정리한다(`main.ts:2001` 근처 주석).

## 7. 단계

### 1단계 — 창·렌더러 부착 (`windows/main-window-controller.ts`)

소유 상태: `win`, `attachedWindow`, `updateAttached`.

옮기는 책임
- `openWindow`의 전역 갱신과 `closed` 처리(더 새 창이 차지했으면 지우지 않는다).
- `showShell`의 래치 하강(`attachedWindow`·`updateAttached`를 null로).
- `reattachWindow`의 "붙이기 전에 `attachedWindow`를 올리고, `loadURL` 뒤 그대로면 `updateAttached`를 올린다" 순서와
  그 뒤의 부수 효과(`main.ts:1279-1294`):
  - 여전히 붙어 있을 때만: `updateScheduler?.onAttached()`, `languageBridge.attach(target)`, `detection.reevaluate()`.
  - 붙어 있든 아니든 **조건 없이**: `statusWindow.reconsider()` — 로드 도중 래치가 내려갔어도 부른다.
  이 잎들은 deps 콜백으로 받는다(업데이트 스케줄러는 3단계 전까지 `main.ts` 상태다).

내주는 것(초안): `open()`, `current()`, `attached()`, `updateTarget()`, `showShell(target, status)`, `attach(target, load)`.

`main.ts`에 남는 것: `createWindow`의 `new BrowserWindow`와 webContents 이벤트 배선, `close` 이벤트의 `runCloseFlow` 배선
(deps로 들어간다). `activeWindow(mine)`은 `quitting`·`generation`을 함께 보므로 4단계까지 `main.ts`에 두고 `controller.current()`를 읽는다.

테스트: 렌더러 죽음 뒤 재부착, 부착 도중 `showShell`이 끼어들면 `updateAttached`가 오르지 않고 `onAttached`·`languageBridge.attach`·
`reevaluate`도 불리지 않지만 `reconsider`는 불림, 정상 부착이면 넷 다 불림, 옛 창의 `closed`가 새 창을 지우지 않음.

### 2단계 — 종료 (`app/quit-coordinator.ts`)

소유 상태: `quitting`, `pendingRestore`, `restoreCommitted`.

옮기는 책임: `before-quit` 핸들러 본문(`flows.quit` 판정, `runQuitFlow` deps 조립, `commit`, `beginQuit`의 정리 목록,
`catch`·`finally`의 복구), `confirmQuit`·`askGraceExpired`·`showQuitNotice`의 호출.

내주는 것(초안): `onBeforeQuit(preventDefault)`, `isQuitting()`, `requestRestore(snapshot)`.

`knownWorkerDescendants`와 `captureWorkerDescendants`는 이 단계에서 `main.ts`에 그대로 두고 deps로 넘긴다. 4단계에서
수명주기로 옮긴다 — 정지 경로(`stopOwnWorker`)가 읽는 값이라서다. 그 뒤 종료 쪽은 "찍어 둬" 명령만 부른다.

`main.ts`에 남는 것: `app.on("before-quit", ...)` 한 줄. `app.quit()`·`app.relaunch()`·`dialog`·`writeJournalAtomic`은 deps.

테스트: 확인에서 "취소"하면 `quitting`이 오르지 않고 `pendingRestore`가 지워지며 감지가 다시 켜짐, 흐름 중 ⌘Q는 무시되고
로그만 남음, `commit` 실패 시 종료하지 않음, `beginQuit`의 정리가 모두 불림, 감지 일시 중단이 확인보다 먼저 불림,
예외가 나도 `quit`이 불림(현행대로 두 번일 수 있다 — "정확히 한 번"을 단언하지 않는다).

### 3단계 — 업데이트·메뉴 배선 (`update/wiring.ts` 또는 `windows/menu-wiring.ts`)

소유 상태: `updateFlow`, `updateScheduler`, `menuHandlers`.

옮기는 책임: `whenReady` 안의 업데이트 플로우·스케줄러 조립, `menuHandlers` 조립과 `refreshMenu`.
`powerMonitor`/`screen` 등록은 electron 잎이라 `main.ts`에 남는다.

테스트: 부착 시 `onAttached` 전달, `beginQuit`에서 스케줄러 정리(진입 시점이 아님), 메뉴 상태 갱신(되돌리기 허용 여부).

### 4단계 — 서비스 수명주기 (`app/service-lifecycle.ts`)

소유 상태: §4 표의 4단계 전부.

옮기는 책임: `start`/`startOnce`/`startServices`, `scheduleRetry`/`cancelRetry`, `reportFailure`, `passDataGuard`/`guardOnce`,
`createSupervisorFor`, `renderStatus`, `refreshReadiness`, `rendererTarget`, `stopServices`/`stopServicesNow`/`stopOwnWorker`,
`captureWorkerDescendants`, `migrateUiOriginOnce`, `handleServicesAction`/`restartFromStatusWindow`/`trackRestart`, `activeWindow`.

내주는 것(초안): `current()`(supervisor), `generation()`, `start()`, `stop()`, `cancelRetry()`, `captureDescendants()`,
`uiMigrating()`, `statuses()`.

지킬 것: `knownWorkerDescendants`의 `undefined`(아직 못 찍음)와 빈 집합의 구분, 실패가 마지막 성공값을 덮지 않음.
`uiMigration`은 실행당 한 번. `guardIo`는 정지 경로가 기다릴 수 있게 같은 인스턴스.

테스트
- `manual` 실패(마이그레이션 실패·페어링 거부·데이터 가드) 뒤 창을 다시 열면 자동 재시도하지 않음 — `lastStartFailure` 보존(`window-flow.ts`).
- 그 밖의 기동 실패는 관문을 모두 넘을 때만 `RETRY_DELAYS_MS`대로 자동 재시도를 예약함(`reportFailure`, `main.ts:1313`):
  `activeWindow(mine)`이 null이 아님(창이 살아 있고, 종료 중이 아니고, 세대가 같음), 그리고 `mayAutoRetry(supervisor 상태, e)` —
  던진 오류가 `manual`이 아니어도 감독자 상태에 이미 `manual`로 선 서비스가 있으면 재시도하지 않는다(`retry-policy.ts`).
- 재시작 중 ⌘Q.
- 세대가 바뀐 뒤 옛 세대의 화면 갱신이 무시됨.

크기: 한 PR 1,000줄 diff를 넘으면 4a(기동·재시도·감독자·정지)와 4b(상태 창 액션·준비도·UI 이전·`rendererTarget`)로 나눈다.

## 8. 검증

- 단계마다: `pnpm desktop lint`, `pnpm desktop test`, `pnpm -r run typecheck`(CI와 같음).
- 1단계와 4단계: packaged `pnpm desktop:build` + `check-bundle`.
- 단계마다 dev 앱 수동 확인: 창 닫기·다시 열기, ⌘Q 취소·확정, 재시작. 사용자가 실기기에서 한다.
- 로그 문구 보존: 단계 전후로 `main.ts`에서 빠진 문자열 리터럴이 새 모듈에 그대로 있는지 diff로 확인한다.
- 4단계 끝: §4 표를 코드와 다시 대조하고, `main.ts` 줄 수와 남은 코드의 성격을 결과 보고에 적는다.

## 9. 기록

- 이 스펙은 1단계 브랜치에 커밋한다.
- 계획은 단계마다 하나, 그 단계를 시작하는 날짜로 쓴다: `docs/superpowers/plans/YYYY-MM-DD-desktop-main-coordinators-stage<N>.md`.
  2~4단계를 지금 계획하지 않는 이유: 1단계가 정할 인터페이스를 추측하게 된다. 계획 문서는 사후 편집하지 않는다(내 판단).
- 결과 보고는 4단계가 끝날 때 한 번 쓴다.
- `desktop/CLAUDE.md` `src/` 구조 표의 `main.ts` 줄("앱 상태도 아직 여기 있다")은 단계마다 갱신하고, 4단계에서 그 문구를 지운다.

## 10. 빌더에게 남긴 것

- 각 코디네이터의 메서드 이름과 정확한 시그니처(위 "초안"은 출발점이다).
- 3단계 파일 위치(`update/` 아래인지 `windows/` 아래인지)는 옮겨 보고 책임이 더 큰 쪽으로 정한다.
- 상태 창 액션(`restartingServices`·`actionNotice`)을 수명주기 안에 둘지 별도 모듈로 뺄지는 4단계 계획에서 정한다.
- 4단계에서 남는 조회 helper를 코디네이터로 옮길지 `main.ts`에 둘지.
