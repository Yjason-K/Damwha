# #187 be 주석 정리 — 결과

- 작성일: 2026-12-16
- 스펙: [`specs/2026-12-16-issue-187-be-comment-cleanup-design.md`](../specs/2026-12-16-issue-187-be-comment-cleanup-design.md)
- 계획: [`plans/2026-12-16-issue-187-be-comment-cleanup.md`](../plans/2026-12-16-issue-187-be-comment-cleanup.md)
- 점검 기록: [`reports/2026-12-16-issue-187-be-audit/`](2026-12-16-issue-187-be-audit/) (기준 커밋 `e0fddf45`)
- 이슈: #187 · 갈라 낸 이슈 #219(C·주석이 맞고 코드가 틀린 것·죽은 코드), #215(024 레거시 분기), #222(로컬 e2e 포트 충돌)

## 1. PR

| PR | 범위 | 병합 커밋 |
|---|---|---|
| #220 | 주석 규칙을 테스트로 옮기고(구조·대조 테스트 `be/test/structure.spec.ts`, e2e·단위), 그 규칙 문장을 지운다 | `94906f3b` |
| #221 | 주석이 설명하던 우회·규칙을 코드와 타입으로: `DiskFullFilter` `useClass`, `DEMO_READ_ONLY` DI 토큰, search 파라미터 헬퍼, 도달 불가 COALESCE, model-catalog 재수출층, `putValue` key 타입, `MAX_PCM_BYTES` 식, `meeting_status` union, `WHISPER_*`·`STT_LANGUAGE` env 제거(사용자 결정) | `ad9c5f83` |
| #223 | 정리 g1·g2 — live·storage·shares·system·access·common·http | `dc0b6c6b` |
| #224 | 정리 g3·g4 — meetings·jobs·speakers·search·lenses·models·integrations·contracts·settings·summary | `1ef79ce4` |

모두 `dev`로 나갔고, 앞 PR이 병합된 뒤 다음 PR을 시작했다(스펙 §5). 넷 다 CI 4개 잡 green으로 병합했다.

## 2. 주석 비율 (스펙 §6 명령, `be/src`의 `.ts`)

| 시점 | 주석 줄 / 전체 줄 | 비율 |
|---|---|---|
| 적용 전 `e0fddf45` | 1,377 / 10,206 | 13.49% |
| #220 뒤 `94906f3b` | 1,368 / 10,197 | 13.42% |
| #221 뒤 `ad9c5f83` | 1,318 / 10,148 | 12.99% |
| #223 뒤 `dc0b6c6b` | 1,259 / 10,089 | 12.48% |
| #224 뒤 `1ef79ce4` | 1,192 / 10,021 | 11.90% |

주석 185줄이 줄었다. 비율 목표는 스펙에 없다. 남은 주석의 대부분은 D(사고 이력·외부 제약·실측·설계 정책)이고, 규칙과 이유가 한 문장에 섞인 B✓ 행도 D로 남겼다(§3).

## 3. 분류별 처리

| 분류 | 처리 | 어디서 |
|---|---|---|
| A 삭제 | 코드를 되풀이하는 주석, `(D2)`·`(D2 최종 리뷰)` 같은 꼬리표. 빈 `catch`의 표시(`fall through`·`already gone`), 이미 적용된 마이그레이션 004의 주석, 단계 목록의 번호 줄은 남겼다 | #223, #224 |
| B → 검사 | 26행 전부 — §4 표 | #220, #221, #224 |
| B✓ 삭제 | 테스트가 이미 지키는 순수 규칙 문장만 지웠다. 규칙과 이유(deadlock 순서, 사고 이력, 왜 X가 아닌가)가 한 문장에 섞인 행은 규칙만 떼면 이유의 주어가 사라져 D로 남겼다(g3·g4 135행 중 약 25문장 삭제). 변이 표본 #223 23건 + #224 22건 | #223, #224 |
| C 수정 | 스펙 §4.3 PR 2 행 전부. 단 `CAPABILITIES_*` env 경로는 지우지 않았다 — `.github/workflows/ci.yml:40-41`이 넣고 있어 "레포 안 설정 0건"이라는 스펙 전제가 틀렸다. 낡은 주석과 `be/CLAUDE.md`만 고쳤다 | #221 |
| C → 이슈 | 화자 삭제·병합 차단, 렌즈·요약 run 언어 재사용, 공유 재시도 30초 여유, 커서 날짜의 22xxx 처리 → #219. 024 레거시 분기 6곳 + `last_input_at IS NULL` → #215. 해당 주석이 이슈 번호를 가리킨다 | #223, #224, 이 PR |
| D⚠ 수정 | 지금 코드와 어긋난 설명(cancel이 녹음 중 세션도 닫는다, 목록 페이지 응답 조건, `markFailed`의 워커 함수 이름, 라이브 `source`, 렌즈 `dismissed` 등), 끊어진 참조(`Task 6`, `db-schema notes`, `task-5-report.md`, `브리프 Step 5`, `review Critical 1`). 이미 적용된 마이그레이션 파일의 D⚠는 고치지 않았다 | #223, #224 |
| 주석이 맞고 코드가 틀린 것 | 주석은 두고 #219에 올렸다. 이번에 더한 항목: 라이브 `source: 'mic'` 죽은 값, `mergeAiExtraction`은 테스트만 부름 | #219 |

