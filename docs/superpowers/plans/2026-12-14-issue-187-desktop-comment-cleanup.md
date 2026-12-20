# #187 desktop 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** desktop 주석 중 규칙(B)은 vitest·타입 검사로 옮기고, 우회 정당화(C)는 고치거나 이슈로 떼고, 코드 반복(A)·이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:** eslint 없이 vitest로 검사한다. `desktop/tests/structure/`는 `src/`를 읽어 import·호출 위치를 단언하고, `desktop/tests/contracts/`는 다른 패키지 파일을 읽어 리터럴을 desktop의 export 상수와 맞댄다. PR 다섯을 순서대로 머지한다: 구조 → 계약 → 단위·타입·작은 C → 정리(desktop 1 디렉터리) → 정리(desktop 2 디렉터리).

**Tech Stack:** TypeScript 5.9, vitest 4, Electron 44.3 (main), Node 22.

**Spec:** `docs/superpowers/specs/2026-12-14-issue-187-desktop-comment-cleanup-design.md` — 블록 단위 분류표는 `docs/superpowers/reports/2026-12-14-issue-187-desktop-audit/`(README에 묶음 → 파일 표).

## Global Constraints

- PR 1~3의 코드 변경은 관찰 가능한 동작이 같다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓰고 변경 뒤에도 통과시킨다. 보일 수 없으면 이슈로 뗀다 (spec §4.5).
- PR 4·5는 주석만 바꾼다. 테스트 추가는 별도 커밋으로만 허용(spec §4.4).
- 검사를 더할 때마다: 일부러 위반을 넣어 실패를 보고 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다 (spec §4.2).
- 검사가 대신하는 주석 **문장**만 지운다. 같은 블록의 "왜"(사고 이력·외부 제약·실측)는 남긴다.
- 계약 테스트에서 desktop 쪽 값은 export된 상수를 import한다. 상대 파일에서 리터럴을 못 찾으면 실패한다.
- 동작 결함을 찾으면 고치지 않고 #189에 더한다. 사용자 문구는 바꾸지 않는다(`shell-hints.ts` "90초"는 #189-14).
- 죽은 코드는 지우지 않는다(루트 CLAUDE.md). C 이슈의 "죽은 코드" 절에 적는다.
- 테스트 명령은 `pnpm --filter damwha-desktop run test` / `run lint` — `pnpm desktop exec`는 테스트 0개로 exit 0을 낸다. 출력의 테스트 수가 0이 아닌지 본다.
- 커밋 메시지는 한국어, 끝에 `Refs #187`과 세션 줄. PR 본문은 `Refs #187`(마지막 PR도 `Closes` 금지). base는 `dev`.
- PR 2부터는 앞 PR이 머지된 `dev`에서 새 브랜치를 판다(`refactor/issue-187-desktop-<주제>`). 줄 번호는 `5294520a` 기준이라 밀린다 — 내용으로 찾는다.

## Review Focus

1. **주석 속 글자에 걸리는 구조 테스트** — `preload`·`ipcMain`·`from "electron"`이 주석 안에만 있어도 빨갛게 되거나, 반대로 코드에서 지워도 주석 때문에 "있음"으로 센다. → Task 1의 `stripComments` 테스트.
2. **여러 줄 import** — `import {\n  app,\n  BrowserWindow,\n} from "electron"`을 한 줄 정규식이 놓쳐 허용 목록이 뚫린다. → Task 1의 `electronImports` 테스트.
3. **type과 값이 섞인 import** — `import { session, shell, type BrowserWindow } from "electron"`(permissions.ts)은 값 import다. `import { type A, type B }`만 type-only다. → Task 1.
4. **상대 리터럴을 못 찾았는데 통과** — 상대가 상수 이름을 바꾸면 검사가 조용히 사라진다. → Task 7의 `extractOne` 테스트(못 찾음·여러 개 모두 throw).
5. **B✓ 블록에서 "왜"까지 지움** — 규칙 문장과 이유 문장이 한 블록에 섞여 있다. → Task 19·20의 codex 리뷰 프롬프트와 B✓ 변이 표본.

---

## PR 1 — 구조 테스트 (브랜치 `refactor/issue-187-comment-audit`, spec·분류표 커밋 위)

### Task 1: 소스 읽기 헬퍼

**Files:**
- Create: `desktop/tests/structure/source.ts`
- Test: `desktop/tests/structure/source.test.ts`

