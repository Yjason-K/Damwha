# #187 be/src 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** be/src 주석 중 규칙(B)은 jest·tsc·구조 테스트로 옮기고, 작은 우회(C)는 고치고 큰 것은 #219·#215를 가리키게 하고, 코드 반복(A)·이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:** lint 없이 jest로 검사한다. `be/test/structure.spec.ts` 하나가 be/src를 읽어 호출처·SQL 위치를 단언하고 fe·worker 파일을 읽어 리터럴을 대조한다. 나머지 B는 기존 e2e·단위 spec 옆에 케이스로 더한다. PR 넷을 순서대로 머지한다: 테스트 → 타입·작은 C → 정리(g1·g2) → 정리(g3·g4).

**Tech Stack:** NestJS 10, TypeScript, jest + testcontainers(실제 Postgres), pg raw SQL.

**Spec:** `docs/superpowers/specs/2026-12-16-issue-187-be-comment-cleanup-design.md` — 블록 단위 분류표는 `docs/superpowers/reports/2026-12-16-issue-187-be-audit/`(README에 묶음 → 디렉터리 표).

## Global Constraints

- PR 1은 제품 코드(be/src)를 바꾸지 않는다. 검사가 대신하는 주석 문장만 지운다. export되지 않은 be 값은 import하지 않고 소스에서 읽는다(spec §5 PR 1).
- PR 2의 코드 변경은 레포 안 설정 기준으로 관찰 가능한 동작이 같다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓰고 변경 뒤에도 통과시킨다. 보일 수 없으면 #219로 뗀다(spec §4.5).
- PR 3·4는 주석(과 `@ApiOperation` 설명 문자열)만 바꾼다. 테스트 추가는 별도 커밋으로만(spec §4.4). 이미 적용된 마이그레이션 파일은 고치지 않는다(spec §3).
- 검사를 더할 때마다 일부러 위반을 넣어 실패를 보고 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다(spec §4.2).
- 검사가 대신하는 주석 **문장**만 지운다. 같은 블록의 "왜"(사고 이력·외부 제약·실측·설계 정책)는 남긴다.
- 대조 테스트에서 상대 리터럴을 못 찾거나 여러 개 찾으면 실패한다.
- 동작 결함을 찾으면 고치지 않는다. fe·desktop·cli 호출처와 원 설계를 확인한 뒤 이슈로 올린다(#212 교훈). 죽은 코드는 지우지 않고 #219에 더한다.
- 테스트: `pnpm --filter damwha-be exec jest <path>`(파일), `pnpm --filter damwha-be run test`(전체, Docker 필요). 타입: `pnpm --filter damwha-be exec tsc --noEmit -p tsconfig.build.json`. `pnpm be exec`는 쓰지 않는다. live 두 suite(`live-crash`·`live-audio`)가 실패하면 단독 재실행 결과를 함께 적는다.
- 커밋 메시지는 한국어, 끝에 `Refs #187`과 세션 줄. PR 본문은 `Refs #187`(`Closes` 금지), base는 `dev`. 머지는 사용자 지시로만.
- PR 2부터는 앞 PR이 머지된 `dev`에서 브랜치를 판다(`refactor/issue-187-be-<주제>`). 분류표 줄 번호는 `e0fddf45` 기준이라 밀린다 — 내용으로 찾는다.

## Review Focus

1. **주석 속 글자에 걸리는 구조 테스트** — `writeFile`·`save(`·`INSERT INTO app_setting`이 주석에만 있어도 "있음"으로 세거나, 코드에서 지워도 주석 때문에 남는다. → Task 2의 `stripComments` 테스트. SQL은 템플릿 문자열 안에 있으므로 문자열은 지우지 않는다.
2. **SQL이 여러 줄·대소문자로 흩어짐** — `INSERT INTO app_setting`이 `insert into\n  app_setting`으로 쓰이면 한 줄 정규식이 놓친다. → Task 2의 `sqlWrites` 테스트(공백·대소문자 무시).
3. **상대 리터럴을 못 찾았는데 통과** — fe·worker가 이름을 바꾸면 대조가 조용히 사라진다. → Task 2의 `extractOne`(못 찾음·여러 개 모두 throw).
4. **B✓ 블록에서 "왜"까지 지움** — live 주석은 규칙과 근거가 한 블록에 섞여 있다(g1은 그런 행을 D로 적었다). → Task 19·20의 codex 프롬프트와 B✓ 변이 표본.
5. **PR 2의 "동일 동작"이 오류 본문에서 깨짐** — `useClass`·DI 토큰 전환 뒤 400/507 응답 본문 모양이 달라진다. → Task 10·12에서 응답 본문까지 단언하는 기존 테스트를 확인하고, 없으면 변경 전에 먼저 쓴다.

---

## PR 1 — 검사 추가 (브랜치 `refactor/issue-187-be-tests`)

### Task 1: 기록 커밋

- [ ] 분류표(`docs/superpowers/reports/2026-12-16-issue-187-be-audit/`), spec, 이 plan을 커밋한다: `docs(be): #187 be 주석 점검 분류표와 spec·plan`.

### Task 2: 구조 테스트 헬퍼

**Files:** Create `be/test/support/source.ts`, Test `be/test/source-helpers.spec.ts`

**Interfaces — Produces:**
- `REPO: string` — 레포 루트 절대 경로(`be/test` 기준 `../..`).
- `srcFiles(dir = 'be/src'): string[]` — `*.ts` 레포 기준 상대 경로, 정렬.
- `read(rel: string): string`
- `stripComments(text: string): string` — `//`·`/* */` 제거, 문자열·템플릿 리터럴 내용은 보존(SQL 템플릿 안 `--` 주석은 그대로 둔다).
- `extractOne(text: string, re: RegExp): string` — 첫 캡처 그룹. 0개·2개 이상이면 throw(메시지에 정규식).
- `sqlWrites(code: string, table: string): number` — `INSERT INTO|UPDATE|DELETE FROM` + 공백 + table, 대소문자·줄바꿈 무시.

- [ ] **Step 1:** 테스트 — `stripComments('const u = "http://x"; // writeFile\n/* save( */ f();')`에 `"http://x"`·`f()`가 있고 `writeFile`·`save(`가 없다. `` stripComments('q(`SELECT 1 -- note`)') ``는 `-- note`를 보존. `extractOne('a=1 a=2', /a=(\d)/)`·`extractOne('', /a=(\d)/)` 모두 throw. `sqlWrites('`insert into\n   app_setting (k)`', 'app_setting') === 1`.
- [ ] **Step 2:** `pnpm --filter damwha-be exec jest test/source-helpers.spec.ts` → FAIL(모듈 없음).
- [ ] **Step 3:** 구현 — 문자열 상태(`'`·`"`·`` ` ``)를 추적하는 한 번 훑기.
- [ ] **Step 4:** 같은 명령 → PASS. **Step 5:** 커밋 `test(be): 구조 테스트용 소스 읽기 헬퍼`.

### Task 3: 구조·대조 테스트

**Files:** Create `be/test/structure.spec.ts`. **Consumes:** Task 2.

케이스(각각 `it` 하나, 이름은 규칙 문장):
- live 경로(`be/src/live/**`, `be/src/storage/live-audio.service.ts`)의 코드에 `.save(`(StorageService)가 없다 (g1 B6).
- `expireDue(`의 호출은 be/src 전체에서 `shares.service.ts`의 `sweep` 안 한 곳 (g2 B2) — 호출 수 1과 그 파일 이름을 단언.
- `sqlWrites(code, 'app_setting') > 0`인 파일은 `be/src/settings/settings.repository.ts`뿐 (g2 B4·g4 B2의 절반).
- `be/src/integrations/**`에 `writeFile`·`appendFile`·`open(`이 없다 (g4 B5).
- `shares.repository.ts`의 `interval '(\d+) days'` 리터럴 값이 `Math.max(...SHARE_DURATION_DAYS)`(`@damwha/contracts`)와 같다 (g2 B1).
- provisional GC 술어: worker `be/worker/damwha_worker/db/meetings.py`와 `be/src/speakers/speakers.repository.ts`의 `list()`에서 술어 세 개를 `extractOne`으로 뽑아 공백 정규화 후 같다 (g3 B7).
- 청크 크기: be `live.service.ts`의 청크 바이트 리터럴(또는 식) == fe `fe/src/**/pcm-convert.ts`의 `CHUNK_SAMPLES * 2` 계산값 (g1 B1).
- capture 코드: be `CAPTURE_FAILURES` 리터럴 집합 ⊆ fe `CaptureErrorCode` 집합, 차집합 == `{capture_gap, preview_worker_lost, producer_abandoned}` (g1 B3).

- [ ] **Step 1:** 테스트 작성 → `pnpm --filter damwha-be exec jest test/structure.spec.ts` → PASS(현재 코드가 규칙을 지킨다).
- [ ] **Step 2:** 케이스마다 위반을 넣어 FAIL을 본다(예: live에 `this.storage.save(` 한 줄, `interval '31 days'`, fe 코드 집합에 하나 추가) → 되돌린다. 변경·실패 메시지를 `$SCRATCH/pr1-violations.md`에 적는다.
- [ ] **Step 3:** 커밋 `test(be): 주석으로만 적힌 구조 규칙을 테스트로 옮긴다`.

### Task 4: 렌즈 dismiss e2e

**Files:** Modify `be/test/lenses.e2e-spec.ts`
- [ ] 케이스: active 항목 `POST /lenses/:id/dismiss` → 200, 응답·조회에서 `lifecycle_status='dismissed'`; 없는 id → 404; (repository 주석 `lenses.repository.ts:213-214`가 말하는 나머지 동작을 그대로 단언). 위반: dismiss SQL의 상태 값을 바꿔 FAIL 확인. 커밋 `test(be): 렌즈 dismiss를 e2e로 고정한다`.

### Task 5: live e2e 셋

**Files:** Modify `be/test/live-audio.e2e-spec.ts`
- [ ] 안전 정수 밖 offset 헤더 → 400 (g1 B4). stop의 잘못된 `X-Capture-Elapsed` → 200 (g1 B5). capture_gap이 있던 라이브를 stop→uploaded로 끝낸 뒤 `capture_error`가 남는다 (g3 B2). 각 위반으로 FAIL 확인. 커밋 `test(be): live 헤더·stop·capture_error 규칙을 e2e로 고정한다`.

### Task 6: meetings e2e 둘

**Files:** Modify `be/test/meetings-pagination.e2e-spec.ts`, `be/test/meetings-management.e2e-spec.ts`
- [ ] 마이크로초만 다른 두 회의를 `limit=1`로 순회해 둘 다 한 번씩 나온다(선례 `saved-utterances.e2e-spec.ts:107`) (g3 B3). recording 상태 회의의 `PATCH folder_id` 성공 (g3 B4). 위반: 커서 비교를 밀리초로 자르기 / recording 거절 분기 추가 → FAIL. 커밋.

### Task 7: speakers e2e 둘

**Files:** Modify `be/test/speakers-management.e2e-spec.ts`
- [ ] provisional 화자 `PUT /speakers/:id/me` (현재 동작 그대로, g3 B5). process_meeting 진행 중 merge → 409 (g3 B6). 위반 확인, 커밋.

### Task 8: 나머지 단위·e2e

- [ ] `be/test/shares-lifecycle.e2e-spec.ts`: 배경 철회 실패 로그가 오류 이름·행 id만 싣는다(delete_token·URL 없음) (g2 B3).
- [ ] `be/test/env.spec.ts`: `DATABASE_URL` 없이 `maxUploadBytes()`가 던지지 않는다 (g2 B5).
- [ ] `be/test/notes.e2e-spec.ts`: 자기 파서 대신 `configureHttp(app)`으로 앱을 만든다. 100,000자 메모가 통과하는 기존 케이스가 그대로 녹색 (g2 B6). 위반: `configure-http.ts` 상한을 `100kb`로 → FAIL.
- [ ] `be/test/models-view.spec.ts`: 읽을 수 없는 `updatedAt`은 받는 중이 아니다 (g4 B4).
- [ ] `be/test/presets.spec.ts`: `resolvePreset` 출력 스냅샷과 revision을 쌍으로 고정 — 정의가 바뀌면 스냅샷과 revision이 함께 바뀌어야 통과 (g4 B3).
- [ ] 각 위반 확인, 주제별로 커밋.

### Task 9: 주석 삭제와 PR

- [ ] Task 3~8의 검사가 대신하는 주석 **문장**을 지운다(app_setting 규칙은 PR 2까지 남긴다). 커밋 `docs(be): 검사로 옮긴 규칙 주석을 지운다`.
- [ ] tsc, be 전체 테스트. codex 리뷰(`codex-review-be.sh`, "검사에 구멍이 있는가"). PR 생성 — 본문에 위반 확인 표, `Refs #187`.

---

## PR 2 — 타입·작은 C (브랜치 `refactor/issue-187-be-code`, PR 1 머지 후)

각 Task: 지키는 테스트 확인(없으면 먼저 쓰고 변경 전 PASS) → 변경 → PASS → 주석 정리 → 커밋.

### Task 10: DiskFullFilter `useClass`
- [ ] `app.module.ts` provider를 `useClass`로, `disk-full.filter.ts` 생성자·캐스트 삭제. `test/disk-full.filter.spec.ts`의 생성자 케이스를 고친다. 지킴: 단위 507 테스트 + 404를 기대하는 e2e(배선이 깨지면 멈춘다).

### Task 11: `CAPABILITIES_*` env 경로 삭제
- [ ] `system/capabilities.ts:55-61` 경로와 `test/capabilities.spec.ts`의 env 케이스 삭제. `be/CLAUDE.md:103` 갱신. PR 본문에 "레포 안 설정 0건"(deploy/, desktop/src grep 결과). worker 로그 문구는 결과 보고서 몫.

### Task 12: `DEMO_READ_ONLY` DI 토큰
- [ ] `SHARE_ENABLED`와 같은 꼴의 토큰을 app.module에 두고 가드가 주입받는다. `test/demo-read-only.guard.spec.ts`를 토큰 주입으로 다시 쓴다. `be/CLAUDE.md:61` 갱신.

### Task 13: env "Phase 2" 문구
- [ ] `config/env.ts:55-56` 주석과 `:61` 오류 메시지를 vector(1024) 근거로. env 오류 메시지를 단언하는 테스트가 있으면 갱신.

### Task 14: search 파라미터
- [ ] `keyword()`의 `candK` 제거. 파라미터 번호를 push하며 돌려주는 지역 헬퍼로 번호표 주석 4곳 제거(g3 B8). 지킴: 기존 search e2e 전부.

### Task 15: 도달 불가 COALESCE
- [ ] `saved-utterances.types.ts`·`meetings.repository.ts:174-178`·`lens.types.ts`·`lenses.repository.ts`의 폴백을 `m.recorded_at`으로(021이 NOT NULL). `MeetingRow.recorded_at` 타입을 non-null로. 지킴: 기존 정렬·keyset 테스트.

### Task 16: model-catalog 재수출층
- [ ] `contracts/model-catalog.ts` 재수출 삭제, 쓰는 곳(src 6, test `presets.spec.ts`)이 `@damwha/contracts` 직접 import. `settings/presets.ts`가 `WHISPER_MODELS`를 contracts에서 가져와 presets ↔ job-payload 순환 제거(g4 B1). `be/CLAUDE.md:99` 갱신. env `WHISPER_MODEL` enum은 그대로 — PR 본문에 질문으로 적는다.

### Task 17: 타입
- [ ] `putValue(key: typeof PROCESSING_KEY, …)` — 위반: 테스트 파일에서 `putValue(pool, 'model_readiness', …)` → tsc FAIL. 이제 app_setting 주석(`system/model-readiness.ts:3-6`, `models.service.ts:14-16` 등)을 지운다.
- [ ] `MAX_PCM_BYTES`를 식으로, `test/live-audio.e2e-spec.ts:23` 사본이 export를 import(g1 B2).
- [ ] `meeting_status` union + `processStage`에 never 검사(g3 B1). 위반을 못 잡으면 A로 재분류하고 PR 본문에 적는다.

### Task 18: PR 2
- [ ] tsc, be 전체 테스트, codex 리뷰("동작이 바뀌었는가"). PR 본문: 항목별 지킴 테스트, 동작 기준(레포 안 설정), WHISPER_MODEL 질문, `Refs #187`.

---

## PR 3 — 정리 g1·g2 (브랜치 `refactor/issue-187-be-cleanup-1`, PR 2 머지 후)

### Task 19
- [ ] 범위: live, storage, shares, system, access, common, config, http, database, health, main.ts, app.module.ts.
- [ ] 커밋 1 `A 삭제`, 커밋 2 `B✓ 규칙 문장 삭제`(g1의 "D + 비고에 강제 테스트" 행 포함), 커밋 3 `낡은 D 수정`(분류표 D⚠ + 끊어진 참조 grep: `task-[0-9]+-report`, `Step [0-9]`, `Phase [0-9]`, `db-schema notes`).
- [ ] #215 레거시 분기 주석과 #219 공유 재시도 주석을 이슈 번호로.
- [ ] spec §5 PR 3·4의 반쯤 강제된 후보(g1 `live.service.ts` stop 경로 "브라우저 사유를 덮지 않는다", g2 `share-snapshot.ts:24` ↔ fe `mappers.ts`)는 테스트만으로 지킬 수 있으면 별도 커밋으로 더한다.
- [ ] B✓ 변이 표본: 파일마다 하나, 20개 이상. 표를 PR 본문에.
- [ ] 이미 적용된 마이그레이션 파일은 건드리지 않는다.
- [ ] tsc, be 전체 테스트, codex 리뷰("지운 주석 중 D였던 것"). PR.

## PR 4 — 정리 g3·g4 (브랜치 `refactor/issue-187-be-cleanup-2`, PR 3 머지 후)

### Task 20
- [ ] 범위: meetings, jobs, speakers, search, saved-utterances, folders, notes, tags, lenses, models, integrations, contracts, settings, summary.
- [ ] 커밋 셋은 Task 19와 같다. `@ApiOperation` 낡은 설명 — cancel(녹음 중 live_session도 닫는다, #212), 목록 페이지 응답 조건(`limit`·`cursor`만).
- [ ] #219 주석(화자 삭제·병합 차단, 렌즈·요약 언어, 커서 날짜) 이슈 번호로.
- [ ] 반쯤 강제된 후보(g3 `worker-identity.ts` 접두사 사본, `meetings.repository.ts` 워커 UPDATE 대조)는 Task 19와 같은 규칙.
- [ ] B✓ 변이 표본, tsc, be 전체 테스트, codex 리뷰. PR.

### Task 21: 결과 보고서
- [ ] 루트 `pnpm build`·`pnpm test`, `pnpm fe test`, `pnpm worker:test`.
- [ ] 적용 전(`e0fddf45`)·후 비율을 spec §6 명령으로 잰다.
- [ ] `docs/superpowers/reports/2026-12-XX-issue-187-be-comment-cleanup-results.md`: spec·plan 링크, PR 넷, 검증 명령과 결과, B 행별 처리(검사/D 재분류/이슈), 완료 조건 판정, 후속 후보(contracts 이전, worker 로그 문구, 낡은 마이그레이션 주석).
