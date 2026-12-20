# be/src 주석을 분류대로 검사로 옮기거나 지운다 (#187, be 적용)

- 작성일: 2026-12-16
- 선행 branch/commit: `dev` / `e0fddf45` (PR #213·#214 병합 직후). 작업 브랜치는 PR마다 `refactor/issue-187-be-*`
- 근거: GitHub 이슈 #187과 be 점검 기록
  - [be 1차 점검 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7755364113) (`51886327` 기준, 서브에이전트 2 + codex 1 패스)
  - [결함 처리 결과](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7756492255) — #210·#211 수정, #212는 결함 아님
- 블록 단위 분류표: [`reports/2026-12-16-issue-187-be-audit/`](../reports/2026-12-16-issue-187-be-audit/README.md) (`e0fddf45` 기준, 4묶음).
  아래에서 "분류표"라 하면 이것이다.
- 사용자 결정:
  - **PR을 넷으로 나눈다**(§5).
  - app_setting 쓰기 규칙은 구조 테스트와 key 타입을 **둘 다 둔다**(§5).
  - PR 2의 "동작 동일"은 **레포 안 설정 기준**이다(§4.5).
  - **024 이전 라이브 세션용 레거시 분기는 이슈로 뗀다**(#215). 이번 작업은 그 주석을 이슈 번호로 바꾸기만 한다.
- 함께 등록한 이슈: 결함 #216(목록 요약 미리보기 버전)·#217(화자 샘플 버전)·#218(env 임계값 순서), 중·대 C와 죽은 코드 #219.
- 선례: [desktop 적용 spec](2026-12-14-issue-187-desktop-comment-cleanup-design.md). 분류 기준·처리 방식은 그것을 따르고, 여기서는 be에서 다른 점만 적는다.
- 설계 리뷰: 빌더 점검(서브에이전트) 1회. 커서 catch 제거가 동작 변경이라는 점(→ #219), fe 대조의 실제 모양, PR 1이 export 안 된
  값을 import할 수 없다는 점, PR 2가 낡게 만드는 be/CLAUDE.md, #219·#215 주석 교체의 PR 배정을 반영했다.
- 대체 범위: 없음.

## 1. 왜

#187 배경과 같다. 에이전트가 쓴 코드에서 주석은 다음 에이전트가 따라 할 선례다. 주석으로만 적힌 규칙은 기계가 강제하게 하고,
우회 정당화는 고치거나 이슈로 떼고, 남는 주석은 코드로 담을 수 없는 "왜"만 담게 한다.

be/src는 120파일, 주석 약 1,370줄(13%)로 desktop(29%)보다 비율이 낮다. 분류표에서 드러난 것:

- 가장 큰 덩어리는 **이미 테스트가 지키는 규칙을 다시 말하는 주석(B✓, 약 260블록)**이다. g1(live·storage)은 규칙과 근거가
  한 블록에 섞인 경우를 D로 적고 비고에 강제 테스트를 달았다 — 처리는 B✓와 같다.
- 낡은 주석(D⚠)은 62건이다. 끊어진 참조(커밋 안 된 브리프·task 노트, 없는 "db-schema notes"), 옛 함수 이름, 지금 코드와 다른 서술이다.
- 진짜로 강제력이 없는 규칙(B)은 23건으로 적다. 대부분 e2e 한 건이나 구조 테스트 하나로 닫힌다.

## 2. 목표·비목표·실패 조건

목표
- 분류표의 B 행마다 검사를 더하고, 그 검사가 대신하는 주석 문장을 지운다. **추가한 검사는 일부러 위반을 넣어 실패하는 것을 확인한다.**
- 난이도 소인 C를 고친다. 중·대 C와 레거시 분기는 #219·#215를 가리키게 문구를 바꾼다.
- A를 지우고, B✓는 규칙 문장만 지우고, D⚠를 지금 코드에 맞게 고친다.
- 적용 전후 be/src 주석 비율과 분류별 처리 결과를 결과 보고서에 남긴다.

비목표
- 결함 수정. #216·#217·#218은 각자 PR로 고친다(이 작업 PR에 섞지 않는다). 작업 중 새 결함을 찾으면 이슈로 올린다 —
  올리기 전에 fe·desktop·cli 호출처와 원 설계를 확인한다(#212 오판).
- 상수를 `@damwha/contracts`로 옮기는 일. fe 코드를 바꾸게 되므로 이 작업 밖이다. be와 fe가 같은 값을 따로 들고 있는 곳은
  **fe 파일을 읽기만 하는 대조 테스트**로 묶는다(선례 `be/test/models-view.spec.ts`). contracts 이전은 결과 보고서의 후속 후보로 적는다.
- `be/test/` 안의 주석, `be/worker/`(Python)의 주석.
- eslint 도입.

실패 조건(검사가 초록이어도 실패로 본다)
- "왜"(D)가 지워졌다 — 사고 이력, 외부 제약(Postgres·NestJS·Node·워커), 실측 근거, 원 설계에 적힌 정책.
- 추가한 검사가 위반을 잡지 못한다.
- 주석만 바꾸는 PR(3·4)에 동작 변경이 섞였다.
- D⚠를 "고친다"며 주석을 코드의 결함 쪽에 맞췄다. 주석이 맞고 코드가 틀렸으면 주석을 두고 결함을 이슈로 보낸다.

## 3. 분류 기준

desktop spec §3과 같다(A·B·B✓·C·D·D⚠, 판정 질문 "이 주석의 내용을 검사로 만들 수 있는가?"). be에서 더한 경계 규칙:

- **원 설계 문서(`docs/superpowers/specs/`, `be/docs/`)에 적힌 정책이면 C가 아니라 D다.** 예: 고아 라이브 세션 90초
  (`live-orphan.service.ts`, browser-capture 설계), 녹음 중 cancel(#212).
- **끊어진 참조는 D⚠다** — 커밋되지 않은 `task-N-report.md`·브리프 Step, 끝난 계획의 "Task N"·"Phase N", 옛 줄 번호.
  고칠 때 참조를 지우거나 커밋된 문서·함수 이름으로 바꾼다.
- **Swagger 설명 문자열(`@ApiOperation`)은 주석은 아니지만 같은 기준으로 다룬다.** API 문서가 낡으면 주석과 같은 피해를 낸다
  (#212가 그 경로였다). 문자열을 바꾸는 것은 동작 변경으로 보지 않는다.
- **SQL 문자열 안의 `--` 주석과 마이그레이션 SQL 주석도 블록이다.** 단 **이미 적용된 마이그레이션 파일은 고치지 않는다**
  (내용이 바뀌면 체크섬·이력 의미가 흔들린다). 낡은 마이그레이션 주석은 결과 보고서에 적기만 한다.

## 4. 처리 방식

### 4.1 검사 수단 — lint 없이 jest·tsc·소스 대조로

be에는 lint 스크립트가 없다. 검사는:
- **e2e** — `be/test/*.e2e-spec.ts`, 실제 Postgres(testcontainers). DB mock 없음.
- **단위** — `be/test/*.spec.ts`.
- **구조·대조 테스트** — `be/test/structure.spec.ts`(새 파일 하나). be/src를 읽어 호출처·import·SQL 위치를 단언하거나,
  다른 패키지 파일(fe/src, be/worker)을 읽어 리터럴을 대조한다. 상대 파일에서 리터럴을 못 찾으면 **실패**한다
  ("못 찾음"이 통과면 상대가 이름을 바꿨을 때 검사가 조용히 사라진다). be 쪽 값은 소스 grep이 아니라 export를 import해 쓴다.
- **타입** — tsc(`tsconfig.build.json`).

### 4.2 검사를 더할 때마다

desktop spec §4.2와 같다: 검사를 쓴다 → 규칙을 일부러 어기는 변경을 넣어 실패를 본다(그 변경과 실패 메시지를 PR 본문에) →
되돌린다 → codex에 "이 검사를 통과하면서 규칙을 어기는 코드"를 찾게 한다 → 검사가 대신하는 주석 문장을 지운다(같은 블록의 "왜"는 남긴다).

### 4.3 C 처리

| 처리 | 위치 | 무엇 |
| --- | --- | --- |
| PR 2 | `storage/disk-full.filter.ts`, `app.module.ts` | useFactory + readonly 캐스트 → `useClass`(BaseExceptionFilter는 프로퍼티 주입을 받는다) |
| PR 2 | `system/capabilities.ts:55-61` | 아무도 넣지 않는 `CAPABILITIES_*` env 경로 삭제 — 워커 보고(`worker_capabilities`)가 대신한다. 레포의 배포 파일·문서에 그 env가 없음을 PR 본문에 근거로 적는다 |
| PR 2 | `common/demo-read-only.guard.ts:11-12` | 원시 `process.env` 대신 DI 토큰(`SHARE_ENABLED`와 같은 꼴) |
| PR 2 | `config/env.ts:55-56` | "Phase 2"를 1024 고정의 근거로 쓰는 문구 → 스키마 근거(vector(1024)). 오류 메시지의 "in Phase 2"도 |
| PR 2 | `search/search.repository.ts:101-103` | 쓰지 않는 `candK` 인자 제거 |
| PR 2 | `saved-utterances/saved-utterances.types.ts:13-16`, `lenses/lens.types.ts:40-42` | 도달 불가 COALESCE 폴백 → `m.recorded_at`(기존 정렬·keyset 테스트가 지킨다). `recorded_at`이 NOT NULL인지 먼저 확인한다 |
| PR 2 | `contracts/model-catalog.ts:5-7` | 이유가 사라진 재수출층 삭제, 쓰는 곳이 `@damwha/contracts`를 직접 import. env `WHISPER_MODEL` enum은 그대로 둔다(부분집합이 의도인지는 PR 본문에 적고 판단을 구한다) |
| #219 | 화자 삭제·병합 차단, 렌즈·요약 run 언어 불일치, 공유 재시도 30초 여유 | 주석을 `#219`로(PR 3·4) |
| #219 | `meetings/meetings.service.ts:56`(+`:265-268`) 커서 날짜를 DB 22xxx 오류로 잡아 400 | `isCalendarDate`로 바꾸면 동작이 바뀐다 — `CURSOR_SORT_AT`가 `+15:99` 같은 오프셋도 통과시켜 PG 22009가 나는데, catch를 지우면 400이 500이 된다. `isIso8601`은 PG 출력 `+00`을 거절해 페이지 순회가 깨진다. 오프셋 검증까지 묶어 #219에서 한다. 빌더 점검으로 PR 2에서 뺐다 |
| #215 | 024 레거시 분기 6곳 + `last_input_at IS NULL` | 주석을 `#215`로(PR 3) |

### 4.4 B 처리

분류표의 **모든 B 행**이 셋 중 하나가 된다: 검사를 더해 주석을 지운다 / 검사를 만들 수 없어 D로 다시 분류하고 이유를 PR 본문에
적는다 / 검사가 동작 변경을 요구하면 이슈로 뗀다. 정리 PR(3·4)에서 새 B를 찾으면 테스트만 더해 지킬 수 있을 때 별도 커밋으로 더한다.

### 4.5 동작 동일성 — PR 2

PR 2의 코드 변경은 **레포 안 설정(배포 파일·데스크톱 앱·문서) 기준으로** 관찰 가능한 동작이 같아야 한다(사용자 결정). 레포 밖에서
env를 손으로 넣는 사람에게만 보이는 차이(`CAPABILITIES_*` 삭제, 기동 오류 문구의 "in Phase 2")는 허용하고, 그 근거(레포 안에서
설정하는 곳 0건)를 PR 본문에 적는다. 같다는 것을 테스트로 보인다 — 변경 전 코드에서도 통과하는 테스트를 먼저
쓰고, 변경 뒤에도 통과. 보일 수 없으면 그 항목은 #219로 뗀다. 예:
- `isCalendarDate` — `2026-02-30` 커서가 지금도 400임을 먼저 고정하고 바꾼다. 오류 본문이 달라지면 그 차이를 PR 본문에 적는다.
- `useClass` — 필터 배선이 깨지면 404를 기대하는 e2e 전부가 응답 없이 멈춘다. 그것이 배선을 지킨다. 507 판정은 단위 테스트
  (`test/disk-full.filter.spec.ts`)가 지키며, 생성자에 adapterHost를 넘기는 케이스는 같이 고친다.
- `DEMO_READ_ONLY` 토큰 provider는 APP_GUARD가 걸린 app.module에 둔다. 가드 단위 테스트(`test/demo-read-only.guard.spec.ts`)는 토큰 주입으로 다시 쓴다.
- PR 2가 낡게 만드는 문서를 같은 PR에서 고친다: `be/CLAUDE.md` guard 서술(`:61`), model-catalog 경로(`:99`), CAPABILITIES(`:103`).
  worker 로그(`be/worker/damwha_worker/__main__.py`의 "CAPABILITIES_* env guess")는 범위 밖이라 결과 보고서에 적는다.
- `CAPABILITIES_*` 삭제는 env를 넣은 사람에게는 동작 변경이다. 레포 안에 넣는 곳이 없다는 근거를 적고, 지우는 테스트
  (`capabilities.spec.ts`의 env 케이스)도 같이 지운다.

### 4.6 B✓ 삭제의 확인

desktop spec §4.6과 같다. 정리 PR마다 지우는 B✓ 블록 중 **파일마다 최소 하나, PR당 최소 20개**를 골라 코드를 일부러 어겨
지목된 테스트가 실패하는지 본다. 실패하지 않으면 그 블록은 B로 바꿔 검사를 더하거나 남긴다. codex 리뷰에 "지운 주석 중 D였던 것"을 찾게 한다.

## 5. PR 구성

동작을 바꾸는 변경과 주석만 바꾸는 변경을 섞지 않는다. 검사와 그 검사가 대신하는 주석은 같은 PR에서 함께 지운다.
네 PR은 순서대로 머지하고, 각 PR은 앞 PR이 머지된 `dev`에서 분기한다. 모든 PR 본문은 `Refs #187`이다(#187에는 fe·worker가 남는다).

### PR 1 — 검사 추가 (테스트만)

분류표와 이 spec·plan을 함께 싣는다. 제품 코드는 바꾸지 않고, 검사가 대신하는 주석 문장만 지운다.

e2e·단위:
- 렌즈 dismiss(`POST /lenses/:id/dismiss`) e2e — be 테스트가 0건이다(g4 B6).
- live: 안전 정수 밖 헤더 400, stop의 잘못된 `X-Capture-Elapsed`가 200(g1 B4·5). capture_gap이 있던 라이브를 stop으로 끝낸 뒤
  `capture_error`가 남는다(g3 B2).
- meetings: 마이크로초만 다른 두 회의를 `limit=1`로 순회(g3 B3), recording 상태 회의의 PATCH `folder_id`(g3 B4).
- speakers: provisional 화자 `PUT /me`(g3 B5), process_meeting 진행 중 merge 409(g3 B6).
- shares: 배경 철회 실패 로그가 오류 이름·행 id만 싣는다(g2 B3).
- env: `maxUploadBytes()`를 `DATABASE_URL` 없이 부른다(g2 B5).
- notes: `be/test/notes.e2e-spec.ts`가 자기 파서 대신 `configureHttp`로 앱을 만든다(g2 B6).
- models-view: 읽을 수 없는 `updatedAt`은 받는 중이 아니다(g4 B4).
- presets: PRESETS 정의 스냅샷과 revision을 쌍으로 고정(g4 B3).

구조·대조(`be/test/structure.spec.ts`):
- live 경로(`be/src/live/**`와 `storage/live-audio.service.ts`)가 `StorageService.save()`를 부르지 않는다(g1 B6).
- `expireDue`의 호출처는 스위퍼 하나(g2 B2).
- `app_setting`을 쓰는 SQL(INSERT·UPDATE·DELETE)이 `settings/settings.repository.ts`에만 있다(g2 B4, g4 B2의 절반 — key를 파라미터로
  넘기는 호출은 PR 2의 타입이 막는다. 둘이 모여야 규칙이 막히므로 해당 주석은 PR 2에서 지운다).
- `integrations/`에 클라이언트 설정 파일 직접 쓰기(`writeFile`)가 없다(g4 B5).
- 공유 최장 기간: SQL의 `interval '30 days'`가 contracts `SHARE_DURATION_DAYS` 최댓값과 같다(g2 B1).
- provisional GC 술어: worker `db/meetings.py`와 API `speakers.repository.ts list()`의 술어 대조(g3 B7).
- fe 사본 대조: 청크 크기 ↔ fe `pcm-convert.ts`의 `CHUNK_SAMPLES * 2`(fe는 식이라 계산해서 맞댄다, g1 B1).
  capture 실패 코드는 같은 집합이 아니다 — be는 브라우저 코드 5개, fe `CaptureErrorCode`는 8개다. "be 브라우저 코드 ⊆ fe,
  fe − be = 서버가 쓰는 3개(`capture_gap`·`preview_worker_lost`·`producer_abandoned`)"로 대조한다(g1 B3).
- PR 1은 제품 코드를 바꾸지 않으므로 export되지 않은 be 값(`CAPTURE_FAILURES`, `PRESETS`)은 import하지 않는다. 소스에서 리터럴을
  읽어 대조하거나 공개 함수 출력(`resolvePreset`)의 스냅샷으로 대신한다. §4.1의 "export를 import"는 export된 값에만 적용한다.

### PR 2 — 타입·작은 C (코드 변경, 동작 동일)

- §4.3의 PR 2 행 전부.
- 타입으로 옮긴다: `meeting_status` 상태 union(g3 B1 — 타입만으로는 마이그레이션 CHECK에 상태를 더해도 tsc가 실패하지 않아
  §4.2 확인이 안 된다. `processStage`에 never 검사를 함께 넣고, 그래도 위반을 못 잡으면 A로 다시 분류한다), `SettingsRepository.putValue`의 key를 `typeof PROCESSING_KEY`로 좁힘(g2 B4·g4 B2의 나머지 절반 —
  PR 1 구조 테스트와 **둘 다 둔다**, 사용자 결정), `MAX_PCM_BYTES`를 식으로(g1 B2, 테스트 사본은 export를 import).
- `search.repository.ts` 파라미터 번호를 push하며 돌려주는 헬퍼(g3 B8) — 번호표 주석 4곳을 없앤다.
- `settings/presets.ts`가 `WHISPER_MODELS`를 contracts에서 직접 가져와 presets ↔ job-payload 순환을 없앤다(g4 B1).
- 위 변경을 하다 결함이 드러나면 고치지 않고 이슈로 보낸다.

### PR 3·4 — 정리 (주석만)

- PR 3: g1·g2 범위(live, storage, shares, system, access, common, config, http, database, health, 루트).
- PR 4: g3·g4 범위(meetings, jobs, speakers, search, saved-utterances, folders, notes, tags, lenses, models, integrations,
  contracts, settings, summary).
- §4.3의 #219·#215 행 주석을 이슈 번호로 바꾼다(디렉터리에 따라 PR 3 또는 4).
- 분류표 밖이거나 PR 1·2에 배정되지 않은 반쯤 강제된 규칙은 §4.4대로 처리한다(테스트만으로 지킬 수 있으면 별도 커밋): g1 `live.service.ts:367-370`의
  stop 경로 "브라우저 사유를 덮지 않는다"(`g1.md:105`), g3 경계 후보 `jobs/worker-identity.ts` 접두사 사본·`meetings.repository.ts:325-330`
  워커 UPDATE 대조, g2 B 후보 `share-snapshot.ts:24` ↔ fe `mappers.ts`.
- 커밋을 셋으로 나눈다: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`.
- `@ApiOperation` 설명 중 낡은 것도 고친다 — `meetings.controller.ts` cancel(녹음 중 live_session도 닫는다, #212),
  목록 페이지 응답 조건(`limit`·`cursor`만).
- 끊어진 참조(`task-N-report.md`, 브리프 Step, "db-schema notes")는 grep으로 한 번에 훑고 분류표에 없던 것도 고친다.
- §4.6의 B✓ 확인을 한다.

## 6. 검증

PR마다:
- `pnpm --filter damwha-be exec tsc --noEmit -p tsconfig.build.json`, `pnpm --filter damwha-be run test`(Docker 필요). 테스트 수가 0이 아닌지 본다.
  live 두 suite(`live-crash`·`live-audio`)는 간헐 실패 이력이 있다 — 실패하면 단독 재실행 결과를 함께 적는다.
- PR 1·2: §4.2의 위반 확인 기록. PR 3·4: §4.6의 B✓ 변이 표본 기록.
- codex 리뷰: PR 1·2는 "동작이 바뀌었는가 / 검사에 구멍이 있는가", PR 3·4는 "지운 주석 중 D였던 것".

마지막 PR 뒤:
- 루트 `pnpm build`·`pnpm test`. 대조 테스트가 fe·worker 파일을 읽으므로 `pnpm fe test`·`pnpm worker:test`도 돌린다.
- 적용 전후 비율을 같은 방식으로 재서 결과 보고서에 남긴다:
  `find be/src -name '*.ts' | xargs grep -hcE '^\s*(//|/\*|\*)' | paste -sd+ - | bc`(분자),
  `find be/src -name '*.ts' | xargs cat | wc -l`(분모). 적용 전 기준은 `e0fddf45`에서 같은 명령으로 잰 값이다.

## 7. 완료 조건

- [ ] PR 1~4가 `dev`에 머지됐다.
- [ ] 분류표의 B 행마다 검사가 있거나, 없는 이유(D 재분류 근거 또는 이슈 번호)가 결과 보고서에 있다.
- [ ] 추가한 검사마다 위반 확인 기록이 PR 본문에 있다.
- [ ] §4.3의 C가 고쳐졌거나 해당 주석이 #219·#215를 가리킨다.
- [ ] A·B✓·D⚠ 처리 후 be tsc·test, 루트 build·test, fe test, worker:test가 통과한다.
- [ ] 결과 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-be-comment-cleanup-results.md`에 적용 전후 비율과 분류별 처리 결과가 있다.

## 8. 빌더에게 남기는 것

- `structure.spec.ts`의 헬퍼 모양(소스 읽기, 리터럴 뽑기)과 정규식의 엄격함. 단 "못 찾으면 실패"는 지킨다.
- PR 1의 e2e를 기존 spec 파일에 더할지 새 파일로 낼지 — 기존 describe 옆이 기본이다.
- 분류표의 블록 판정이 틀렸다고 보면 그 자리에서 다시 분류하고 PR 본문에 적는다.
