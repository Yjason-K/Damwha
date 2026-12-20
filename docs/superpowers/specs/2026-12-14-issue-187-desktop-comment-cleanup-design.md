# desktop 주석을 분류대로 검사로 옮기거나 지운다 (#187, desktop 적용)

- 작성일: 2026-12-14
- 선행 branch/commit: `dev` / `5294520a` (PR #185 병합 직후). 작업 브랜치 `refactor/issue-187-comment-audit`
- 근거: GitHub 이슈 #187과 그 점검 보고 세 건
  - [desktop 1 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7686712999) — `services`·`services/postgres`·`config`·`process`
  - [desktop 1 보강](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7686791646) — codex 2차 패스
  - [desktop 2 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7687016674) — `app`·`windows`·`diagnostics`·`update`·`dev`·`i18n`·`main.ts`
- 사용자 결정:
  - 범위는 **desktop 적용만**이다. fe·be·worker는 점검이 끝난 뒤 각자 spec을 쓴다(검사 수단부터 다르다 — fe는 eslint, be는 lint 없음, worker는 ruff).
  - **PR을 주제별로 다섯으로 나눈다**(§5, 방식 2).
- 블록 단위 분류표: [`reports/2026-12-14-issue-187-desktop-audit/`](../reports/2026-12-14-issue-187-desktop-audit/README.md).
  아래에서 "점검 보고"라 하면 이 분류표를 뜻한다 — 이슈 코멘트는 그 요약이다.
- 설계 리뷰: 빌더 점검(서브에이전트) 1회. 분류표가 레포에 없다는 점, PR 1·3 수정의 동작 동일성 기준, 주석이 아닌 곳의
  D⚠ 처리를 지적받아 반영했다. 틀린 사용자 문구는 #189로 보낸다(사용자 결정).
- 대체 범위: 없음.

## 1. 왜

에이전트가 쓴 코드에서 주석은 설명이 아니라 다음 에이전트가 따라 할 선례가 된다. 강제력은 없는데, 규칙을 주석으로만
적어 두면 다음 에이전트는 그 규칙을 지킬 수도 어길 수도 있고, 우회를 정당화하는 주석은 그 우회를 정상 패턴처럼 보이게
한다(#187 배경). 목표는 셋이다: 지켜야 할 제약은 기계가 강제하게 하고, 우회 정당화는 근본 수정하거나 이슈로 떼고,
남는 주석은 코드로 담을 수 없는 "왜"만 담게 한다.

desktop을 먼저 하는 이유: 주석 비율이 가장 높고(29%, 테스트 제외 4,810줄) 점검이 끝났다. 점검에서 드러난 것:

- 가장 큰 덩어리는 **이미 테스트가 지키는 규칙을 다시 말하는 주석(B✓, 약 650블록)**이다. 대부분 같은 블록에 "왜"가 섞여 있다.
- 진짜로 강제력이 없는 규칙(B, 약 130블록)은 몇 가지 주제로 모인다 — electron import 금지(약 25곳), 런타임을 넘는
  문자열 계약(TS↔Python·be·fe·cli), 두 번 적힌 상수, 테스트 없는 순수 동작.
- 지금 코드와 다른 낡은 주석(D⚠)이 약 120건이다. 그 3분의 1은 #177 분리 뒤 위치가 낡은 것("main.ts의 X")이다.

## 2. 목표·비목표·실패 조건

목표
- 점검 보고의 B 항목마다 검사(구조 테스트·계약 테스트·단위 테스트·타입)를 더하고, 그 검사가 대신하는 주석 문장을 지운다.
  **추가한 검사는 일부러 위반을 넣어 실패하는 것을 확인한다.**
- C 항목마다 근본 수정하거나 이슈로 떼어 정당화 문구를 이슈 번호로 바꾼다(§4.3).
- A를 지우고, B✓는 규칙 문장만 지우고, 낡은 D(D⚠)를 지금 코드에 맞게 고친다.
- 적용 전후 desktop 주석 비율과 분류별 처리 결과를 결과 보고서에 남긴다.

비목표
- 동작 변경과 버그 수정. 점검에서 나온 결함은 #188·#189에서 따로 고친다. 이 작업 중 새 결함을 찾으면 #189에 더한다.
- D의 일괄 삭제, 주석 비율 목표치.
- `desktop/tests/` 안의 주석.
- fe·be·worker·cli의 주석. 계약 테스트가 그쪽 파일을 **읽기만** 한다.
- eslint·prettier 도입.

실패 조건(검사가 초록이어도 실패로 본다)
- "왜"(D)가 지워졌다 — 사고 이력, 외부 제약, 실측 근거. B✓ 블록에서 규칙 문장과 함께 이유 문장까지 지우는 것이 가장 흔한 경로다.
- 추가한 검사가 위반을 잡지 못한다(초록인데 아무것도 지키지 않는 테스트).
- 정리 PR(주석만 바꾸는 PR)에 동작 변경이 섞였다.
- 낡은 D를 "고친다"며 주석을 코드의 결함 쪽에 맞췄다. 주석이 맞고 코드가 틀린 경우(#189 2번 `lock.ts` 머리 주석처럼)는 주석을 두고 결함을 #189로 보낸다.

## 3. 분류 기준

#187의 넷에, 점검에서 쓴 두 표시를 더한다. 판정 질문은 **"이 주석의 내용을 검사로 만들 수 있는가?"**이고, 애매하면 B부터 따진다.

| 분류 | 정의 | 처리 |
| --- | --- | --- |
| A 코드 반복 | 코드·이름·타입을 읽으면 아는 내용. 죽은 지시문(`eslint-disable`·`prettier-ignore` — desktop에는 둘 다 없다)도 여기다 | 삭제 |
| B 강제 가능 | 지켜야 할 규칙·불변식인데 주석으로만 적혀 있다 | 검사를 더하고 대응 문장 삭제 |
| B✓ 이미 강제 | B인데 테스트·타입이 이미 지킨다 | 규칙 문장만 삭제. 같은 블록의 "왜"는 남긴다 |
| C 우회 정당화 | 바른 수정을 하지 않은 이유 | §4.3 |
| D 표현 불가한 왜 | 외부 제약(OS·Electron·Postgres·Python), 사고 이력, 실측 근거 | 유지 |
| D⚠ 낡은 D | D인데 지금 코드·다른 런타임의 동작과 다르다 | 지금에 맞게 고친다 |

경계 판정 규칙(점검에서 두 패스가 갈린 곳을 이렇게 정한다):
- **OS·외부 라이브러리 때문에 다른 길이 없으면 C가 아니라 D다.** 예: macOS에서 자식 아닌 프로세스의 종료를 폴링으로 기다리는 것(`orphans.ts:342`, `worker-shutdown.ts:220-223`).
- **의도된 제품 정책이면 C가 아니라 D다.** 예: 파생 설정은 재시작해야 바뀐다(`config-reload.ts:20-22`, `config.ts:374-386`). 정책 자체를 바꾸자는 제안은 이 작업 밖이다.
- **이미 알려진 한계로 문서에 적힌 것은 D다.** 예: 창 배경이 앱 안 테마 대신 macOS 설정을 따른다(`window-background.ts`, desktop/CLAUDE.md "창 배경과 셸 페이지").
- 줄 번호 참조(`foo.py:279`)는 낡기 쉽다. 고칠 때 줄 번호 대신 함수·상수 이름으로 가리킨다.

## 4. 처리 방식

### 4.1 검사 수단 — eslint 없이 vitest와 타입으로

desktop의 `lint`는 `tsc -p tsconfig.lint.json`이고(tests도 타입 검사한다), 테스트는 vitest다. 소스를 읽어 grep하는 테스트
(`tests/windows/shell-window.test.ts`)와 다른 패키지 파일을 읽어 대조하는 테스트(`tests/windows/shell-html.test.ts`가
`fe/src/index.css`를 읽는다)가 이미 있다. 이 두 선례를 넓힌다.

- **구조 테스트** — `desktop/tests/structure/` 새 폴더. `src/`를 읽어 import·호출 위치·옵션을 단언한다.
- **계약 테스트** — `desktop/tests/contracts/` 새 폴더. 다른 패키지(`be/worker`, `be/src`, `fe/src`, `cli/src`,
  `desktop/scripts`, `desktop/electron-builder.yml`)의 파일을 읽어 정규식으로 리터럴을 뽑고 desktop 쪽 값과 맞댄다.
  desktop 쪽 값은 소스를 grep하지 않고 **export된 상수를 import해** 쓴다(그래야 desktop 쪽 이름이 바뀌면 tsc가 잡는다).
  상대 파일에서 리터럴을 못 찾으면 실패한다 — "못 찾음"을 통과로 두면 상대가 이름을 바꿨을 때 검사가 조용히 사라진다.
- **단위 테스트** — 테스트 없는 순수 동작(`descendantPids`의 순서, `api-process` 런처 배선 등)은 기존 `tests/<경로>`에 더한다.
- **타입** — 필수 필드, 판별 유니온, `expectTypeOf`. lint가 잡는다.

### 4.2 검사를 더할 때마다

1. 검사를 쓴다.
2. 그 검사가 지키는 규칙을 **일부러 어기는 변경**을 넣어 실패하는 것을 본다. 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다.
3. codex에 "이 검사를 통과하면서 규칙을 어기는 코드"를 찾게 한다. 구멍이 나오면 메우거나 PR 본문에 한계로 적는다.
4. 검사가 대신하는 주석 문장을 지운다. 같은 블록의 "왜"는 남긴다.

### 4.3 C 처리

- 난이도 **소**는 이 작업에서 근본 수정한다(PR 3).
- **중·대**는 이슈 하나("주석 정리에서 분리한 근본 수정 후보")에 체크리스트로 모으고, 정당화 문구를 `#<번호>`로 바꾼다.
  #189와 같은 방식이다.

점검 보고의 C를 이 규칙으로 나눈 결과(§3 경계 규칙으로 D가 된 것은 뺐다):

| 처리 | 위치 | 무엇 |
| --- | --- | --- |
| PR 1 | `services/api-process.ts:10-17`, `services/postgres/migration-runner.ts:19-20` | `require("electron")` — 이미 있는 주입점(`forkFn`)으로 호출자가 넘기게 하고 기본값 삭제. 구조 테스트(§5 PR 1)가 이것을 전제로 한다 |
| PR 3 | `windows/migration-window.ts:82` | 숨은 창 파괴 시 await가 안 끝나 abort 리스너로 따로 정리 → `inHiddenWindow`가 abort와 경주하게 |
| PR 3 | `process/readiness.ts:46` | 가짜 시계 때문에 주입한 sleep 대신 실제 타이머 → 스케줄러를 같이 주입 |
| PR 3 | `services/supervisor.ts:125` | 선언 안 된 의존을 조용히 무시 → 필수·선택 의존을 선언으로 구분 |
| 이슈 | `services/postgres/migration-gate.ts:151` | 백업 검증이 `pg_restore --list`에서 멈춤. "Phase 5 리허설" 약속은 낡았다 |
| 이슈 | `i18n/locale.ts:4` | 패키징을 이유로 `pickUiLanguage` 규칙 복제 → contracts 번들링 |
| 이슈 | `main.ts:799` | 분석 중 조회 실패를 `false`로 → 세 상태 구분 |
| 이슈 | `windows/renderer-call.ts:22` | 120초 타이머로 리스너 늦게 정리 → `AbortSignal` |
| 이슈 | `app/meeting-detection.ts:96,373` | finish 뒤 세 번 폴링 → 결과를 돌려받기 |
| 이슈 | `windows/main-window-controller.ts:42-47` | microtask 순서에 기댄 동기 처리 → 세대 토큰 |
| 이슈 | `windows/shell-window.ts:35-38` | 같은 값도 emit하는 supervisor 때문에 URL 비교 → `set()`에서 거르기 |
| 이슈 | `config/config.ts:328-336` | `SUMMARY_LANGUAGE` 추가·삭제가 재시도에 반영 안 됨을 수용 → 파일 값·기본값 분리 재합성 |
| 이슈 | `services/worker-discovery.ts:102-114` | ps 평탄 문자열을 추정 판독 → 실제 argv 조회(`KERN_PROCARGS2`) 검토 |
| D로 | `status-window.ts:209-210` | 던지지 않는 계약을 한 번 더 try/catch — "마지막 방어선"으로 다시 적는다(PR 5) |
| D로 | `main.ts:164-168` | 종료 화면 5초 상한 — 봉쇄된 렌더러는 외부 요인 |

### 4.4 "점검 보고의 B 항목"의 범위

- 대상은 분류표의 **모든 B 행**이다. 종합 보고에 묶음으로 올린 것만이 아니다.
- B 행마다 셋 중 하나가 된다: 검사를 더해 주석을 지운다 / 검사를 만들 수 없어 D로 다시 분류하고 이유를 PR 본문에 적는다 /
  검사가 동작 변경을 요구해 이슈로 뗀다.
- 정리 PR(4·5)에서 분류표에 없던 B를 새로 찾으면: 코드를 바꾸지 않고 테스트만 더해 지킬 수 있으면 그 PR에서 **별도 커밋**으로
  더한다(테스트 추가는 동작 변경이 아니다). 코드를 바꿔야 하면 주석을 남기고 결과 보고서의 "남은 B"에 적는다.

### 4.5 동작 동일성 — PR 1~3의 코드 변경

PR 1~3의 코드 변경(C 수정, 상수 하나로 만들기, 순수 함수로 떼기, 타입 강화)은 **관찰 가능한 동작이 같아야 한다.**
같다는 것을 테스트로 보인다(변경 전 코드에서도 통과하는 테스트를 먼저 쓰고, 변경 뒤에도 통과). 보일 수 없으면 그 항목은
이슈로 뗀다. 예:
- `supervisor.ts:125` 의존 선언 검증 — 지금 모든 모드의 spec 조립이 검증을 통과함을 테스트로 보인 뒤에만 넣는다.
  검증이 실패하는 조립이 하나라도 있으면 동작 변경이라 이슈로 뗀다.
- `migration-window.ts:82` — abort 시 `setMigrating(false)`가 불리는 시점(동기·즉시)이 같음을 테스트로 고정한 뒤 바꾼다.

### 4.6 B✓ 삭제의 확인

B✓ 판정은 점검 보고가 "이 테스트가 지킨다"고 적은 것이다. 모두 변이로 확인하기에는 많다(약 650블록). 정리 PR마다:
- 지우는 B✓ 블록 중 **파일마다 최소 하나, PR당 최소 20개**를 골라 코드를 일부러 어겨 보고, 지목된 테스트가 실패하는지 본다.
  실패하지 않으면 그 블록은 B로 바꿔 PR 1~3의 방식으로 처리하거나(검사 추가), 처리할 수 없으면 남긴다.
- codex 리뷰에 "지운 주석 중 D(왜)였던 것"을 찾게 한다.

### 4.7 주석이 아닌 곳에서 드러난 것

점검이 주석을 읽다 주석 밖의 문제를 드러낸 경우. 이 작업은 동작을 바꾸지 않으므로(§2, §4.5) 아래로 보낸다.
- **사용자에게 보이는 문구가 틀렸다** — `shell-hints.ts:131` "worker가 작업을 마치는 데 최대 90초"(90초는 종료 유예일 뿐이고
  "계속 기다리기"로 반복된다). 사용자 결정: **#189로 보낸다.**
- **죽은 코드** — `ServiceRow.restartRefused`(`status-view.ts`), `process/executables.ts`의 `findExecutable`·`buildChildPath`,
  `windows/shell-window.ts:12`의 `lastMeaningfulLine` 재노출, `shell-hints.ts`의 `RETRY_LAYERS.job`, `main.ts:600`의 늘 참인 조건.
  루트 CLAUDE.md("관련 없는 죽은 코드는 지우지 말고 언급한다")대로 지우지 않고 §4.3의 이슈에 "죽은 코드" 절로 적는다.
  그 코드를 설명하는 주석은 PR 4·5에서 사실대로 고친다(예: "Task 11의 버튼이 쓴다" → 지운다, 쓰는 곳이 없으므로).
- **코드가 주석보다 넓다** — `windows/permissions.ts`는 "마이크만"이라고 적었지만 `media` 전체(영상 포함)를 자기 origin에 준다.
  주석을 실제 동작대로 고치고(PR 5), `mediaTypes` 검사로 좁히는 일은 §4.3의 이슈에 적는다.
- **주석이 맞고 코드가 틀렸다** — #189로 보낸다(§2 실패 조건).

## 5. PR 구성 (방식 2)

"동작을 바꾸는 변경과 주석만 바꾸는 변경을 섞지 않는다"를 지킨다. 검사와 그 검사가 대신하는 주석은 **같은 PR에서** 함께
지운다 — 리뷰어가 "이 주석이 지워져도 되는가"를 그 자리에서 판단할 수 있게. 다섯 PR은 순서대로 머지하고, 각 PR은
앞 PR이 머지된 `dev`에서 분기한다(같은 주석을 여러 PR이 건드리므로 병렬은 충돌한다). 모든 PR 본문은 `Refs #187`이다.
마지막 PR도 `Closes`를 쓰지 않는다 — #187에는 fe·be·worker가 남아 있다.

### PR 1 — 구조 테스트 (`tests/structure/`)

- **electron 값 import 허용 목록.** 값 import는 `main.ts`, `windows/menu.ts`, `windows/migration-window.ts`,
  `windows/permissions.ts`, `windows/shell-window.ts` 다섯 파일에만 있다(5294520a 기준). 이 목록 밖의 `src/**/*.ts`에서
  `from "electron"`은 `import type`만, `require("electron")`은 0회임을 단언한다. 그 전에 §4.3의 `require` 두 곳을 없앤다.
  이 검사가 "electron을 값으로 import하지 않는다" 주석 약 25곳을 대신한다.
- preload·`ipcMain`·`contextBridge`가 `src/`에 없다(`menu-template.ts:8-10` 외).
- `webRequest.onBeforeRequest` 등록은 `src/` 전체에 한 번(`main.ts:1503`).
- 한 곳에서만 만드는 것들: flows 래치·메인 창 생성·유예 초과 질문(`main.ts:231-236`, `680-683`, `868-871`),
  `flows.quit.allow()` 호출(`quit-coordinator.ts`만).
- import 경계: `services/supervisor.ts`의 import 허용 목록(DB·`ps`를 모른다, `supervisor.ts:27-45`).
  자식 env는 `childEnv`로만 만든다 — `appOwnedChildEnv(`·`sanitizeChildEnv(` 호출이 `config/config.ts` 밖에 없다(`config.ts:192-194,237-239`).
- `app/meeting-detection.ts`에 `setTimeout`·`setInterval`·`Date.now`가 없다(시간은 deps로만, `meeting-detection.ts:5`).
- 셸 창 보안·포커스 옵션: `shell-window.test.ts`의 grep을 asked·pill·detect 창으로 넓힌다(preload 없음, `focusable:false` 등).

### PR 2 — 계약 테스트 (`tests/contracts/`)와 두 번 적힌 상수

런타임·패키지를 넘는 계약:

| desktop | 상대 |
| --- | --- |
| `services/supervisor.ts` `EMBED_WRITER`, `windows/status-view.ts:299-303` | `be/worker/damwha_worker/embed_service.py`의 writer |
| `services/worker.ts:14,16` ready·reconnect 정규식 | `be/worker/damwha_worker/__main__.py`의 로그 줄 두 개 |
| `config/config.ts` `APP_WORKER_PREFIX` | `be/src/jobs/worker-identity.ts` |
| `process/orphans.ts` `RUN_ID_FLAG` | `be/worker/damwha_worker/runtime_report.py` `RUN_ID_PREFIX` |
| `services/model-readiness.ts` `STALL_MS` | fe `MODEL_STALL_MS`(같아야 한다), worker `HF_STALL_SECONDS` 기본값(작아야 한다) |
| `services/model-readiness.ts` `MODEL_READINESS_KEY` | `be/worker/damwha_worker/db/core.py` |
| `services/api-file.ts` api.json 필드 | `cli/src/connection.ts` |
| `diagnostics/causes.ts` `diskFull` | `be/worker/damwha_worker/models/disk.py`, `pipeline/model_jobs.py`, `fe/src/shared/api/client.ts` |
| `diagnostics/stderr.ts` `startup failed:` | `be/src/main.ts` |
| `dev/vite-origin.ts` `VITE_ORIGIN` | `fe/vite.config.ts`의 `port`·`strictPort` |
| `app/detection-host.ts` 75초 | fe live-recorder·live API의 flush·drain·POST 상한의 합 |
| `update/release-check.ts` `TAG_SHAPE` | `desktop/scripts/lib/release-tag.mjs` |
| `process/runtime-paths.ts` `out/mac-arm64` | `desktop/electron-builder.yml` |

desktop 안에서 두 번 적힌 상수는 한쪽이 다른 쪽을 import하게 바꾼다(테스트가 아니라 코드로 하나로 만든다):
`ASK_RETRY_LIMIT`(`asked-window.ts:39`, `status-window.ts:101`), 2초 주기(`readiness-watch.ts` `READINESS_REFRESH_MS`,
`supervisor.ts` `DEFAULT_READINESS_POLL_MS`). `RENDERER_CALL_CAP_MS`가 다른 렌더러 상한보다 크다는 부등식은 단언한다.
`shell-hints.ts:131` 문구의 "90초"는 **묶지 않는다** — 문구 자체가 틀렸다(§4.7). 문구가 #189에서 고쳐진 뒤에 묶는다.
상수를 하나로 만드는 것은 값이 그대로이므로 동작 변경이 아니다.

### PR 3 — 단위 테스트·타입·작은 C

- 테스트 없는 동작을 고정한다: `process/process-tree.ts` `descendantPids`(root 제외, 부모가 자식보다 앞 — 파싱·탐색을 순수 함수로
  떼어 테스트), `services/api-process.ts` 런처 배선 다섯(spawn 때 pid 갱신, error 뒤 exit가 결과를 덮지 않음, 종료 리스너 예외,
  늦은 onExit 즉시 호출, kill 예외), `windows/app-protocol.ts` `__api`의 GET 외 405, `windows/detect-view.ts` 렌더러 호출 JSON,
  `app/data-guard.ts:73` 사본의 실제 `PG_VERSION`, `dev/vite-process.ts`(테스트 파일이 없다).
- 타입으로 옮긴다: `StopWorkerOptions.log` 필수(`worker-shutdown.ts:49-50`), `CloseFlowDeps`를 넓히지 않음(`expectTypeOf`,
  `quit-flow.ts:369-373`). `StopOutcome`·`LaunchResult` 판별 유니온(`types.ts:96-140`)은 호출부가 넓으면 이슈로 뗀다.
- §4.3의 PR 3 C 셋.
- 위 테스트를 쓰다 결함이 드러나면 고치지 않고 `it.todo`나 실패 재현을 #189에 붙인다(§4.5).

### PR 4·5 — 정리 (주석만)

- PR 4: `services`·`services/postgres`·`config`·`process`. PR 5: `app`·`windows`·`diagnostics`·`update`·`dev`·`i18n`·`main.ts`.
- 커밋을 셋으로 나눈다: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`.
- 낡은 D 중 #177 분리 뒤 위치가 낡은 것("main.ts의 X")은 grep으로 한 번에 훑고, 점검 보고에 없던 것도 고친다.
- 어느 선언에도 붙지 않는 JSDoc(`worker-shutdown.ts:92-121`, `config.ts:44-60`·`237-256`, `main.ts:1393-1406`)은 제 선언 위로 옮긴다.
- §4.6의 B✓ 확인을 한다.

## 6. 검증

PR마다:
- `pnpm --filter damwha-desktop run lint`, `pnpm --filter damwha-desktop run test`. 테스트 수가 0이 아닌지 본다
  (`pnpm desktop exec`는 테스트 0개로 exit 0을 낸다 — `--filter`를 쓴다).
- PR 1~3: §4.2의 위반 확인 기록. PR 4·5: §4.6의 B✓ 변이 표본 기록.
- codex 리뷰: PR 1~3은 "동작이 바뀌었는가", PR 4·5는 "지운 주석 중 D였던 것".

마지막 PR 뒤:
- `pnpm build`·`pnpm test`·`pnpm lint`(루트). worker는 바뀌지 않지만 계약 테스트가 읽는 파일이라 `pnpm worker:test`도 돌린다.
- 적용 전후 비율을 같은 방식으로 재서 결과 보고서에 남긴다. 주석 줄은 `//`·`/*`·`*`·`#`로 시작하는 줄로 근사한다:
  `find desktop/src -name '*.ts' ! -name '*.test.*' | xargs grep -hcE '^\s*(//|/\*|\*|#)' | paste -sd+ - | bc`(분자),
  `find desktop/src -name '*.ts' ! -name '*.test.*' | xargs cat | wc -l`(분모).
  적용 전 기준은 `5294520a`의 desktop/src 29%(16,557줄 중 4,810줄)다.

## 7. 완료 조건

- [ ] PR 1~5가 `dev`에 머지됐다.
- [ ] 점검 보고 세 건의 B 항목마다 검사가 있거나, 없는 이유(이슈 번호)가 결과 보고서에 있다.
- [ ] 추가한 검사마다 위반 확인 기록이 PR 본문에 있다.
- [ ] §4.3의 C가 고쳐졌거나 이슈 체크리스트에 있고, 해당 주석이 이슈 번호를 가리킨다.
- [ ] A·B✓·D⚠ 처리 후 desktop lint·test, 루트 build·test·lint, worker:test가 통과한다.
- [ ] 결과 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-desktop-comment-cleanup-results.md`에 적용 전후 비율과
      분류별 처리 결과가 있다.

## 8. 빌더에게 남기는 것

- 구조·계약 테스트의 파일 나눔과 헬퍼(소스 읽기, 리터럴 뽑기) 모양.
- 계약 테스트에서 상대 리터럴을 뽑는 정규식의 엄격함. 단 "못 찾으면 실패"는 지킨다.
- PR 3의 판별 유니온을 이번에 할지 이슈로 뗄지(호출부 범위를 보고).
- 점검 보고의 블록 단위 판정이 틀렸다고 보면 그 자리에서 다시 분류한다. 판정을 바꾼 것은 PR 본문에 적는다.
