## desktop 2 점검 보고: `app`·`windows`·`diagnostics`·`update`·`dev`·`i18n`·`main.ts`

기준 커밋은 `5294520a`이고 테스트 파일은 뺐다. 파일 61개, 9,293줄, 주석 2,502줄(**26%**).
분류 단위는 주석 블록이고, 개수는 근사치다. desktop 1과 달리 처음부터 두 패스를 같이 돌렸다. 서브에이전트가 전체 분류를, codex(gpt-6.1-sol)가 D⚠·C·동작 결함을 맡았다.

### 분류별 개수

| 분류 | 블록 | 처리 |
| --- | ---: | --- |
| A 코드 반복 | 207 | 삭제 |
| B 강제 가능(미강제) | 52 | 검사 추가 후 삭제 |
| B✓ 이미 테스트가 강제 | 339 | 규칙 문장만 삭제하고 "왜"는 남김 |
| C 우회 정당화 | 10 (확신 낮은 것 4 포함) | 아래 목록 |
| D 표현 불가한 왜 | 262 | 유지 |
| D⚠ 낡은 D | 약 60 | 고침 |

desktop 1처럼 **B✓가 가장 크다**. 특히 `app/`(종료·회수 흐름)은 사고 이력 대부분이 이름 붙은 테스트로 이미 고정돼 있다. 주석은 "왜 + 테스트 위치"로 줄여도 잃는 것이 없다.

### B: 검사 후보

1. **"electron을 값으로 import하지 않는다"를 src 전체에 한 번에.** desktop 2에서도 약 15곳(`app/*` 대부분, `update/*`, `diagnostics/*`, `i18n/*`, `main-window-controller`, `menu-wiring`, `service-lifecycle`, `meeting-detection`, `detection-host`, `status-window`)에 주석으로만 있다. desktop 1의 10곳과 합치면 약 25곳이다. **electron 값 import를 허용할 파일 목록**(main.ts, `windows/*-window.ts`, `*-protocol.ts`, `permissions.ts` 등)을 두고 나머지에서 값 import가 0인지 보는 구조 테스트 하나로 이 주석들을 모두 대신한다.
2. **앱 구조 불변식(구조 테스트).**
   - preload·`ipcMain`·`contextBridge`가 없다: `menu-template.ts:8-10` 외 여러 곳.
   - `webRequest.onBeforeRequest`는 세션당 하나다: `main.ts:1503`.
   - flows 래치·창 생성·유예 질문은 각각 한 곳에서만 만든다: `main.ts:231-236`. 주석 스스로 "어떤 테스트도 볼 수 없다"고 적었다.
   - `flows.quit.allow()`는 `quit-coordinator.ts` 한 곳에서만 부른다.
   - 셸 창 보안 옵션: `shell-window.test.ts:12`의 grep 방식을 asked/pill/detect 창까지 넓힌다.
3. **런타임을 넘는 계약.**
   - `diagnostics/causes.ts`의 `diskFull`: 문구는 worker `models/disk.py:57`과 바이트 단위로 같다. 하지만 `causes.test.ts:12`는 손으로 베낀 리터럴과만 대조해서, worker 문구가 바뀌어도 통과한다. fe `client.ts:67` 사본과 worker의 세 번째 문구(`pipeline/model_jobs.py:71`)를 맞대는 검사는 없다.
   - `diagnostics/stderr.ts:12-15`: `startup failed:` 접두가 `be/src/main.ts`와 맞아야 한다.
   - `dev/vite-origin.ts`: `fe/vite.config.ts`의 `port`·`strictPort`와 맞아야 한다.
   - `app/detection-host.ts:14`: 75초 = fe flush 2 + drain 60 + POST 10이다. fe 상수의 합을 단언하는 검사가 없다.
   - `windows/status-view.ts:299-303`: writer `"embed"`가 `embed_service.py`의 `EMBED_WRITER`와 맞아야 한다(desktop 1 묶음 1과 같은 계열).
   - `update/release-check.ts:41`: `TAG_SHAPE`가 `scripts/lib/release-tag.mjs`와 따로 있는 두 번째 사본이다.
4. **두 번 적힌 상수.** 둘 다 아래 방식으로 정리한다: 하나를 다른 쪽에서 import하거나, 상수를 순수 모듈로 옮기고 문구도 그 값을 쓰게 한다.
   - `ASK_RETRY_LIMIT`: `asked-window.ts:39`와 `status-window.ts:101`.
   - 2초 주기: `readiness-watch.ts:3` `READINESS_REFRESH_MS`와 `supervisor.ts:62` `DEFAULT_READINESS_POLL_MS`.
   - `shell-hints.ts:131`의 사용자 문구 "90초"와 `main.ts:158` `WORKER_GRACE_MS`.
   - `RENDERER_CALL_CAP_MS`는 다른 렌더러 상한들보다 커야 한다(`renderer-call.ts:21-24`). 이건 부등식 단언으로 지킨다.