**Interfaces:**
- Produces:
  - `srcFiles(): string[]` — `desktop/src` 아래 `*.ts`의 src 기준 상대 경로(`"main.ts"`, `"windows/menu.ts"` …), 정렬.
  - `readSrc(rel: string): string` — 원문.
  - `stripComments(text: string): string` — `//`·`/* */` 주석을 지운 코드. 문자열·템플릿 리터럴 안의 `//`(예: `"http://..."`)는 보존.
  - `electronImports(code: string): { kind: "value" | "type"; text: string }[]` — `stripComments`를 거친 코드에서 `from "electron"` import 문(여러 줄 포함)을 찾아 분류. `import type …`, 또는 중괄호 안 이름이 전부 `type X`면 `"type"`, 그 밖은 `"value"`.
  - `countCalls(code: string, needle: string): number` — `stripComments`를 거친 코드에서 리터럴 부분 문자열 개수.

- [ ] **Step 1: 테스트 작성** — `source.test.ts`:
  - `stripComments('const u = "http://x"; // preload\n/* ipcMain */ f();')`의 결과에 `"http://x"`와 `f()`가 있고 `preload`·`ipcMain`이 없다.
  - `electronImports('import {\n  app,\n  BrowserWindow,\n} from "electron";')` → `[{ kind: "value" }]`.
  - `electronImports('import { session, shell, type BrowserWindow } from "electron";')` → `kind: "value"`.
  - `electronImports('import { type A, type B } from "electron";')`와 `'import type { A } from "electron";'` → 둘 다 `kind: "type"`.
  - `electronImports('// import { app } from "electron";')` → `[]`.
  - `srcFiles()`에 `"main.ts"`와 `"windows/menu.ts"`가 있고 `.test.ts`는 없다.
- [ ] **Step 2: 실패 확인** — `pnpm --filter damwha-desktop run test -- tests/structure/source.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3: 구현** — 주석 제거는 문자열 상태(`'`·`"`·`` ` ``)를 추적하는 한 번 훑기. 정규식 하나로 하지 않는다(문자열 속 `//` 때문).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS.
- [ ] **Step 5: 커밋** — `test(desktop): 구조 테스트용 소스 읽기 헬퍼를 둔다`.

### Task 2: `require("electron")` 두 곳을 주입으로 바꾼다 (spec §4.3, C 소)

**Files:**
- Modify: `desktop/src/services/api-process.ts:10-17` (`electronUtilityProcess`), 그 기본값을 쓰는 런처 함수
- Modify: `desktop/src/services/postgres/migration-runner.ts:19-20` (같은 모양)
- Modify: 두 런처의 호출 경로(값은 electron을 값으로 import해도 되는 `main.ts`에서 들어온다 — 지금 `forkFn`이 어떻게 흘러가는지 따라가 그 끝에서 `utilityProcess.fork`를 넘긴다)
- Test: `desktop/tests/services/api-process.test.ts`, `desktop/tests/services/postgres/migration-runner.test.ts`

**Interfaces:**
- Produces: 두 런처에서 `forkFn: ForkFn`(`process/tool-runner.ts`의 기존 타입)이 **필수** 인자. 기본값 함수 `electronUtilityProcess`는 없어진다.

- [ ] **Step 1: 동일성 테스트** — 기존 테스트가 `forkFn`을 주입해 packaged 경로를 이미 덮는지 확인한다. 덮지 않으면 "주입한 `forkFn`이 같은 modulePath·args·env로 한 번 불린다"를 더하고 **변경 전 코드에서** 통과시킨다.
- [ ] **Step 2: 기본값 제거, 인자 필수화, 호출 경로에서 넘기기.** 대응 주석("electron을 모듈 최상단에서 값으로 import하지 않는다 …")에서 규칙 문장은 지우고, Task 3의 구조 테스트가 그 규칙을 지킨다는 사실은 적지 않는다(A가 된다). 죽은 `eslint-disable` 줄도 지운다.
- [ ] **Step 3: lint·test** — `pnpm --filter damwha-desktop run lint && pnpm --filter damwha-desktop run test` → 0 errors, 전체 PASS.
- [ ] **Step 4: 커밋** — `refactor(desktop): utilityProcess를 require 대신 주입으로 받는다`.

### Task 3: electron 값 import 허용 목록

**Files:**
- Create: `desktop/tests/structure/electron-imports.test.ts`
- Modify: "electron을 값으로 import하지 않는다" 류 주석이 있는 src 파일들(찾기: `grep -rn "electron을 값으로\|electron 값\|electron을 모듈" desktop/src`)

**Interfaces:**
- Consumes: Task 1의 `srcFiles`, `readSrc`, `electronImports`, `countCalls`.

