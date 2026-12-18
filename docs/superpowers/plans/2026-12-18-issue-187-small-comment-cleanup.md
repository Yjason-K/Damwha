# #187 소형 패키지(cli·share·packages·site) 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cli/`·`share/`·`packages/{contracts,share-format,share-view}/`·`site/` 주석을 분류에 따라 처리한다.
- 규칙(B)은 패키지 테스트와 상대 패키지의 기존 테스트로 옮기거나 import로 옮긴다.
- 작은 우회(C) 중 동작이 같은 것만 고치고, 나머지는 #247을 가리키게 한다. 결함 자리는 #245·#246을 단다.
- 코드 반복(A)과 이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:**
- 패키지를 넘는 대조는 상대 쪽 기존 테스트에 붙인다: be `test/structure.spec.ts`, desktop `tests/contracts/peers.test.ts`, worker `tests/test_structure.py`, site `scripts/sync-from-fe.test.mjs`. 새 대조 파일은 만들지 않는다.
- PR 둘을 순서대로 머지한다: 검사와 동작 같은 코드 이전 → 주석 정리.

**Tech Stack:** Node 22, TypeScript, vitest(cli·share·share-view·site), `node --test`(contracts·share-format, `*.test.cjs`·`*.test.mjs`), MCP TypeScript SDK, Astro 7, esbuild, jest(be, Testcontainers Postgres), pytest(worker).

**Spec:** `docs/superpowers/specs/2026-12-18-issue-187-small-comment-cleanup-design.md`
- 분류표는 `docs/superpowers/reports/2026-12-18-issue-187-small-audit/`의 `s1.md`~`s3.md`와 `codex-small.md`의 합집합이다.

## Global Constraints