5. **테스트가 없는 경계.**
   - `windows/app-protocol.ts:12-13`: `__api`는 GET 말고는 405여야 한다.
   - `detect-view.ts:107`: 렌더러 호출은 JSON으로만 싣는다. 알약·언어 브리지에는 같은 검사가 있다.
   - `dev/vite-process.ts`: 테스트 파일이 아예 없다.
   - `data-guard.ts:73`: 사본의 실제 `PG_VERSION`을 본다.
   - `quit-flow.ts:369-373`: `CloseFlowDeps`를 넓히지 않는다. `expectTypeOf`로 지키면 lint가 잡는다.

### C: 우회 정당화

| 위치 | 무엇 | 처리안 | 난이도 |
| --- | --- | --- | --- |
| `i18n/locale.ts:4` | "contracts를 들이면 패키징이 바뀐다"며 `pickUiLanguage` 규칙을 복제한다 | `@damwha/contracts`를 main 빌드에 번들링하고 직접 import한다 | 중 |
| `main.ts:799` | 분석 중인지 조회하다 실패하면 `false`로 바꾼다("종료를 막는 것보다 낫다") | `분석 중/아님/확인 불가` 셋으로 나누고, 확인 불가면 종료 확인으로 간다 | 중 |
| `windows/renderer-call.ts:22` | 타임아웃 뒤 남은 리스너를 120초 타이머로 늦게 지운다 | `AbortSignal`로 바로 정리한다 | 중 |
| `app/meeting-detection.ts:96,373` | `finish` 뒤 종료 상태를 세 번 폴링해서 메운다 | `finishRecording()`이 결과를 돌려주게 한다. fe에는 이미 `stopSettled`가 있다 | 중 |
| `windows/migration-window.ts:82` | 숨은 창을 파괴하면 await가 안 끝나서 abort 리스너로 따로 정리한다 | `inHiddenWindow`가 abort와 경주하게 한다 | 소 |
| `main-window-controller.ts:42-47` (?) | `finishAttach`를 동기로 둔 이유가 microtask 순서다 | 세대 토큰으로 판정한다 | 중 |
| `windows/shell-window.ts:35-38` (?) | supervisor `set()`이 값이 같아도 emit해서 화면이 URL을 비교한다 | `set()`에서 같은 값이면 emit하지 않는다. 다른 구독자가 그 emit에 기대는지 먼저 본다 | 중 |
| `status-window.ts:209-210` (?) | 던지지 않는다는 계약(`onAction`)을 한 번 더 try/catch한다 | 지우거나 "마지막 방어선"으로 다시 쓴다 | 소 |
| `window-background.ts:5-6` (?) | 앱 안 테마 대신 macOS 설정만 본다 | desktop/CLAUDE.md에 적힌 알려진 한계다. 고치려면 테마 원본을 main으로 옮겨야 한다 | 중 |
| `main.ts:164-168` (?) | "종료 중" 화면에 5초 상한을 건다 | 봉쇄된 렌더러는 외부 요인이라 D에 가깝다 | — |

죽은 지시문 `diagnostics/stderr.ts:9` `eslint-disable`과 `main.ts:1212` `prettier-ignore`는 A(삭제)로 분류했다. desktop에는 eslint도 prettier도 없다.

### D⚠: 낡은 주석

**#177 분리 이후 위치가 낡은 것 (약 20곳, 한 번에 훑을 수 있다).** 주석은 "main.ts의 X"라고 하는데 X는 지금 다른 모듈에 있다.
- `service-lifecycle`: `activeWindow`·`createSupervisorFor`·`start`·`reportFailure`. 해당 주석: `spawn-guard.ts:11-16`, `reap-on-start.ts:8`, `window-flow.ts:25,40`, `shell-latch.ts:11-13,23-25`, `main.ts:420-421`.
- `quit-coordinator`: 종료 예외의 catch와 `beginQuit`. 해당 주석: `quit-flow.ts:204,489`, `reap-on-quit.ts:117,201-206`, `restore-flow.ts:89`, `update/scheduler.ts:10`.
- `status-feed`: `renderStatus`·`lastStatusLine`. 해당 주석: `main.ts:773,1598`, `service-lifecycle.ts:311`.
- `renderer-target`: URL 선택. 해당 주석: `dev/vite-origin.ts:2`, `service-lifecycle.ts:81`("4b에서 들어온다"는 완료 전 서술).
- `status-actions`: 배선. 해당 주석: `status-window.ts:43-47`.
- 이름이 낡은 것: `main.ts:238-241` `readinessTimer`(지금은 `readiness`). `causes.ts:85-88` "main.ts가 던진다"(지금은 `reap-on-start.ts`).