- [ ] **Step 1: 테스트 작성**
  - `ELECTRON_VALUE_ALLOWED = ["main.ts", "windows/menu.ts", "windows/migration-window.ts", "windows/permissions.ts", "windows/shell-window.ts"]`.
  - 허용 목록 밖의 모든 `srcFiles()`에서 `electronImports(...)`에 `kind: "value"`가 없다. 실패 메시지에 파일 경로와 import 문.
  - 모든 파일에서 `countCalls(code, 'require("electron")') === 0`.
  - 허용 목록의 각 파일은 실제로 값 import가 있다(목록이 낡으면 실패 — 지워진 파일을 목록에 두지 않게).
- [ ] **Step 2: 통과 확인** — PASS(Task 2 뒤라 지금 코드가 이미 지킨다).
- [ ] **Step 3: 위반 확인** — `src/app/retry-policy.ts` 맨 위에 `import { app } from "electron";` 추가 → FAIL에 그 경로가 나오는지 본다. 되돌린다. `import {\n app,\n} from "electron"` 여러 줄 형태로 한 번 더. PR 본문 기록용으로 메시지를 남겨 둔다.
- [ ] **Step 4: codex에 구멍 찾기** — "이 테스트를 통과하면서 electron을 값으로 쓰는 방법"(예: `import("electron")` 동적 import, `export … from "electron"`)을 묻는다. 나온 구멍은 `countCalls`로 막거나 PR 본문 한계로 적는다.
- [ ] **Step 5: 주석 정리** — grep으로 찾은 각 블록에서 규칙 문장("electron을 값으로 import하지 않는다")을 지운다. 이유("그래야 vitest가 부를 수 있다" 등)는 그 파일에 다른 근거가 없을 때만 한 줄로 남긴다. 분류표에서 이 규칙으로 B/B✓ 판정된 행이 모두 처리됐는지 대조한다(desktop1 g2·g4, desktop2 g1~g4).
- [ ] **Step 6: test → PASS, 커밋** — `test(desktop): electron 값 import를 다섯 파일로 묶는다`.

### Task 4: 앱 구조 불변식

**Files:**
- Create: `desktop/tests/structure/app-invariants.test.ts`
- Modify: 대응 주석 — `windows/menu-template.ts:8-10`, `main.ts:231-236`·`680-683`·`868-871`·`1503-1504`, `app/quit-coordinator.ts:72` 부근

**Interfaces:**
- Consumes: Task 1 헬퍼.

- [ ] **Step 1: 테스트 작성** (모두 `stripComments` 뒤의 코드 기준)
  - 모든 src에서 `preload`·`ipcMain`·`ipcRenderer`·`contextBridge` 등장 0.
  - src 전체에서 `webRequest.onBeforeRequest(` 등장 정확히 1.
  - `createFlowLatch(` 호출은 `main.ts`에만, 정확히 1(정의 파일 `app/quit-flow.ts`의 `function createFlowLatch` 선언은 제외).
  - `.quit.allow()` 호출은 `app/quit-coordinator.ts`에만.
  - `new BrowserWindow(`는 `main.ts`·`windows/shell-window.ts`·`windows/migration-window.ts`에만.
  - 유예 초과 질문: `main.ts:868-871` 주석이 가리키는 대화상자 호출을 확인해, 그 호출 식이 src 전체에 한 번만 있다.
- [ ] **Step 2: PASS 확인.**
- [ ] **Step 3: 위반 확인** — 항목마다 한 번씩 어기는 줄을 넣어 FAIL을 보고 되돌린다(예: `windows/status-view.ts`에 `const x = "preload";`는 문자열이라 걸려야 하는지 판단해 기대를 정한다 — 키 이름으로 쓰는 `preload:`만 금지하려면 `preload\s*:`로 좁힌다).
- [ ] **Step 4: codex 구멍 찾기**, Step 5 주석 정리, Step 6 커밋 — `test(desktop): 한 곳에서만 만드는 것들을 구조 테스트로 고정한다`.

### Task 5: import 경계와 시간 주입

**Files:**
- Create: `desktop/tests/structure/boundaries.test.ts`
- Modify: 대응 주석 — `services/supervisor.ts:27-45`, `config/config.ts:192-194`·`237-239`, `app/meeting-detection.ts:5`, 셸 창 옵션 주석(`windows/shell-window.ts`·`asked-window.ts:6`·`pill-window.ts:27`)
- Modify: `desktop/tests/windows/shell-window.test.ts`(옵션 단언을 여기로 옮기지 말고 그대로 둔다 — 새 파일이 넓힌다)