정리 PR은 codex 리뷰가 "지운 주석 중 D였던 것"을 짚을 때마다 되살렸다 — #223 7건(+D⚠ 4곳 정정), #224 6건(+설명 2곳 정정).

## 4. B 행별 처리

| 행 | 규칙 | 처리 |
|---|---|---|
| g1 B1 `live/live.service.ts:21` | 청크 크기 = fe `CHUNK_SAMPLES * 2` | 대조 테스트(structure.spec) |
| g1 B2 `:26` | `MAX_PCM_BYTES` = 16k × 2 × 4h | 식으로 바꿈(#221). 테스트 사본은 import하지 않았다 — 그 테스트는 구현이 아니라 와이어 계약을 본다(원장 Ruling) |
| g1 B3 `:30-31` | capture 코드 ⊆ fe `CaptureErrorCode` | 대조 테스트 |
| g1 B4 `:98-99` | 안전 정수 밖 offset 헤더 400 | e2e |
| g1 B5 `:314-316` | stop의 잘못된 `X-Capture-Elapsed`는 200 | e2e |
| g1 B6 `storage/live-audio.service.ts:26-27` | live 경로에 `StorageService.save()` 금지 | 구조 테스트 |
| g2 B1 `shares/shares.repository.ts:178` | `interval '30 days'` = 공유 최장 기간 | 대조 테스트 |
| g2 B2 `:167` | `expireDue`는 스위퍼만 부른다 | 구조 테스트(호출 1곳) |
| g2 B3 `shares.service.ts:260-262` | 배경 철회 실패 로그에 오류 이름·행 id만 | e2e |
| g2 B4 `system/model-readiness.ts:3-6` | API는 worker 쪽 `app_setting` 키를 쓰지 않는다 | `putValue` key 타입(tsc) + SQL 위치 구조 테스트 |
| g2 B5 `config/env.ts:95-97` | `maxUploadBytes()`는 `loadEnv()`를 부르지 않는다 | 단위 테스트 |
| g2 B6 `http/configure-http.ts:23-24` | 메모 10만 자 때문에 JSON 1mb | notes e2e가 `configureHttp`로 앱을 만든다 |
| g3 B1 `meetings/meeting-stages.ts:5` | `meeting_status` 값 목록 | union 타입 + `never` 검사 + 마이그레이션 CHECK 대조(#221) |
| g3 B2 `meetings.repository.ts:16-17`, `:325-330` | stop이 `capture_error`를 건드리지 않는다 | e2e(#220) + worker `finalize_live_session`과 SET 대조(#224) |
| g3 B3 `:164-166` | 커서가 마이크로초를 보존한다 | e2e |
| g3 B4 `meetings.service.ts:224` | 녹음 중 회의도 폴더를 옮길 수 있다 | e2e |
| g3 B5 `speakers/speakers.service.ts:65` | provisional도 '나'가 될 수 있다 | 기존 테스트가 이미 지킴 — B✓로 재분류(원장 Ruling) |
| g3 B6 `:77-79` | 처리 중 병합 409 | e2e |
| g3 B7 `speakers.repository.ts:72-76` | provisional GC 술어가 worker와 같다 | 대조 테스트 |
| g3 B8 `search/search.repository.ts:27-29` | 파라미터 번호표 | `params()` 헬퍼로 바꿔 번호표 주석을 없앰(#221) |
| g4 B1 `contracts/job-payload.schema.ts:6-7` | presets ↔ job-payload 순환은 type-only로만 | `presets.ts`가 `WHISPER_MODELS`를 `@damwha/contracts`에서 가져와 순환이 없어짐(#221) |
| g4 B2 `models/models.service.ts:14-16` | `app_setting` 읽기 전용 | g2 B4와 같은 타입 |
| g4 B3 `settings/presets.ts:5` | 정의를 바꾸면 revision을 올린다 | 정의 스냅샷과 revision을 쌍으로 고정 |
| g4 B4 `models/models-view.ts:87` | 읽을 수 없는 시각은 받는 중이 아니다 | 단위 테스트 |
| g4 B5 `integrations/clients.ts:11` | 설정 파일을 직접 쓰지 않는다 | 구조 테스트 |
| g4 B6 `lenses/lenses.repository.ts:213-214` | dismiss 동작 | e2e(be 테스트 0건이던 것) |

이슈로 뗀 B는 없다. 정리 PR에서 새로 찾아 테스트를 더한 B: be↔desktop worker 신분 접두사, multer 임시 파일 삭제, 공유 교체 철회 DELETE 수, fe `identityKey` 대조(#223·#224).

## 5. 완료 조건 (스펙 §7)

| 조건 | 판정 | 근거 |
|---|---|---|
| PR 1~4가 `dev`에 머지됐다 | 충족 | §1 |
| 분류표의 B 행마다 검사가 있거나, 없는 이유가 결과 보고서에 있다 | 충족 | §4. 26행 모두 검사가 있다(g3 B5는 기존 테스트) |
| 추가한 검사마다 위반 확인 기록이 PR 본문에 있다 | 충족 | #220·#221 "위반 확인", #223·#224 변이 표본 표 |
| §4.3의 C가 고쳐졌거나 해당 주석이 #219·#215를 가리킨다 | 충족 | §3. `CAPABILITIES_*`는 지우지 않은 이유를 #221 본문에. 커서 날짜는 #224에서 #219에 넣지 않기로 했다가 스펙 §4.3과 어긋나 이 PR에서 #219 항목과 주석 표시를 더했다 |
| A·B✓·D⚠ 처리 후 be tsc·test, 루트 build·test, fe test, worker:test가 통과한다 | 충족 | §6 |
| 결과 보고서에 적용 전후 비율과 분류별 처리 결과가 있다 | 충족 | §2·§3·§4 |

## 6. 검증 (`dev` `1ef79ce4`, 2026-12-16)

| 명령 | 결과 |
|---|---|
| `pnpm --filter damwha-be exec tsc --noEmit -p tsconfig.build.json` | 통과 (PR마다) |
| 루트 `pnpm build` | 통과 |
| 루트 `pnpm test` | be 90 suites 1217, desktop 1922, fe 1072, cli 124, share 84+10, site 30, share-view 11 — 전부 통과 |
| `pnpm fe test` | 106 files 1072 passed |
| `pnpm worker:test` | 1058 passed |

최종 리뷰 수정(§7) 뒤 다시: be 1217 passed, 루트 `pnpm build` 통과, `pnpm fe test` 1072 passed, tsc 통과.

로컬 be 전체 실행은 PR 작업 중 간헐 404·501을 냈다(매번 다른 suite, 단독 재실행은 통과). 원인은 supertest가 `::`에 연 포트가 다른 로컬 프로세스의 `127.0.0.1` 같은 포트와 겹치는 것으로, node로 재현했다(#222). 위 표의 루트 실행은 첫 시도에 통과했다.

## 7. 최종 리뷰

`e0fddf45..1ef79ce4` 전체를 처음 보는 리뷰어(Opus)가 읽었다. Critical·Important는 없었다. #223·#224에서 주석을 걷어낸 코드는 Swagger 설명 문자열 둘과 SQL `--` 주석 하나 말고는 같다는 것도 리뷰어가 따로 확인했다. Minor 6건 중 5건은 이 작업이 만든 결함이라 이 PR에서 고쳤다.

- `app.module.ts`: #221이 끊어 놓은 문장("이 앱의 유일한")을 마쳤다.
- `demo-read-only.guard.ts`·`common/id.ts`: 두 블록으로 갈라져 클래스·함수에 붙지 않던 JSDoc을 한 블록으로 합쳤다.
- `packages/contracts/src/index.ts`, fe `processing-settings-form.test.tsx`: #221이 없앤 env `STT_LANGUAGE`를 아직 말하던 주석을 고쳤다.
- `shares.service.ts`: B✓ 삭제 때 함께 빠진 이유("서버가 몰랐던 행(다른 주소 등)")를 되살렸다.
- `meetings.e2e-spec.ts` 임시 파일 테스트: 접두사 `dw-upload-`를 하드코딩해, 접두사가 바뀌면 아무것도 보지 않고 통과했다(접두사 변경 + 삭제 줄 제거 변이에서 PASS). `UPLOAD_TEMP_PREFIX`를 export해 테스트가 가져다 쓴다. 같은 변이가 이제 FAIL이다.

남긴 1건: `live.service.ts:415-419`의 헤더 설명은 "다시 처리할 때 고친다"와 "헤더만 틀린 채 남는다"가 순서대로 둘 다 맞다. 리뷰어도 정확하다고 봤다.

## 8. 남은 일

- #219: C의 근본 수정과 주석이 맞고 코드가 틀린 항목.
- #215: 024 레거시 분기.
- #222: 로컬 e2e 포트 충돌 — PR 작업 중 빈도가 높았다.
- 후속 후보(스펙 범위 밖):
  - be·fe가 따로 들고 있는 상수(청크 크기, capture 코드, `identityKey` 식)를 `@damwha/contracts`로 옮기기. 지금은 대조 테스트가 묶는다.
  - worker 로그 문구 `be/worker/damwha_worker/__main__.py`의 "CAPABILITIES_* env guess".
  - 이미 적용된 마이그레이션 파일의 낡은 주석(파일을 고칠 수 없어 남김).
  - env `WHISPER_MODEL` enum이 부분집합이던 문제는 #221에서 env 자체를 없애 닫혔다.