**#122(고정 화면 origin) 이후 틀린 것**
- `renderer-target.ts:23`, `window-flow.ts:120`: "API origin을 로드한다"고 적혀 있다. 지금은 `damwha://app`이다.
- `menu-template.ts:8`, `system-audio-protocol.ts:5`: 렌더러→main 경로가 "없다"거나 "유일하다"고 적혀 있다. `__api`가 두 번째 경로다.
- `system-audio-protocol.ts:153`: "no-referrer면 403"이라고 적혀 있다. packaged에서는 호출 프레임을 검증한 뒤 허용한다. dev에만 맞는 설명이다.

**Docker·uv 시절의 흔적**
- `spawn-guard.ts:5`, `window-flow.ts:109`: `docker compose`라고 적혀 있다. 지금은 번들 postgres다.
- `status-view.ts:65`: Docker Desktop·`UV_BIN`·`DOCKER_BIN` 안내가 있다고 적혀 있다. 그 안내는 `HINTS`에서 이미 빠졌다.
- `causes.ts:164`: "메이저 업그레이드는 Phase 6"이라고 적혀 있다. 6b 스펙이 `pg_upgrade`를 범위에서 뺐다.

**동작 설명이 틀린 것**
- `quit-flow.ts:327-329`: 종료 결과의 "세 번째 상태"라고 적혀 있다. F2 이후 사라졌고, 같은 파일 176-178줄이 그렇게 적고 있다.
- `quit-flow.ts:561`: `running()`이 "로그 문구 전용"이라고 적혀 있다. 실제로는 `main.ts:207`의 `isShuttingDown` 판정에 쓰인다.
- `quit-flow.ts:140`: 메모 flush 경로가 "React cleanup뿐"이라고 적혀 있다. 지금은 브리지가 직접 flush한다(`recording-bridge.ts:162`).
- `quit-flow.ts:362,406`: "90초 뒤 sweeper"라고 적혀 있다. 실제로는 마지막 입력이 90초보다 오래됐는지를 30초마다 검사한다(`be/src/live/live-orphan.service.ts`).
- `quit-coordinator.ts:121-127`: catch에 오는 것은 "beginQuit 뒤의 예외뿐"이라고 적혀 있다. `beginQuit` 자체가 던지는 경우가 빠졌다(아래 결함 1).
- `reap-on-quit.ts:24-26`: worker의 두 번째 신호가 `proc.kill()`이라고 적혀 있다. 실제로는 `killpg`가 우선이다(desktop 1과 같은 오류가 세 번째 파일에서 나왔다).
- `window-flow.ts:4`: "서비스를 다시 띄우지 않는다"고 적혀 있다. 조건에 따라 `start()`를 부른다.
- `window-flow.ts:28-30,75-76`: "감독자가 없으면 항상 true"라고 적혀 있다. `lastStartFailure`가 있으면 false다.
- `window-flow.ts:71`: `resolveRepoRoot`가 대화상자를 띄운다고 적혀 있다. 지금은 동기로 검사만 한다.
- `spawn-guard.ts:16`, `window-flow.ts:94`: `quitting`이 before-quit 시점에 켜진다고 적혀 있다. 실제로는 beginQuit 뒤에 켜진다.
- `asked-window.ts:23`, `status-actions.ts:26`, `status-window.ts:44`: `onAction`이 거부되면 "묻는 고리가 끊긴다"고 적혀 있다. 지금은 거부를 잡고 이어 간다.
- `status-view.ts:167-171,184,266,451-453`: 버튼이 `restartRefused`로 비활성을 정한다고 적혀 있다. 실제로 HTML은 `restart.disabled`를 읽는다. `restartRefused`는 죽은 필드다.
- `shell-hints.ts:131`: worker가 작업을 마치는 데 "최대 90초"라고 적혀 있다. 90초는 종료 유예일 뿐이고, 계속 기다리면 반복된다.
- `main.ts:1321`: "activate에서 start를 부르면 넷을 또 띄운다"고 적혀 있다. 지금은 `existing.retry()`를 부른다.
- `main.ts:1364`: 재시작 안내의 "유일한 경로"가 대화상자라고 적혀 있다. 상태 창에도 뜬다.
- `main.ts:1379-1382`: `activeWindow()`가 null인 경우를 좁게 적었다. 창을 닫았을 때도 null이고, 소비자는 10곳이다.
- `main.ts:1240`: `.env`가 "실해 없음"이라고 적혀 있다. 앱이 주입하지 않은 키에는 맞지 않는다.
- `diagnostics/causes.ts:10`: 테스트 경로가 틀렸다(`tests/windows/recovery-hint.test.ts`).
- `diagnostics/stderr.ts:1-4,102`: 범위가 "API 자식"이라고 적혀 있다. 지금은 모든 자식이 쓴다.
- `windows/permissions.ts:4`: "마이크만" 허용한다고 적혀 있다. 실제로는 `media` 전체(영상 포함)를 자기 origin에 준다. 위험은 낮지만, 주석을 고치거나 `mediaTypes`를 검사해야 한다.