- [ ] **Step 1: 테스트 작성**
  - `services/supervisor.ts`의 import 출처 집합 ⊆ `{"../diagnostics/causes", "../diagnostics/stderr", "./failure", "./model-readiness", "./types"}`. `child_process`·`../process/`·`./postgres/`·`pg`로 시작하는 출처 금지.
  - `sanitizeChildEnv(`·`appOwnedChildEnv(` 호출은 `config/config.ts`에만.
  - `app/meeting-detection.ts`에 `setTimeout`·`setInterval`·`Date.now` 0.
  - `new BrowserWindow({ … })` 옵션 객체마다: `nodeIntegration: true` 없음, `sandbox: false` 없음, `contextIsolation: false` 없음, `preload` 없음.
- [ ] **Step 2: PASS**, **Step 3: 위반 확인**(항목마다), **Step 4: codex 구멍**, **Step 5: 주석 정리**, **Step 6: 커밋** — `test(desktop): import 경계와 시간 주입을 구조 테스트로 고정한다`.

### Task 6: PR 1 마무리

- [ ] **Step 1:** `pnpm --filter damwha-desktop run lint && pnpm --filter damwha-desktop run test` → 0 errors, PASS, 테스트 수 > 0.
- [ ] **Step 2: plan 사본 커밋** — 이 plan 파일(`docs/superpowers/plans/…`)이 이미 브랜치에 있는지 확인.
- [ ] **Step 3: codex 리뷰** — `git diff dev...HEAD -- desktop/src`를 주고 "관찰 가능한 동작이 바뀐 곳"과 "지운 주석 중 D였던 것"을 찾게 한다. 나온 것은 고치거나 PR 본문에 반론을 적는다.
- [ ] **Step 4: 주석 비율 측정**(spec §6 명령)을 PR 본문에 적는다.
- [ ] **Step 5: PR** — 제목 `test(desktop): 주석 규칙을 구조 테스트로 옮긴다 (#187 PR 1/5)`, 본문: 바뀐 것, 위반 확인 기록(Task 3~5), codex 결과, 판정을 바꾼 분류표 행, `Refs #187`, 세션 줄.

---

## PR 2 — 계약 테스트 (PR 1 머지 뒤 `dev`에서 `refactor/issue-187-desktop-contracts`)

### Task 7: 상대 파일 헬퍼

**Files:**
- Create: `desktop/tests/contracts/peer.ts`, Test: `desktop/tests/contracts/peer.test.ts`

**Interfaces:**
- Produces:
  - `readPeer(repoRel: string): string` — 저장소 루트 기준 경로(`"be/worker/damwha_worker/embed_service.py"`). 없으면 throw(경로 포함).
  - `extractOne(text: string, re: RegExp, what: string): string` — 첫 캡처 그룹. 매치 0개나 2개 이상이면 `what`을 담아 throw.

- [ ] **Step 1: 테스트** — `extractOne("A = 1", /A = (\d+)/, "A")` → `"1"`; 매치 없음 → throw 메시지에 `"A"`; `"A = 1\nA = 2"` → throw; `readPeer("no/such")` → throw.
- [ ] **Step 2: FAIL → Step 3: 구현 → Step 4: PASS → Step 5: 커밋** `test(desktop): 계약 테스트용 상대 파일 헬퍼를 둔다`.

### Task 8: worker(Python)와의 계약

**Files:**
- Create: `desktop/tests/contracts/worker.test.ts`
- Modify: `desktop/src/services/model-readiness.ts` — `export const EMBED_WRITER = "embed";`를 여기 둔다
- Modify: `desktop/src/services/supervisor.ts:68`, `desktop/src/windows/status-view.ts:304` — 로컬 `const EMBED_WRITER`를 지우고 import
- Modify: `desktop/src/services/worker.ts:14,16` — `READY`·`RECONNECT_FAILED`를 export
- Modify: 대응 주석(`supervisor.ts:63-67`, `worker.ts:13-15`, `orphans.ts:29`, `model-readiness.ts:5-7,16-18,23-25`, `causes.ts`의 diskFull 머리)

**Interfaces:**
- Produces: `EMBED_WRITER`(services/model-readiness), `READY`·`RECONNECT_FAILED`(services/worker). 둘 다 `g` 플래그가 있으므로 테스트는 `new RegExp(READY.source)`로 쓴다.

