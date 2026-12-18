# #187 소형 패키지(cli·share·packages·site) 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cli/`·`share/`·`packages/{contracts,share-format,share-view}/`·`site/` 주석을 분류에 따라 처리한다.
- 규칙(B)은 패키지 테스트와 상대 패키지의 기존 테스트로 옮기거나 import로 옮긴다.
- 작은 우회(C) 중 동작이 같은 것만 고치고, 나머지는 #247을 가리키게 한다. 결함 자리는 #245·#246을 단다.
- 코드 반복(A)과 이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:**
- 패키지를 넘는 대조는 상대 쪽 기존 테스트에 붙인다: be `test/structure.spec.ts`, desktop `tests/contracts/peers.test.ts`, worker `tests/test_structure.py`, site `scripts/sync-from-fe.test.mjs`. 새 대조 파일은 만들지 않는다. 패키지 안 동작 테스트는 새 파일을 허용한다(`cli/test/mcp-stdio.test.ts`, `packages/contracts/test/no-deps.test.cjs`, `site/scripts/og-titles.test.mjs`). fe 동의 문구 테스트는 fe 안 규칙(fe 사전 ↔ contracts 상수 import)이라 기존 `fe/src/features/share/api/share.test.tsx` 옆 새 파일로 둔다.
- PR 둘을 순서대로 머지한다: 검사와 동작 같은 코드 이전 → 주석 정리.

**Tech Stack:** Node 22, TypeScript, vitest(cli·share·share-view·site), `node --test`(contracts·share-format, `*.test.cjs`·`*.test.mjs`), MCP TypeScript SDK, Astro 7, esbuild, jest(be, Testcontainers Postgres), pytest(worker).

**Spec:** `docs/superpowers/specs/2026-12-18-issue-187-small-comment-cleanup-design.md`
- plan 리뷰: codex 3회(15건·12건·9건, 전부 반영). 2차에서 나온 `server.ts:19` 결함은 #245에 더했다.
- 분류표는 `docs/superpowers/reports/2026-12-18-issue-187-small-audit/`의 `s1.md`~`s3.md`와 `codex-small.md`의 합집합이다.

## Global Constraints