**범위 밖 문서 드리프트.** desktop/CLAUDE.md와 fe `client.ts:57-58`이 "causes.ts 머리 주석이 사본을 금한다"고 인용하는데, 그 머리 주석에는 그런 문장이 없다.

### 곁가지: 동작 결함

| # | 위치 | 무엇 | 판정 |
| --- | --- | --- | --- |
| 1 | `app/quit-flow.ts:235` | `deps.beginQuit()`이 try/finally 밖에 있다. `cleanup`의 dispose 여섯 중 하나라도 동기로 던지면 메모 flush·핸드셰이크·`stopServices`를 모두 건너뛰고 `quitNow()`로 끝난다. 그러면 detached worker·postgres가 남는다. **두 패스가 같이 찾았다.** | 구조 확인. 실제로 던지는 dispose는 미확인. 확률 낮고 영향 큼 |
| 2 | `app/reap-on-start.ts:24` + `orphans.ts:613` | 회수 뒤 생존자를 다시 스캔할 때(`survivingOrphans`) 읽을 수 없는 줄과 빈 출력을 "생존자 없음"으로 처리한다. 첫 스캔은 같은 입력을 거부한다. 증명 없이 데이터 가드(스냅샷·교체)로 넘어간다. #189 2번과 같은 유형이다. | **확인. 영향 중** |
| 3 | `services/model-readiness.ts:155` | worker는 readiness에 `"DISK_FULL: …"`을 쓰는데(`downloads.py:201`), `CODE_SHAPE`는 소문자 코드만 떼어 낸다. 그래서 상태 창에 `DISK_FULL:` 머리가 그대로 보이고 디스크 부족 복구 안내도 붙지 않는다. | **확인. 표시 결함** |
| 4 | `app/meeting-detection.ts:228` | 카드를 띄우기 전 snapshot이 한 번 타임아웃이면 idle로 돌아가고 다시 시도하지 않는다. 헬퍼는 변화가 있을 때만 쓰므로, 같은 회의가 이어지는 동안 카드가 안 뜰 수 있다. | **확인. 영향 낮음~중** |
| 5 | `diagnostics/causes.ts:308` | `spawnNotFound`의 `/spawn \S+ ENOENT/`는 공백 든 앱 경로(`/Volumes/My Apps/…`)를 놓친다. 그러면 번들 누락 복구 안내가 빠진다. | **확인. 영향 낮음** |
| 6 | `main.ts:1333` | `rendererTarget.target()`을 await한 뒤 창·종료·세대를 다시 보지 않고 `loadURL`한다. dev에서 Vite를 기다리는 동안 창을 닫으면 문제가 된다. | 확인. 대부분 dev |
| 7 | `app/quit-flow.ts:240,403` | 메모 flush가 녹음 중지 핸드셰이크 **전에만** 있다. 핸드셰이크 동안 친 메모는 debounce 안에 남는다. | 확인. 창이 좁음 |
| 8 | `app/meeting-detection.ts:396` | `abandon()`은 중지가 실패해도 `lost`("녹음이 끊겼어요")를 보인다. | 확인. 문구 정확성 |
| — | `asked-window.ts:116`(새로고침 뒤 알약 너비), `main.ts:636`(옛 창 종료가 새 창의 시스템 오디오를 끔) | | 미확인 |

죽은 코드: `ServiceRow.restartRefused`, `shell-window.ts:12`의 `lastMeaningfulLine` 재노출, `shell-hints.ts`의 `RETRY_LAYERS.job`(문구 속 버튼 이름도 fe와 다르다), `main.ts:600`의 늘 참인 조건.

### 교차 검증

- desktop 1과 달리 **두 패스가 D⚠를 약 20건 같이 찾았다.** union 약 60건의 3분의 1이다. 서브에이전트 지침에 "다른 런타임 대조"와 "#177로 옮겨 간 이름 grep"을 넣은 효과로 보인다. 그래도 나머지 3분의 2는 한쪽만 찾았다.
- 동작 결함은 codex가 주로 찾았다(9건 주장 중 7건 확인). 서브에이전트는 1번(beginQuit)을 codex와 함께 짚었고, 3번(DISK_FULL)을 혼자 찾았다.
- C는 codex가 다시 더 엄격했다. 서브에이전트 6건, codex 5건이고 겹친 것은 0건이다.