- [ ] **Step 1: 테스트**
  - `EMBED_WRITER === extractOne(readPeer("be/worker/damwha_worker/embed_service.py"), /^EMBED_WRITER = "([^"]+)"$/m, "EMBED_WRITER")`.
  - `__main__.py`에서 `log.info("supervisor %s ready (db connected)"` 형식 문자열을 뽑아 `%s`를 `"desktop-x"`로 바꾼 줄이 `READY`에 매치. `reconnect failed — retry in %.0fs`를 `%.0f`→`"3"`으로 바꾼 줄이 `RECONNECT_FAILED`에 매치. 각 형식 문자열은 파일에 최소 1번(ready는 두 곳이라 `extractOne` 대신 "1개 이상"으로 센다).
  - `RUN_ID_FLAG === extractOne(runtime_report.py, /^RUN_ID_PREFIX = "([^"]+)"$/m, …)` (`"--run-id="`).
  - `MODEL_READINESS_KEY === extractOne(db/core.py, /^MODEL_READINESS_KEY = "([^"]+)"$/m, …)`.
  - `STALL_MS > Number(extractOne(config.py, /^HF_STALL_SECONDS = ([\d.]+)$/m, …)) * 1000` (지금 120000 > 90000).
  - diskFull: `models/disk.py`와 `pipeline/model_jobs.py`에서 `디스크 공간이 부족해요`로 시작하는 문구를 각각 뽑아 `CAUSES.diskFull.match`가 매치. `disk.py`의 두 f-string 조각을 이어 `{format_bytes(free)}`→`<F>`, `{format_bytes(needed)}`→`<N>`으로 바꾼 것이 `CAUSES.diskFull.text("<F>", "<N>")`와 같다.
- [ ] **Step 2: FAIL**(export 없음) → **Step 3:** export·import 정리(값 그대로) → **Step 4: PASS**.
- [ ] **Step 5: 위반 확인** — 상대 쪽을 한 글자씩 바꿔(`EMBED_WRITER = "embedx"`, `ready (db  connected)`) FAIL을 보고 되돌린다. 상대 상수 이름을 바꿔(`EMBED_WRITER`→`EMBED_WRITER2`) "못 찾음" FAIL을 본다.
- [ ] **Step 6: 주석 정리, 커밋** — `test(desktop): worker와 맞춰야 하는 리터럴을 계약 테스트로 고정한다`.

### Task 9: be·fe·cli·빌드 설정과의 계약

**Files:**
- Create: `desktop/tests/contracts/peers.test.ts`
- Modify: `desktop/src/diagnostics/stderr.ts:16` — `STARTUP_FAILED` export
- Modify: `desktop/src/process/runtime-paths.ts:59` — `PACKAGED_PYTHON_IN_REPO` export
- Modify: `desktop/src/update/release-check.ts` — 필요하면 `parseReleaseTag`만 쓴다(이미 export)
- Modify: 대응 주석(`config.ts:62-65`, `api-file.ts:7-8`, `stderr.ts:12-15`, `vite-origin.ts`, `detection-host.ts:14`, `release-check.ts:41` 부근, `runtime-paths.ts:58`)