- PR 1이 바꾸는 제품 코드는 둘뿐이다: `packages/share-format/src/constants.ts`의 `SHARE_ID_RE` 생성, be `notes.service.ts`의 `MAX_LENGTH` import. 둘 다 값이 같아 동작이 같다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓴다(spec §4.3). **`shareIdDays`는 바꾸지 않는다.**
- PR 2는 주석만 바꾼다. 예외는 테스트만 담은 별도 커밋이다(spec §4.4). `share/.env.example:2`는 측정 밖이지만 고친다.
- 결함 자리(#245·#246)는 주석을 코드 쪽에 맞추지 않는다. "그래야 하지만 지금은 아니다(이슈 245)"로 고친다. 분류표가 B✓로 적었어도 B✓ 삭제보다 결함 주석이 앞선다(spec §2): `cli/src/api-types.ts` `text`, `cli/src/messages.ts:5`, `cli/src/mcp/untrusted.ts:37-39`, `share/src/limits.ts:25-27`, `share/src/app.ts:138-140`.
- 검사를 더할 때마다 일부러 위반을 넣어 실패를 본 뒤 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다(spec §4.2). 되돌리기는 `$SP/fe187/mutate.py`를 쓴다.
- 대조는 지금 두 값이 같을 때만 만든다. 다르면 D 또는 이슈로 적고 동작을 바꾸지 않는다. 대조는 상대 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다.
- 동작 결함을 찾으면 고치지 않는다. 호출처와 원 설계를 확인한 뒤 이슈로 올린다. 죽은 코드는 지우지 않는다.
- 주석의 이슈 번호는 `이슈 NNN`으로 쓴다.
- 명령(spec §6):
  - 패키지: `pnpm cli lint`·`test`·`build`, `pnpm --filter damwha-share run typecheck`, `pnpm share:test`, `pnpm --filter @damwha/contracts test`, `pnpm --filter @damwha/share-format test`, `pnpm --filter @damwha/share-view run typecheck`·`test`, `pnpm --filter damwha-site test`·`check`.
  - 상대: `pnpm --filter damwha-be exec jest test/structure.spec.ts test/cli-upload-contract.spec.ts`(메모·share-format을 바꾸면 `test/notes.e2e-spec.ts test/share-client.spec.ts test/shares.e2e-spec.ts test/shares-lifecycle.e2e-spec.ts` 추가), `pnpm --filter damwha-desktop exec vitest run tests/contracts/peers.test.ts tests/i18n/locale.test.ts`, `uv run --directory be/worker pytest tests/test_structure.py tests/test_model_specs.py`, `pnpm --filter damwha-fe exec vitest run src/features/share`.
  - `pnpm desktop exec`·`pnpm be exec`는 쓰지 않는다. 새로 더한 테스트 이름이 러너 출력에 나오는지 본다. contracts·share-format 새 테스트는 `test/*.test.cjs`로 이름 짓는다.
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
- [ ] `dev`에서 분기한다. `docs/issue-187-small-audit`의 커밋 셋(`2f1085c5` 분류표, `ce6fa025` spec, 이 plan 커밋)을 cherry-pick한다.
- [ ] B 14행 + 부가 B 후보(spec §5 PR 1 "배정만 하는 것" 포함)를 `pr1-map.md` 표로 뽑는다. 열: 출처(`s*.md:줄`), 위치, 규칙, 처리(검사·이전·D·이슈), 근거.
- [ ] 행마다 상대 테스트를 grep해 이미 지켜지는 것을 B✓로 다시 적는다.
- [ ] `sttBackendFor`(`packages/contracts/src/index.ts:83-85`, gpu→mlx 그 밖 faster) ↔ worker `models/registry.py:24-29`(stt `gpu`면 `MlxWhisper`, 아니면 `FasterWhisper`): 같다. Task 2 대상으로 적는다.

### Task 2: 패키지를 넘는 대조와 이전

**Files:** Modify `packages/share-format/src/constants.ts`, `packages/share-format/test/format.test.cjs`, `be/src/notes/notes.service.ts`, `be/test/structure.spec.ts`, `desktop/tests/contracts/peers.test.ts`, `be/worker/tests/test_structure.py`

- [ ] **Step 1 (share-format, 테스트 먼저):** `format.test.cjs`에 `SHARE_DURATION_DAYS`를 돌며 `newShareId(d)`가 `SHARE_ID_RE`를 통과하고 `shareIdDays`가 `d`를 돌려주는 케이스, 목록 밖 접두(`2-…`, `0-…`)가 정규식을 통과하지 않는 케이스를 더한다. 기존 하드코딩 `[1, 7, 30]`은 목록으로 바꾼다. 변경 전 코드에서 PASS.
- [ ] **Step 2:** `SHARE_ID_RE`를 `new RegExp(\`^(${SHARE_DURATION_DAYS.join('|')})-[A-Za-z0-9_-]{22}$\`)`로 만든다(캡처 그룹 유지). `shareIdDays`는 그대로. `pnpm --filter @damwha/share-format test` PASS, `pnpm share:test` PASS.
- [ ] **Step 3 (메모 상한):** `be/test/structure.spec.ts`에 `020_meeting_note.sql`의 `char_length(body_md) BETWEEN 1 AND N`의 N == `SHARE_LIMITS.noteChars` 케이스. 그다음 `notes.service.ts`의 `const MAX_LENGTH = 100000`을 `SHARE_LIMITS.noteChars` import로 바꾼다(세는 방식 `.length`는 그대로). `notes.e2e-spec.ts` 경계 테스트 PASS.
- [ ] **Step 4 (desktop):** `peers.test.ts`에 cli `messages.ts`의 언어 파일 이름 리터럴 == desktop `UI_LANGUAGE_FILE`(`"ui-language.json"`). 기존 `readPeer`·`extractOne`을 쓴다.
- [ ] **Step 5 (worker):** `test_structure.py`에 contracts `sttBackendFor`의 `'gpu' ? 'mlx' : 'faster'`를 정규식으로 뽑아, worker `build_models`가 `gpu`에 `MlxWhisper`, 그 밖에 `FasterWhisper`를 고르는 것과 대조한다(`registry.py` 소스의 `if m.devices.stt == "gpu"` 분기를 읽는다).
- [ ] **Step 6:** 케이스마다 위반(share-format 목록에 `14` 추가 뒤 정규식만 옛 값으로 되돌림, 마이그레이션 상수를 바꾼 사본, cli 파일 이름 오타, contracts `'gpu'`→`'cpu'`)을 넣어 FAIL을 보고 되돌린다. contracts·share-format은 되돌린 뒤 다시 빌드.
- [ ] **Step 7:** 커밋 넷: `refactor(share-format): 공유 id 정규식을 기간 목록에서 만든다`, `refactor(be): 메모 상한을 share-format에서 가져오고 DB 상한과 대조한다`, `test(desktop): cli 언어 파일 이름을 대조한다`, `test(worker): contracts STT 백엔드 규칙을 대조한다`.

### Task 3: CSS·문구·의존성 규칙

**Files:** Modify `packages/share-view/src/share-document.test.tsx`(또는 옆에 `styles.test.ts`), `site/scripts/sync-from-fe.test.mjs`, Create `site/scripts/og-titles.test.mjs`, Create `packages/contracts/test/no-deps.test.cjs`, Create `fe/src/features/share/consent-version.test.ts`

- [ ] **Step 1 (share-view 색):** `packages/share-view/src/styles.css`와 `fe/src/index.css`를 읽는다. `--sv-*` 여덟 역할 각각에 대응하는 fe 의미 토큰 표(역할 → 토큰 이름)를 테스트에 둔다. fe 쪽 값은 `var(--x)` 별칭을 재귀로 풀어 라이트(`:root`)·다크(`.dark`가 덮은 원시 척도 + 물려받은 별칭)로 각각 구한다. 포커스 링은 합성값 전체를 비교한다. 빠진 역할·중복 선언은 실패. 지금 값이 다르면 그 역할은 대조하지 않고 `pr1-map.md`에 이슈 후보로.
- [ ] **Step 2 (site `@theme`):** `sync-from-fe.test.mjs`에 `site/src/styles/site.css`의 `@theme inline` 선언 집합 전체를 기대값으로 둔다. 모든 값이 `var(--x)` 하나이고, `--x`가 sync한 fe `:root`에 정확히 하나 있다. 같은 파일에 `sync-from-fe.mjs`의 추출이 실제 `fe/src/index.css`에서 블록 전체를 뽑는지(뽑은 변수 수 == fe `:root` 선언 수, fe 쪽은 독립 파서로 센다) 케이스.
- [ ] **Step 3 (동의 버전):** `consent-version.test.ts`에 `const CONSENT_HASHES: Record<number, string> = { 1: '<sha256>' }`. 해시 입력은 ko·en `share` 사전 `dialog` 객체의 `notice`·`consent`·`transcriptWarning`·`transcriptAck`를 고정 순서로 이은 문자열. 테스트: `CONSENT_HASHES[SHARE_CONSENT_VERSION]`이 있고 현재 해시와 같다. 이름: `"동의 문구를 바꾸면 SHARE_CONSENT_VERSION을 올리고 표에 행을 더한다(옛 행은 고치지 않는다)"`.
- [ ] **Step 4 (contracts 의존성 없음):** `no-deps.test.cjs`: `package.json`의 `dependencies`·`peerDependencies`·`optionalDependencies`가 없거나 비었다. `src/**/*.ts`에 `import `·`require(`가 하나도 없다(주석을 걷어낸 뒤). `require('../dist/cjs')`와 `import('../dist/esm/index.js')`가 둘 다 열린다.
- [ ] **Step 5 (OG 제목):** `og-titles.test.mjs`: `make-og.mjs`의 `TITLES`(정규식으로 뽑는다) == site i18n `en`·`ko`의 `hero.title`. `site/vitest.config.ts`의 include에 맞는 이름인지 확인한다.
- [ ] **Step 6:** 위반(share-view 다크 값 하나, site 선언 하나를 `#fff`로, 동의 문구 한 글자, contracts에 `import 'node:fs'`, `TITLES` 한 글자)으로 FAIL을 보고 되돌린다.
- [ ] **Step 7:** 패키지별 커밋 다섯(`test(share-view): …`, `test(site): …` 둘, `test(fe): 공유 동의 문구와 버전을 함께 고정한다`, `test(contracts): …`).

### Task 4: cli 동작 테스트

**Files:** Modify `cli/test/mcp-complete-lens.test.ts`, `cli/test/commands.test.ts`, `cli/test/mcp-tools.test.ts`, Create `cli/test/mcp-stdio.test.ts`

- [ ] **Step 1 (stdout = 프레임):** `mcp-stdio.test.ts`가 `pnpm cli build` 산출물 `cli/dist/damwha.cjs`를 `node cli/dist/damwha.cjs mcp`로 띄운다. 앱 없이도 서버는 뜬다(`run.ts:168` — 연결은 도구 호출마다 확인). `HOME`은 임시 디렉터리로 둔다. initialize(capabilities에 `elicitation` 포함) → `notifications/initialized` → `tools/list`를 보내고 stdin을 닫는다. stdout 모든 줄이 `JSON.parse`되고 `jsonrpc === "2.0"`. stderr는 자유. 빌드가 없으면 테스트 안에서 빌드하지 말고 `beforeAll`에서 실패 메시지를 낸다. CI 순서(`pnpm build` 뒤 `test`)를 확인해 적는다.
  - 보조 구조 검사: `cli/src/mcp/**`에 `console.`·`process.stdout`이 없다.
- [ ] **Step 2 (URL 전용 클라이언트):** `mcp-complete-lens.test.ts`에 elicitation `url`만 지원하는 클라이언트로는 `tools/list`에 `complete_lens`가 없다(`server.ts:16-19`).
- [ ] **Step 3 (기본 limit, 실제 URL):** fetch를 가로채(`client.test.ts:18-26` 방식) 무인자 `meetings` 명령의 요청 URL에 `limit=100`, 무인자 `list_meetings` 도구의 요청 URL에 `limit=50`.
- [ ] **Step 4 (모델 조회 실패):** `commands.test.ts`에 `listModels`가 reject → `listModels` 호출 1회, 업로드 요청 1회, stderr에 준비 경고 없음, exit 0.
- [ ] **Step 5:** 위반(MCP 경로에 `process.stdout.write('x\n')`, `server.ts`에서 url-only 분기 제거, `client.listMeetings`가 query를 버림, 업로드 전 `listModels` 예외를 다시 던짐)으로 FAIL을 보고 되돌린다.
- [ ] **Step 6:** 커밋: `test(cli): MCP stdout 프레임·기본 limit·모델 조회 실패를 테스트로 고정한다`.

### Task 5: share 동작 테스트

**Files:** Modify `share/test/app.test.ts`

- [ ] **Step 1 (동시 생성):** 기존 `holdPut()`으로 첫 POST의 쓰기를 붙잡는다 → 같은 id·토큰의 둘째 POST가 `409`, 본문 `code: 'CREATE_IN_PROGRESS'` → 첫 쓰기를 풀면 첫 응답 201 → 같은 요청 재전송은 200이고 저장된 바이트가 첫 본문과 같다.
- [ ] **Step 2 (스트림 상한):** `ReadableStream`으로 청크를 하나씩 내보내며 `pull` 횟수를 세는 본문. 상한 + 1을 넘는 지점 뒤에 청크가 더 남아 있게 만든다. 결과 413, 남은 청크를 당기지 않았다(`cancel`이 불렸다), 저장된 객체 없음. 같은 본문에 `Content-Length: 10`(작게 속임)도 같은 결과. 상한과 정확히 같은 크기는 201.
- [ ] **Step 3:** 위반(`creating` 등록 제거, `readLimited`가 끝까지 읽은 뒤 크기 비교)으로 FAIL을 보고 되돌린다.
- [ ] **Step 4:** 커밋: `test(share): 같은 id 동시 생성과 스트림 본문 상한을 테스트로 고정한다`.

### Task 6: 검사가 대신하는 주석과 PR 1

- [ ] `.astro` 문구 리터럴 가드: `site/scripts/contrast-guard.test.mjs` 꼴로 `site/src/**/*.astro`의 태그 사이 한글·영문 단어 리터럴을 찾는다. 오탐(브랜드명·코드 예시)이 허용 목록 몇 개로 끝나지 않으면 D로 재분류하고 대응표에 적는다.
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
- [ ] B✓ 변이 표본: 파일마다 하나, 20개 이상. 표를 PR 본문에.
- [ ] Global Constraints 명령 전부. codex 리뷰("지운 주석 중 D였던 것, 결함 자리")와 2차. PR 생성.

### Task 8: 결과 보고서

- [ ] 루트 `pnpm build`·`pnpm test`·`pnpm lint`, worker 두 테스트, `pnpm --filter damwha-site check`.
- [ ] `python3 docs/superpowers/reports/2026-12-18-issue-187-small-audit/measure-small.py 4de64b7e HEAD`(적용 전 399/4,831 8.3%).
- [ ] 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-small-comment-cleanup-results.md`: spec·plan 링크와 PR 둘, 검증 명령과 결과, B 행별 처리, C 처리 표, 완료 조건(spec §7) 판정.
- [ ] #187에 적용 결과 코멘트. #187의 모든 범위(be/src·worker·desktop·fe·소형)가 끝났음을 적는다.