- PR 1이 바꾸는 제품 코드는 둘뿐이다: `packages/share-format/src/constants.ts`의 `SHARE_ID_RE` 생성, be `notes.service.ts`의 `MAX_LENGTH` import. 둘 다 값이 같아 동작이 같다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓴다(spec §4.3). **`shareIdDays`는 바꾸지 않는다.**
- PR 2는 주석만 바꾼다. 예외는 테스트만 담은 별도 커밋이다(spec §4.4). `share/.env.example:2`는 측정 밖이지만 고친다.
- 결함 자리(#245·#246)는 주석을 코드 쪽에 맞추지 않는다. "그래야 하지만 지금은 아니다(이슈 245)"로 고친다. 분류표가 B✓로 적었어도 B✓ 삭제보다 결함 주석이 앞선다(spec §2): `cli/src/api-types.ts` `text`, `cli/src/messages.ts:5`, `cli/src/mcp/untrusted.ts:37-39`, `cli/src/mcp/server.ts:16-17`(url 외 키, #245 코멘트), `share/src/limits.ts:25-27`·`:62-66`(클라이언트별 일일 쿼터도 같은 날짜 리셋), `share/src/app.ts:138-140`.
- #247 자리도 PR 1에서 블록째 지우지 않는다. 검사가 대신하는 **규칙 문장만** 지우고 호환·구조 이유는 PR 2가 이슈 번호를 달도록 남긴다: `cli/src/commands/meetings.ts:5`, `cli/src/mcp/tools.ts:233`, `share/src/app.ts:50-53,75`, `packages/share-view/src/styles.css:1-7`. `pr1-map.md`에 겹치는 문장을 표시한 뒤 지운다.
- 검사를 더할 때마다 일부러 위반을 넣어 실패를 본 뒤 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다(spec §4.2). 되돌리기는 `$SP/fe187/mutate.py`(파일 하나를 바꿔 명령을 돌리고 원문을 다시 쓴다)를 쓴다. 없으면 python으로 원문을 저장했다가 다시 쓴다. `git checkout`·`git stash`는 쓰지 않는다.
- **위반 표**: 검사(테스트 이름)마다 `대상 파일 / 바꾼 내용 / 실패한 단언`을 `pr1-violations.md`에 한 줄씩 남긴다. 아래 각 Task의 위반 목록은 최소이고, 독립 단언이 더 있으면 그것도 위반을 넣는다.
- 대조는 지금 두 값이 같을 때만 만든다. 다르면 D 또는 이슈로 적고 동작을 바꾸지 않는다. 대조는 상대 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다.
- 동작 결함을 찾으면 고치지 않는다. 호출처와 원 설계를 확인한 뒤 이슈로 올린다. 죽은 코드는 지우지 않는다.
- 주석의 이슈 번호는 `이슈 NNN`으로 쓴다.
- 명령(spec §6):
  - 패키지: `pnpm cli lint`·`build`·`test`(**build 먼저** — stdio 테스트가 `cli/dist/damwha.cjs`를 띄운다. 변이를 넣거나 되돌릴 때마다 다시 build), `pnpm --filter damwha-share run typecheck`, `pnpm share:test`, `pnpm --filter @damwha/contracts test`, `pnpm --filter @damwha/share-format test`, `pnpm --filter @damwha/share-view run typecheck`·`test`, `pnpm --filter damwha-site test`·`check`.
  - 상대: `pnpm --filter damwha-be exec jest test/structure.spec.ts test/cli-upload-contract.spec.ts`(메모·share-format을 바꾸면 `test/notes.e2e-spec.ts test/share-client.spec.ts test/shares.e2e-spec.ts test/shares-lifecycle.e2e-spec.ts` 추가), `pnpm --filter damwha-desktop exec vitest run tests/contracts/peers.test.ts tests/i18n/locale.test.ts`, `uv run --directory be/worker pytest tests/test_structure.py tests/test_model_specs.py`, `pnpm --filter damwha-fe exec vitest run src/features/share`.
  - `pnpm desktop exec`·`pnpm be exec`는 쓰지 않는다. 새로 더한 테스트 이름이 러너 출력에 나오는지 본다: vitest `--reporter=verbose`, jest `--verbose`, pytest `-v`, `node --test`는 기본 출력. share는 스크립트가 vitest를 두 번 부르므로 `pnpm --filter damwha-share exec vitest run test/app.test.ts --reporter=verbose`를 따로 돌린다. 이름을 위반 표 옆에 적는다. contracts·share-format 새 테스트는 `test/*.test.cjs`로 이름 짓는다.
  - contracts·share-format을 바꾸면, 그리고 변이를 되돌린 뒤에도, 그 패키지를 다시 빌드하고 나서 상대 테스트를 돌린다.
- 커밋 메시지는 한국어로 쓰고 끝에 `Refs #187`과 세션 줄을 단다. PR base는 `dev`, 본문은 `Refs #187`(Closes 금지). 머지는 사용자 지시로만 한다.
- 분류표 줄 번호는 `4de64b7e` 기준이다. 내용으로 찾는다.

## Review Focus

1. **MCP stdout 오염.**
   - 문제: 진단 한 줄이 stdout으로 나가면 MCP 클라이언트가 프레임을 파싱하지 못해 연결이 끊긴다. 기존 MCP 테스트는 메모리 transport라 못 잡는다.
   - 대응: Task 4 Step 1이 빌드한 CLI를 띄워 stdout 모든 줄을 JSON-RPC로 파싱한다.
2. **스트림 본문을 끝까지 버퍼링.**
   - 문제: 상한을 넘는 본문을 다 읽은 뒤 413을 내도 기존 테스트는 통과한다. 메모리가 상한 너머까지 찬다.
   - 대응: Task 5 Step 2가 청크 소비 수와 취소를 단언한다.
3. **동의 문구만 바꾸고 버전을 그대로 둠.**
   - 문제: 이미 동의한 사용자에게 바뀐 안내가 다시 뜨지 않는다.
   - 대응: Task 3 Step 3의 버전별 해시 표.
4. **site·share-view 색이 리터럴로 바뀜.**
   - 문제: `var()`만 훑는 검사는 리터럴 색으로 바뀐 선언을 보지 못한다. 다크에서 뷰어 색이 fe와 갈린다.
   - 대응: Task 3 Step 1·2가 선언 집합 전체와 두 테마를 본다.
5. **결함 주석을 B✓로 지움.**
   - 문제: `plainForPrompt`·일일 상한·롤백 주석이 지워지면 #245·#246의 근거가 코드에서 사라진다.
   - 대응: Task 7의 결함 자리 목록과 codex 프롬프트("지운 주석 중 D였던 것, 결함 자리").

---

## PR 1 — 검사와 코드 이전 (브랜치 `refactor/issue-187-small-tests`)

### Task 1: 기록 커밋과 B 행 재확인

- [ ] `$SP/small/`을 작업 디렉터리로 쓴다. 대응표 `pr1-map.md`, 위반 기록 `pr1-violations.md`를 여기 둔다.
- [ ] `dev`에서 분기한다. `docs/issue-187-small-audit`의 커밋을 순서대로 cherry-pick한다: `2f1085c5`(분류표) `ce6fa025`(spec) `cf610344`(plan) `6fa9c1bf`(plan 1차 반영)과 그 뒤 plan 반영 커밋 전부(`git log --oneline 4de64b7e..origin/docs/issue-187-small-audit`로 확인).
- [ ] B 14행 + 부가 B 후보(spec §5 PR 1 "배정만 하는 것" 포함)를 `pr1-map.md` 표로 뽑는다. 열: 출처(`s*.md:줄`), 위치, 규칙, 처리(검사·이전·D·이슈), 근거.
- [ ] 행마다 상대 테스트를 grep해 이미 지켜지는 것을 B✓로 다시 적는다.
- [ ] `sttBackendFor`(`packages/contracts/src/index.ts:83-85`, gpu→mlx 그 밖 faster) ↔ worker `models/registry.py:24-29`(stt `gpu`면 `MlxWhisper`, 아니면 `FasterWhisper`): 같다. Task 2 대상으로 적는다.

### Task 2: 패키지를 넘는 대조와 이전

**Files:** Modify `packages/share-format/src/constants.ts`, `packages/share-format/test/format.test.cjs`, `be/src/notes/notes.service.ts`, `be/test/structure.spec.ts`, `desktop/tests/contracts/peers.test.ts`, `be/worker/tests/test_structure.py`

- [ ] **Step 1 (share-format, 테스트 먼저):** `format.test.cjs`가 `SHARE_DURATION_DAYS`를 `@damwha/contracts`에서 직접 require한다. 목록을 돌며 `newShareId(d)`가 `SHARE_ID_RE`를 통과하고 `SHARE_ID_RE.exec(id)?.[1] === String(d)`(캡처 그룹)이고 `shareIdDays`가 `d`를 돌려주는 케이스, 목록 밖 접두(`2-…`, `0-…`)가 정규식을 통과하지 않는 케이스를 더한다. 기존 하드코딩 `[1, 7, 30]`은 목록으로 바꾼다. 변경 전 코드에서 PASS.
- [ ] **Step 2:** `SHARE_ID_RE`를 `new RegExp(\`^(${SHARE_DURATION_DAYS.join('|')})-[A-Za-z0-9_-]{22}$\`)`로 만든다(캡처 그룹 유지). `shareIdDays`는 그대로. `pnpm --filter @damwha/share-format test` PASS, `pnpm share:test` PASS.
- [ ] **Step 3 (메모 상한):** `be/test/structure.spec.ts`에 `020_meeting_note.sql`의 `char_length(body_md) BETWEEN 1 AND N`의 N == `SHARE_LIMITS.noteChars` 케이스. 그다음 `notes.service.ts`의 `const MAX_LENGTH = 100000`을 `SHARE_LIMITS.noteChars` import로 바꾼다(세는 방식 `.length`는 그대로). `notes.e2e-spec.ts` 경계 테스트 PASS. 대조는 `extractSqlNoteMax(sql: string): number` 같은 순수 함수로 뽑아, 위반은 바뀐 SQL 문자열을 그 함수에 직접 넘겨 본다(마이그레이션 파일은 고치지 않는다).
- [ ] **Step 4 (desktop):** `peers.test.ts`에 cli `messages.ts`의 언어 파일 이름 리터럴 == desktop `UI_LANGUAGE_FILE`(`"ui-language.json"`). 기존 `readPeer`·`extractOne`을 쓴다.
- [ ] **Step 5 (worker):** `test_structure.py`에 contracts `sttBackendFor`의 `'gpu' ? 'mlx' : 'faster'`를 정규식으로 뽑는다. worker는 `registry.py`를 `ast`로 읽어 **`build_models`와 `build_live_models` 각각**에서 `if m.devices.stt == "gpu"` 분기의 참 쪽이 `MlxWhisper`, 거짓 쪽이 `FasterWhisper`인지 본다(파일 전체 정규식은 조건이 두 번 나와 `extract_one`이 실패한다). 위반은 두 함수 각각 따로.
- [ ] **Step 6:** 케이스마다 위반(share-format 목록에 `14` 추가 뒤 정규식만 옛 값으로 되돌림, 마이그레이션 상수를 바꾼 사본, cli 파일 이름 오타, contracts `'gpu'`→`'cpu'`, 정규식을 비캡처 `(?:…)`로)을 넣어 FAIL을 보고 되돌린다. share-format 위반은 contracts 목록만 바꿔 빌드한 뒤 `pnpm --filter @damwha/share-format test`를 따로 돌려 **share-format 쪽 단언**의 실패를 기록한다(contracts 자체 테스트 `share.test.cjs:11-14`도 실패하지만 그건 증거가 아니다). contracts·share-format은 되돌린 뒤 다시 빌드.
- [ ] **Step 7:** 커밋 넷: `refactor(share-format): 공유 id 정규식을 기간 목록에서 만든다`, `refactor(be): 메모 상한을 share-format에서 가져오고 DB 상한과 대조한다`, `test(desktop): cli 언어 파일 이름을 대조한다`, `test(worker): contracts STT 백엔드 규칙을 대조한다`.

### Task 3: CSS·문구·의존성 규칙

**Files:** Modify `packages/share-view/src/share-document.test.tsx`(새 파일 없이 여기에), `site/scripts/sync-from-fe.test.mjs`, Create `site/scripts/og-titles.test.mjs`, Create `packages/contracts/test/no-deps.test.cjs`, Create `fe/src/features/share/consent-version.test.ts`

- [ ] **Step 1 (share-view 색):** `packages/share-view/src/styles.css`와 `fe/src/index.css`를 읽는다. `--sv-*` 여덟 역할 각각에 대응하는 fe 의미 토큰 표(역할 → 토큰 이름)를 테스트에 둔다. fe 쪽 값은 `var(--x)` 별칭을 재귀로 풀어 라이트(`:root`)·다크(`.dark`가 덮은 원시 척도 + 물려받은 별칭)로 각각 구한다. 포커스 링은 합성값 전체를 비교한다. 빠진 역할·중복 선언은 실패. 소비 쪽도 본다: 팔레트 정의 블록 밖의 색 선언(`color`·`background`·`border-color`·`outline` 등)은 `var(--sv-*)`만 쓴다(의도된 예외는 테스트에 이름으로). 위반: `.sv-link`의 `color`를 리터럴 색으로. 지금 값이 다르면 그 역할은 대조하지 않고 `pr1-map.md`에 이슈 후보로.
- [ ] **Step 2 (site `@theme`):** `sync-from-fe.test.mjs`에 `site/src/styles/site.css`의 `@theme inline` 선언 집합 전체를 기대값으로 둔다. 모든 값이 `var(--x)` 하나이고, `--x`가 sync한 fe `:root`에 정확히 하나 있다. 같은 파일에 `sync-from-fe.mjs`의 추출이 실제 `fe/src/index.css`의 **`:root`와 `.dark` 두 블록 전체**를 뽑는지 케이스: 테스트 안의 독립 파서(중괄호 깊이를 세는 방식)로 두 원본 블록의 `이름→값` 맵을 만들고 추출 결과와 같아야 한다. 중복 이름은 실패. 독립 파서는 CSS 주석을 건너뛰고 블록 끝까지 중괄호 균형을 검증한다. 위반은 양쪽을 함께 바꾸지 않게 한다: (1) **추출 결과**에서 `.dark` 마지막 선언을 지운다(`sync-from-fe.mjs`의 반환값을 테스트 안에서 바꾸거나 추출 함수에 한 줄 변이), (2) fe `.dark` 40번째 선언 뒤 CSS 주석 안에 `}`를 넣는다(추출 정규식은 거기서 끊기고 독립 파서는 주석을 건너뛴다).
- [ ] **Step 3 (동의 버전):** `consent-version.test.ts`에 `const CONSENT_HASHES: Record<number, string> = { 1: '<sha256>' }`. 해시 입력은 `JSON.stringify([[locale, key, value], …])` — ko·en `share` 사전 `dialog` 객체의 `notice`·`consent`·`transcriptWarning`·`transcriptAck`를 locale·key 순으로 정렬한 튜플 목록. 테스트: `CONSENT_HASHES[SHARE_CONSENT_VERSION]`이 있고 현재 해시와 같다. 이름: `"동의 문구를 바꾸면 SHARE_CONSENT_VERSION을 올리고 표에 행을 더한다(표는 행을 더하기만 한다)"`. 옛 행을 고치지 않는 것은 테스트로 강제하지 못한다(같은 커밋에서 문구와 해시를 함께 바꾸면 통과). 이것은 리뷰 규칙으로 남기고 테스트 파일 머리 주석(D)과 PR 본문에 적는다. 버전 올림 절차에는 버전 1을 박아 둔 곳도 함께 고친다고 적는다: contracts `share.test.cjs:21-23`, be `test/shares.e2e-spec.ts:20`·`test/shares-lifecycle.e2e-spec.ts:18`, fe `features/share/api/share.test.tsx:43`(옛 버전 거절 케이스는 그대로 둔다). 테스트 이름에 "표는 행을 더하기만 한다"도 넣는다(spec §5).
- [ ] **Step 4 (contracts 의존성 없음):** `no-deps.test.cjs`: `package.json`의 `dependencies`·`peerDependencies`·`optionalDependencies`가 없거나 비었다. `src/**/*.ts`를 패키지 devDependency `typescript`로 파싱해 import 선언, `export … from`, `import()` 식, `typeof import()`(`ts.isImportTypeNode`), `import x = require()`, `require()` 호출이 하나도 없다. 진입점은 패키지 자기 참조로 연다: `require('@damwha/contracts')`와 `await import('@damwha/contracts')`가 대표 export(`SHARE_DURATION_DAYS`·`pickUiLanguage`)를 내놓는다. 로드만으로는 ESM 조건이 CJS 빌드를 가리켜도 통과하므로(CJS 빌드도 import된다), `require.resolve('@damwha/contracts')`가 `dist/cjs/`로, ESM 문맥의 `import.meta.resolve('@damwha/contracts')`가 `dist/esm/`으로 풀리는지 단언한다(`.test.cjs`에서는 `.mjs` 도우미를 `import()`한다). 위반: `exports.import`를 CJS 경로로, `exports.require`를 ESM 경로로 각각. `require('../dist/cjs')`와 `import('../dist/esm/index.js')`가 둘 다 열린다.
- [ ] **Step 5 (OG 제목):** `og-titles.test.mjs`: `make-og.mjs`의 `TITLES`(정규식으로 뽑는다) == site i18n `en`·`ko`의 `hero.title`. `site/vitest.config.ts`의 include에 맞는 이름인지 확인한다.
- [ ] **Step 6:** 위반(share-view 다크 값 하나, site 선언 하나를 `#fff`로, 동의 문구 한 글자, contracts에 `import 'node:fs'`·`export * from 'node:fs'`·`void import('node:fs')`·`type X = typeof import('./index')` 각각, `optionalDependencies` 추가 — `export *`·`import()` 변이는 빌드가 TS2307로 먼저 실패하고 `import 'node:fs'`·`typeof import()`는 빌드가 통과한다. 어느 쪽이든 깨끗한 빌드를 한 번 해 둔 뒤 `packages/contracts`에서 `node --test test/no-deps.test.cjs`만 돌려 **네 변이 모두** AST 단언의 실패를 기록하고, 되돌린 뒤 패키지 테스트 전체 — `TITLES` 한 글자)으로 FAIL을 보고 되돌린다.
- [ ] **Step 7:** 패키지별 커밋 다섯(`test(share-view): …`, `test(site): …` 둘, `test(fe): 공유 동의 문구와 버전을 함께 고정한다`, `test(contracts): …`).

### Task 4: cli 동작 테스트

**Files:** Modify `cli/test/mcp-complete-lens.test.ts`, `cli/test/commands.test.ts`, `cli/test/mcp-tools.test.ts`, Create `cli/test/mcp-stdio.test.ts`

- [ ] **Step 1 (stdout = 프레임):** `mcp-stdio.test.ts`가 번들 경로를 `fileURLToPath(new URL('../dist/damwha.cjs', import.meta.url))`로 풀고 `spawn(process.execPath, [bundle, 'mcp'])`로 띄운다. 앱 없이도 서버는 뜬다(`run.ts:168`). `HOME`은 임시 디렉터리. 번들이 없으면 `beforeAll`에서 "먼저 `pnpm cli build`" 메시지로 실패한다(CI는 `pnpm build` 뒤 test, `.github/workflows/ci.yml:32-35`).
  - 순서: initialize(id 1, capabilities `{ elicitation: { form: {} } }`)를 보내고 **id 1의 성공 응답**을 기다린다 → `notifications/initialized` → `tools/list`(id 2)를 보내고 **id 2의 성공 응답에 `complete_lens`가 있음**을 기다린다(`tools/list_changed` 알림이 사이에 와도 된다) → stdin을 닫고 종료 코드 0.
  - stdout의 모든 줄이 SDK `JSONRPCMessageSchema`(`@modelcontextprotocol/sdk/types.js`)로 파싱된다. stderr는 자유(진단 `damwha-mcp: elicitation supported…`는 stderr다, `server.ts:23`).
  - 10초 제한, `afterEach`에서 자식 프로세스를 죽인다.
  - 보조 구조 검사는 TypeScript AST로 한다: `cli/src/**`(`main.ts` 제외)에서 `console`의 접근은 허용 목록(`error`·`warn`)의 이름 접근만 된다. 다른 메서드, 계산된 속성(`console[x]`), `console` 자체를 값으로 쓰기(별칭)는 실패. `process.stdout`도 없다. `io.stdout`은 MCP가 닿는 파일(`mcp/**`, `client.ts`, `connection.ts`, `run.ts`의 `mcp` 액션 `:164-175`)에서만 금지한다(일반 명령은 정당하게 쓴다). `console.error`·`console.warn`은 허용한다. 위반에 `client.ts` `request()` 안 `console.log`·`console.group`, `const c = console; c.log(...)`를 더한다. stdio 테스트는 가능하면 도구 하나(`list_meetings`, 앱 없음 → 오류 결과)도 호출해 그 응답까지 프레임인지 본다.
- [ ] **Step 2 (URL 전용 클라이언트):** `mcp-complete-lens.test.ts`의 픽스처가 클라이언트 capabilities를 응답 핸들러와 따로 받게 한다(지금은 없음 또는 `{}`만 고른다, `:32-53`. SDK는 `{}`를 `{ form: {} }`로 본다). `{ elicitation: { url: {} } }`로 initialize를 마친 뒤 `tools/list`에 읽기 도구는 있고 `complete_lens`는 없다. 양성 대조로 `{ elicitation: { form: {} } }`는 `complete_lens`가 있다. 위반은 `server.ts:19`의 url 조건만 지운다. `{ url: {}, extra: {} }`는 지금 `complete_lens`가 열린다(#245 코멘트의 결함). 이 테스트에 넣지 않고 주석도 그 한정을 남긴다(PR 1에서 등록 조건을 바꾸지 않는다).
- [ ] **Step 3 (기본 limit, 실제 URL):** fetch를 가로채(`client.test.ts:18-26` 방식) 무인자 `meetings` 명령의 요청 URL에 `limit=100`, 무인자 `list_meetings` 도구의 요청 URL에 `limit=50`.
- [ ] **Step 4 (모델 조회 실패):** `commands.test.ts`에 `listModels`가 reject → `listModels` 호출 1회, 업로드 요청 1회, stderr에 준비 경고 없음, exit 0.
- [ ] **Step 5:** 위반(MCP 경로에 `process.stdout.write('x\n')` — 넣은 뒤 다시 build, `server.ts:19`의 url 조건 제거, `client.listMeetings`가 query를 버림, 업로드 전 `listModels` 예외를 다시 던짐)으로 FAIL을 보고 되돌린다.
- [ ] **Step 6:** 커밋: `test(cli): MCP stdout 프레임·기본 limit·모델 조회 실패를 테스트로 고정한다`.

### Task 5: share 동작 테스트

**Files:** Modify `share/test/app.test.ts`

- [ ] **Step 1 (동시 생성):** `holdPut()`을 파일 범위로 옮기고(지금은 삭제 묶음 안, `app.test.ts:145,165-177`) **첫 `store.put`만** 붙잡게 바꾼다(둘째부터는 바로 통과). 첫 POST(본문 A)의 쓰기가 붙잡힌 동안 같은 id·토큰의 둘째 POST(본문 B)가 `409`, `code: 'CREATE_IN_PROGRESS'` → 풀면 첫 응답 201 → 같은 id·토큰으로 본문 B 재전송은 200이고 저장된 바이트는 A다. 게이트는 `finally`에서 풀고 남은 요청을 모두 await한다(위반 때 교착 대신 단언 실패가 나게). 둘째 케이스: 첫 POST의 **본문 읽기 중**(`put` 전, 본문 스트림의 `pull`을 붙잡는다)에 같은 id POST가 이미 `409 CREATE_IN_PROGRESS`다 — 등록이 원자적이라는 주석(`app.ts:75`)의 근거. 위반: `creating.set`을 `store.put` 직전으로 옮긴다. 셋째 케이스(원자성): 두 요청의 `store.head`를 모두 붙잡았다가 한꺼번에 풀면 하나만 201, 다른 하나는 `409 CREATE_IN_PROGRESS`, `store.put`은 한 번. 위반: `creating.has`와 `creating.set` 사이에 `await Promise.resolve()`.
- [ ] **Step 2 (스트림 상한):** 이 테스트만의 요청을 만든다: `new Request(url, { method: 'POST', headers, body: stream, duplex: 'half' } as RequestInit)`, 본문은 **요청마다 새, 유한한** `new ReadableStream({ pull, cancel }, { highWaterMark: 0 })`이다(Node 22는 스트림 본문에 `duplex`가 필요하고, 기본 큐 전략은 미리 당긴다). 청크는 `max − 1`, `1`, `1`, 표지 청크 하나 순으로 내고 그다음 pull에서 닫는다. 정확히 세 번 당기고(넷째 표지 청크는 당기지 않는다), `cancel`이 불렸다, 413, 저장 디렉터리가 비었다. `Content-Length`를 작게 속인 경우도 같다. 상한과 정확히 같은 크기는 따로 201.
- [ ] **Step 3:** 위반(`app.ts:77` `creating.set` 제거, `readLimited`가 끝까지 읽은 뒤 크기 비교)으로 FAIL을 보고 되돌린다. 위반에서 타임아웃이 아니라 단언 실패가 나는지 본다.
- [ ] **Step 4:** 커밋: `test(share): 같은 id 동시 생성과 스트림 본문 상한을 테스트로 고정한다`.

### Task 6: 검사가 대신하는 주석과 PR 1

- [ ] `.astro` 문구 리터럴 가드: `site/src/**/*.astro`를 재귀로 훑어 태그 사이 텍스트와 사용자에게 보이는 속성(`aria-label`·`alt`·`title`·`placeholder`)의 리터럴 단어, `{'…'}` 식 리터럴을 찾는다. 프론트매터 값이 렌더되는 경로(`CliDocs.astro:9-20`의 `manual` 배열처럼 사전 값을 담는 배열·객체의 문자열 리터럴), 조건식·템플릿 리터럴도 본다. 위반: 태그 텍스트 하나, `aria-label` 하나, `manual` 배열의 `c.install.linkLabel`을 리터럴로. 오탐(브랜드명·코드 예시)이 허용 목록 몇 개로 끝나지 않으면 D로 재분류하고 대응표에 적는다.
- [ ] Task 2~5와 가드가 대신하는 주석 **문장**만 지운다. 결함 자리 블록은 건드리지 않는다. 커밋: `docs: 검사로 옮긴 소형 패키지 규칙 주석을 지운다`.
- [ ] `pr1-map.md`를 마무리한다(빌드 산출물 `/.pnpm/`·데모 투어 키는 B✓, `api-types.ts` 대조는 #247).
- [ ] Global Constraints의 패키지·상대 명령 전부, `pnpm fe test`. 새 테스트 이름이 출력에 있는지 본다.
- [ ] codex 리뷰("동작이 바뀌었는가 / 검사에 구멍이 있는가 / 통과하면서 규칙을 어기는 코드")를 받고, 반영 뒤 전체 diff로 2차.
- [ ] PR 생성. 본문: 위반 확인 표, 대응표, `Refs #187`. CI 네 잡 초록을 `gstack-pr-wait`로 기다린다.

---

## PR 2 — 정리 (브랜치 `refactor/issue-187-small-cleanup`, PR 1 머지 후)

### Task 7: 주석 정리

- [ ] 시작 전 #247에 `cli/build.mjs:20-23` 항목을 코멘트로 더한다(spec §4.3).
- [ ] 범위: 네 패키지 전부와 `share/.env.example`. 커밋 셋: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`. 새 B는 테스트 전용 커밋으로.
- [ ] 결함 자리(Global Constraints 목록)는 "그래야 하지만 지금은 아니다(이슈 245/246)"로 고친다. B✓로 지우지 않는다.
- [ ] #247 자리(spec §4.3 표)는 정당화 문구를 줄이고 `이슈 247`을 단다. 외부 제약 설명은 남긴다. D 재분류 셋(`connection.ts:118`, `tools.ts:378-379`, `make-og.mjs:10-11`)은 이유를 남긴다. `record-utterance-jump.mjs:3-4`는 spec 문구로 고친다.
- [ ] D⚠: `s1`~`s3`와 `codex-small.md` §1의 합집합 + 각 `s*.md` "경미" 줄(spec §5 PR 2 목록). 예: `errors.ts:1`, `context.ts:6,12`, `upload-options.ts:18-19,35,130`, `tools.ts:63,382`, `config.ts:16` "(Task 4)", `share-format/errors.ts:4`, `share-format/index.ts:1,4`, `styles.css:5` `--sv-link-bg`, `main.ts:33`, `app.ts:17`, `static.ts:5`, `astro.config.mjs:5`, `Base.astro:2`, `release.ts:69`, `sync-from-fe.mjs:9`, `contracts/index.ts:65,96,127`, `build.mjs:1,22`.
- [ ] 끊어진 참조 grep: `Task [0-9]`, `Phase [0-9]`, `workerd`, `--sv-link-bg`, `spec §`(가리키는 spec에 그 절이 있는지).
- [ ] MCP SDK·Astro 동작에 기댄 D는 context7로 확인한다.
- [ ] B✓ 변이 표본: 파일마다 하나, 20개 이상. 표를 PR 본문에. **변이가 살아남은 블록은 주석을 되살리고** B로 바꿔 테스트 전용 커밋으로 검사를 더하거나, 이슈로 떼고 주석을 남긴다.
- [ ] Global Constraints 명령 전부. codex 리뷰("지운 주석 중 D였던 것, 결함 자리, #247 자리")와 2차. PR 생성, CI 네 잡 초록을 `gstack-pr-wait`로 기다린다.

### Task 8: 결과 보고서

- [ ] PR 1·2가 사용자 지시로 머지됐는지 확인한다. 보고서 브랜치는 머지된 `dev`에서 판다.

- [ ] 루트 `pnpm build`·`pnpm test`·`pnpm lint`, worker 두 테스트, `pnpm --filter damwha-site check`.
- [ ] `python3 docs/superpowers/reports/2026-12-18-issue-187-small-audit/measure-small.py 4de64b7e <PR1 머지> <PR2 머지>`(적용 전 399/4,831 8.3%). 머지된 `dev` 기준으로 잰다.
- [ ] 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-small-comment-cleanup-results.md`: spec·plan 링크와 PR 둘, 검증 명령과 결과, B 행별 처리, C 처리 표, 완료 조건(spec §7) 판정.
- [ ] #187에 적용 결과 코멘트. #187의 모든 범위(be/src·worker·desktop·fe·소형)가 끝났음을 적는다.