- [ ] **Step 1: 테스트**
  - `APP_WORKER_PREFIX === extractOne(be/src/jobs/worker-identity.ts, /export const APP_WORKER_PREFIX = '([^']+)'/, …)`.
  - `STALL_MS === Number(extractOne(fe/src/features/settings/lib/model-readiness.ts, /export const MODEL_STALL_MS = ([\d_]+);/, …).replace(/_/g, ""))`.
  - api.json: `cli/src/connection.ts`의 `export interface ApiFile { … }` 본문에서 필드 이름 집합을 뽑아 `["port", "app_pid", "instance", "version"]`과 같다. desktop 쪽도 같은 배열을 `services/api-file.ts`의 `ApiFile` 키로 고정한다(`satisfies Record<keyof ApiFile, true>` 같은 타입 단언).
  - fe `fe/src/shared/api/client.ts`의 `디스크 공간이 부족해요 — 남은 용량` 문구가 `CAUSES.diskFull.match`에 매치.
  - `be/src/main.ts`에 `` `${STARTUP_FAILED} `` 접두로 시작하는 템플릿(`startup failed: ${`)이 있다.
  - `fe/vite.config.ts`에서 `server: { port: (\d+), strictPort: true }`를 뽑아 `new URL(VITE_ORIGIN).port`와 같다. `strictPort: true`가 없으면 실패.
  - `FINISH_TIMEOUT_MS >= FLUSH_ACK_TIMEOUT_MS + DRAIN_TIMEOUT_MS + REQUEST_TIMEOUT_MS` — 세 값은 `fe/src/features/meeting/lib/live-recorder.ts`(2_000, 60_000)와 `fe/src/features/meeting/api/live.ts`(10_000)에서 뽑는다(합 72_000 ≤ 75_000).
  - `parseReleaseTag(releaseTagFor("1.2.3"))`가 `{1,2,3}`에 해당하는 값 — `releaseTagFor`는 `../../scripts/lib/release-tag.mjs`에서 import(이미 `tests/scripts/`가 같은 방식을 쓰는지 확인).
  - `desktop/electron-builder.yml`에서 `output: out`과 `mac:` 아래 `target: dir`을 뽑고, `PACKAGED_PYTHON_IN_REPO.slice(0, 3)`이 `["desktop", "out", "mac-arm64"]`.
- [ ] **Step 2: FAIL → Step 3: export 추가 → Step 4: PASS → Step 5: 위반 확인**(상대마다 한 번) **→ Step 6: 주석 정리, 커밋** — `test(desktop): be·fe·cli·빌드 설정과의 계약을 테스트로 고정한다`.

### Task 10: desktop 안의 두 번 적힌 상수

**Files:**
- Modify: `desktop/src/windows/status-window.ts:101`·`asked-window.ts:39` — `ASK_RETRY_LIMIT` 하나를 export하고 다른 쪽이 import
- Modify: `desktop/src/app/readiness-watch.ts:3` — `READINESS_REFRESH_MS`를 `services/supervisor.ts`의 `DEFAULT_READINESS_POLL_MS`(export가 없으면 추가)에서 가져온다
- Modify: `desktop/src/windows/renderer-call.ts:21-24` — `RENDERER_CALL_CAP_MS` export
- Test: `desktop/tests/windows/renderer-call.test.ts`

- [ ] **Step 1:** 기존 테스트로 두 상수의 값(3, 2_000)이 그대로임을 확인하고, 값 동일성은 import로 보장되므로 따로 단언하지 않는다.
- [ ] **Step 2:** 부등식 테스트 — `renderer-call.ts:21-24` 주석이 비교 대상으로 든 상한들(import해서)보다 `RENDERER_CALL_CAP_MS`가 크다. 위반 확인(값을 낮춰 FAIL).
- [ ] **Step 3:** 상수 정리, 대응 주석 정리. `shell-hints.ts:131`의 "90초"는 **건드리지 않는다**(spec §4.7, #189-14).
- [ ] **Step 4: lint·test PASS, 커밋** — `refactor(desktop): 두 번 적힌 상수를 하나로 만든다`.

### Task 11: PR 2 마무리 — Task 6과 같은 절차. 제목 `test(desktop): 런타임을 넘는 계약을 테스트로 옮긴다 (#187 PR 2/5)`.

---

## PR 3 — 단위 테스트·타입·작은 C (PR 2 머지 뒤 `refactor/issue-187-desktop-units`)

### Task 12: `descendantPids`를 순수 함수로 떼어 고정

**Files:**
- Modify: `desktop/src/process/process-tree.ts:44-48`
- Test: `desktop/tests/process/process-tree.test.ts`(없으면 Create)

**Interfaces:**
- Produces: `descendantsIn(psText: string, rootPid: number): Set<number>` — 지금 `descendantPids`가 쓰는 `/bin/ps -axo pid,ppid` 출력(첫 줄은 머리)에서 root의 자손을 모은다. Set의 삽입 순서가 BFS 순서(부모가 자식보다 앞)다. `descendantPids(rootPid)`는 ps를 부르고 이것에 넘긴다 — 반환 타입 그대로.

- [ ] **Step 1: 테스트** — `"  PID  PPID\n    1     0\n   10     1\n   11    10\n   12     1\n"`에서 root 1 → `[...result]`가 `[10, 12, 11]`(BFS); root는 결과에 없음; 머리 줄만 있는 출력 → 빈 Set; 숫자가 아닌 줄은 건너뛴다. (순환 입력은 지금 코드가 root를 넣을 수 있어 단언하지 않는다 — 실제 ps에는 순환이 없다.)
- [ ] **Step 2: FAIL → Step 3: 추출(기존 BFS를 그대로 옮김) → Step 4: PASS**, 기존 소비자 테스트(own-listener·worker-discovery·orphans)도 PASS.
- [ ] **Step 5: 대응 주석(`process-tree.ts:44-45`, `own-listener.ts:14`, `worker-discovery.ts:179`) 정리, 커밋.**

### Task 13: `api-process` 런처 배선

**Files:** Test: `desktop/tests/services/api-process.test.ts`. Modify: 대응 주석 `api-process.ts:77-82,91,141-145,156-162,178-180,225-228`

- [ ] **Step 1: 테스트(모두 변경 없는 코드에서 PASS여야 한다)** — 주입 `forkFn`의 가짜 자식으로:
  1. packaged: `'spawn'` 이벤트 뒤 핸들의 `pid`가 채워진다.
  2. `'error'` 뒤 이어진 `'exit'`가 첫 결과를 덮지 않는다.
  3. 종료 리스너가 던져도 다른 리스너가 불리고 예외가 새지 않는다.
  4. 종료 뒤 등록한 `onExit`가 즉시 불린다.
  5. `kill()`이 던져도 `stop()`이 끝난다.
- [ ] **Step 2:** 실패하는 것이 있으면 결함이다 — 고치지 않고 `it.todo`로 바꾸고 #189에 재현을 더한다.
- [ ] **Step 3: 위반 확인**(항목마다 코드 한 줄을 깨 FAIL), 주석 정리, 커밋.

### Task 14: 경계 테스트 넷

**Files (Test):** `desktop/tests/windows/app-protocol.test.ts`, `tests/windows/detect-view.test.ts`, `tests/app/data-guard.test.ts`, `tests/dev/vite-process.test.ts`(Create)

- [ ] `__api`에 `POST`·`PUT`·`DELETE` → 405, `GET` → 200/503(현재 동작 그대로).
- [ ] `detectRenderCall`(또는 `detect-view.ts:107`이 가리키는 함수)이 렌더러에 넘기는 스크립트에 사용자 값이 `JSON.stringify`로만 들어간다 — `"</script>'\""`를 넣어 결과 스크립트를 `new Function`으로 파싱해도 문법 오류가 없고 값이 그대로 복원된다(알약·언어 브리지의 기존 테스트 모양을 따른다).
- [ ] data guard: 사본 manifest의 버전과 사본의 실제 `PG_VERSION`이 다를 때 `PG_VERSION`을 따른다.
- [ ] `vite-process.ts`: 주석에 적힌 계약(시작·정지·재기동)을 공개 함수 단위로 2~3개.
- [ ] 각각 위반 확인, 주석 정리, 커밋 한 번.

### Task 15: 타입으로 옮기기

**Files:** `desktop/src/services/worker-shutdown.ts:49-50`(`StopWorkerOptions.log` 필수, `console.error` 기본값 삭제), `desktop/tests/app/quit-flow.test.ts`(`expectTypeOf<keyof CloseFlowDeps>().toEqualTypeOf<…현재 키 유니온…>()`), `desktop/src/services/types.ts:96-140`

- [ ] `log` 필수화 → lint가 모든 호출부(테스트 포함)를 잡는다. 테스트 호출부는 가짜 `log`를 넘긴다. 프로덕션 호출부는 이미 넘긴다(`main.ts`) — 동작 동일.
- [ ] `CloseFlowDeps` 키 고정 단언. 위반 확인: 키 하나를 추가하면 lint FAIL.
- [ ] `StopOutcome`·`LaunchResult` 판별 유니온: 호출부를 세어 10곳 이하·동작 무변이면 이 Task에서, 아니면 Task 17의 이슈로 뗀다(spec §8).
- [ ] 대응 주석 정리, 커밋.

### Task 16: 작은 C 셋 (spec §4.3, §4.5)

각 항목: 동일성 테스트를 **먼저** 쓰고 변경 전 코드에서 PASS → 수정 → PASS → 정당화 주석 삭제 → 커밋.
- [ ] `windows/migration-window.ts:82` — 테스트: abort 시 `setMigrating(false)`가 동기로 정확히 한 번 불린다. 수정: `inHiddenWindow`가 abort와 경주해 언제나 끝난다. abort 리스너 제거.
- [ ] `process/readiness.ts:46` — 테스트: 기존 `readiness.test.ts`의 가짜 시계 테스트가 그대로 PASS. 수정: `WaitOptions`에 `timer?: (ms: number) => Promise<void>`(probe 상한용)를 더하고 기본값은 지금의 `setTimeout`+`unref`.
- [ ] `services/supervisor.ts:125` — 테스트: `services/specs.ts`가 만드는 모든 모드의 spec 조립에서 선언된 의존이 모두 존재한다. 이 테스트가 통과할 때만 수정: 존재하지 않는 의존을 만나면 throw. 통과하지 않으면 수정하지 않고 Task 17 이슈로.

### Task 17: C 이슈와 주석 교체

- [ ] 이슈 하나 생성 — 제목 `refactor(desktop): 주석 정리(#187)에서 분리한 근본 수정 후보`. 본문: spec §4.3 표의 "이슈" 행 9개(+Task 15·16에서 뗀 것) 체크리스트, "죽은 코드" 절(spec §4.7의 다섯), `permissions.ts`의 `mediaTypes` 좁히기. `bug` 아닌 `enhancement` 라벨.
- [ ] 각 이슈 행의 정당화 주석을 `#<번호>` 한 줄로 바꾼다(우회 코드는 그대로).
- [ ] 커밋 `docs(desktop): 근본 수정 후보 주석을 이슈 번호로 바꾼다`.

### Task 18: PR 3 마무리 — Task 6과 같은 절차. 제목 `test(desktop): 테스트 없던 동작과 작은 우회를 정리한다 (#187 PR 3/5)`.

---

## PR 4·5 — 정리 (주석만)

### Task 19: PR 4 — `services`·`services/postgres`·`config`·`process` (`refactor/issue-187-desktop-cleanup-1`)

입력: 분류표 `desktop1/g1~g4.md`, `desktop1/codex*.md`. PR 1~3이 이미 처리한 행은 건너뛴다.

- [ ] **커밋 1 `A 삭제`** — 분류표 A 행. 죽은 지시문 포함.
- [ ] **커밋 2 `B✓ 규칙 문장 삭제`** — 블록마다 규칙 문장만 지우고 "왜"는 남긴다. 지우기 전에 근거 테스트가 지금도 있는지(이름으로) 확인.
- [ ] **B✓ 변이 표본(spec §4.6)** — 지운 블록 중 파일마다 ≥1, 합계 ≥20개. 코드를 어겨 지목 테스트가 FAIL하는지 본다. FAIL하지 않은 블록은 되돌려 남기고 B로 표시(결과 보고서 "남은 B"). 표본 목록·결과를 PR 본문 표로.
- [ ] **커밋 3 `낡은 D 수정`** — 분류표의 D⚠ 전부 + `grep -rn "main.ts의\|main.ts에서\|main.ts가" desktop/src/{services,config,process}`로 #177 뒤 위치가 낡은 것. 줄 번호 참조는 함수·상수 이름으로. 떠 있는 JSDoc(`worker-shutdown.ts:92-121`, `config.ts:44-60`·`237-256`)을 제 선언 위로. 주석이 맞고 코드가 틀린 곳은 건드리지 않고 #189 확인.
- [ ] 새로 찾은 B는 spec §4.4 대로(테스트만 추가 가능하면 별도 커밋).
- [ ] lint·test PASS. codex 리뷰: `git diff dev...HEAD`를 주고 "지운·바꾼 주석 중 사고 이력·외부 제약·실측 근거(D)였던 것"과 "주석 외 변경"을 찾게 한다.
- [ ] 비율 측정, PR(`chore(desktop): services·config·process 주석을 정리한다 (#187 PR 4/5)`).

### Task 20: PR 5 — `app`·`windows`·`diagnostics`·`update`·`dev`·`i18n`·`main.ts` (`refactor/issue-187-desktop-cleanup-2`)

Task 19와 같은 절차. 입력: `desktop2/g1~g5.md`, `desktop2/codex2-*.md`. 추가 항목:
- [ ] `status-window.ts:209-210`은 "마지막 방어선"으로 다시 적는다(spec §4.3 "D로").
- [ ] `permissions.ts:4`를 실제 동작(`media` 전체를 자기 origin에)대로 고친다.
- [ ] 죽은 코드(`restartRefused` 등)를 설명하는 주석은 사실대로 고치거나 지운다(코드는 그대로).
- [ ] 떠 있는 JSDoc `main.ts:1393-1406`을 `reloadConfig` 위로.
- [ ] PR 제목 `chore(desktop): app·windows·main 주석을 정리한다 (#187 PR 5/5)`.

### Task 21: 결과 보고서

- [ ] PR 5 브랜치에서 루트 `pnpm build && pnpm test && pnpm lint`, `pnpm worker:test` → 모두 PASS(출력 요약을 보고서에).
- [ ] `docs/superpowers/reports/<날짜>-issue-187-desktop-comment-cleanup-results.md` — spec·plan 링크, PR 다섯 번호, 적용 전(29%, 4,810/16,557)·후 비율, 분류별 처리 수(A 삭제, B→검사, B→D 재분류, B✓ 삭제·되돌림, C 수정·이슈, D⚠ 수정), 남은 B, spec §7 완료 조건별 판정. PR 5에 함께 커밋.
- [ ] #187에 코멘트로 요약과 보고서 링크.
