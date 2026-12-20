# #187 소형 패키지(cli·share·packages·site) 주석 정리 — 결과

- 작성일: 2026-12-18
- 스펙: [`specs/2026-12-18-issue-187-small-comment-cleanup-design.md`](../specs/2026-12-18-issue-187-small-comment-cleanup-design.md)
- 계획: [`plans/2026-12-18-issue-187-small-comment-cleanup.md`](../plans/2026-12-18-issue-187-small-comment-cleanup.md)
- 점검 기록: [`reports/2026-12-18-issue-187-small-audit/`](2026-12-18-issue-187-small-audit/) (기준 커밋 `4de64b7e`)
- 이슈: #187. 함께 연 이슈는 다음과 같다.
  - #245: cli 결함(전사 `text` null, 일부 오류 영어, untrusted 확인 문장의 도메인·길이, url+다른 키 elicitation에서 `complete_lens` 노출).
  - #246: share 결함(일일 상한이 UTC 자정 근처에서 새 날 카운터를 비움, 교체 롤백 실패를 삼킴).
  - #247: 소형 패키지의 우회·죽은 코드. PR 2 시작 전에 `cli/build.mjs` 전체 치환 항목을 코멘트로 더했다.

## 1. PR

| PR | 범위 | 병합 커밋 |
|---|---|---|
| #248 | 검사 추가와 동작이 같은 코드 이전. `SHARE_ID_RE`를 `SHARE_DURATION_DAYS`에서 만들고, be 메모 상한을 `SHARE_LIMITS.noteChars`에서 가져온다. 테스트가 대신하게 된 규칙 문장만 지웠다 | `19cc7ef9` |
| #249 | 정리(주석만). A 삭제, B✓ 삭제, 낡은 D 수정과 결함·우회 자리 이슈 번호, codex 1·2차 반영. 테스트만 담은 커밋 둘 | `a5b245c8` |

둘 다 `dev`로 나갔고, #248 머지 뒤 #249를 시작했다(스펙 §5). 둘 다 CI 4개 잡이 green일 때 사용자 지시로 병합했다.

## 2. 주석 비율

측정: `python3 docs/superpowers/reports/2026-12-18-issue-187-small-audit/measure-small.py 4de64b7e 19cc7ef9 a5b245c8` (점검 보고와 같은 스크립트, 테스트 제외).

| 패키지 | 적용 전 `4de64b7e` | #248 뒤 `19cc7ef9` | #249 뒤 `a5b245c8` |
|---|---|---|---|
| cli (23 files) | 147 / 1,881 (7.8%) | 146 / 1,880 (7.8%) | 118 / 1,850 (6.4%) |
| packages/contracts (1) | 63 / 141 (44.7%) | 62 / 140 (44.3%) | 55 / 133 (41.4%) |
| packages/share-format (6) | 40 / 300 (13.3%) | 40 / 300 (13.3%) | 36 / 296 (12.2%) |
| packages/share-view (8) | 13 / 278 (4.7%) | 7 / 272 (2.6%) | 6 / 271 (2.2%) |
| share (17) | 94 / 847 (11.1%) | 94 / 847 (11.1%) | 82 / 835 (9.8%) |
| site (32) | 42 / 1,384 (3.0%) | 42 / 1,384 (3.0%) | 43 / 1,385 (3.1%) |
| **합계 (87)** | **399 / 4,831 (8.3%)** | **391 / 4,823 (8.1%)** | **340 / 4,770 (7.1%)** |

- 주석이 59줄 줄었다. 적용 전 값은 점검 보고의 399 / 4,831과 같다.
- 스펙에는 비율 목표가 없다. 다른 모듈보다 줄어든 폭이 작은데, 소형 패키지 주석은 대부분 D(외부 제약, spec 정책, 보안 경계의 이유)였다. codex 두 차례 리뷰가 지운 이유 문장을 되살린 것도 반영돼 있다.
- site는 한 줄 늘었다. `release.ts`의 빌드 가용성 정책 문장을 되살리면서 두 줄로 나눴다.

## 3. 분류별 처리

| 분류 | 처리 | 어디서 |
|---|---|---|
| B → 검사 | 분류표 B 14행과 부가 B 후보 전부(§4 표) | #248 |
| C 수정 | `SHARE_ID_RE` 파생(동작 같음, 테스트 먼저 통과) | #248 |
| A 삭제 | 이름·코드를 되풀이하는 주석(20파일) | #249 커밋 `6aad1d28` |
| B✓ 삭제 | 테스트·타입이 이미 지키는 규칙 문장(27파일). 이유는 남겼다. 변이 표본 24개 | #249 `831b210c` |
| D⚠ 수정 | 낡은 주석을 지금 코드에 맞춤(31파일). 끊어진 참조(`Task 4`, `workerd`, 이름 없는 `spec §`)를 spec 이름으로. `share/viewer/vite.config.ts`의 "CSP가 inline 폴리필을 막는다"는 틀린 주장이라 지웠다(Vite 8.1.0은 폴리필을 진입 JS에 넣는다. 빌드와 codex가 각각 확인) | #249 `e7bd4870` |
| C → 이슈 | 결함 자리는 "그래야 하지만 지금은 아니다(이슈 245/246)"로, 우회 자리는 정당화를 줄이고 "이슈 247"을 달았다(§5) | #249 |
| D 복원 | codex 1차 must-fix 7·결함 과장 2·사실 오류 2·nit 2, 2차 must-fix 4·should-fix 5·nit 3을 원문과 코드로 확인한 뒤 반영 | #249 `a80b7998`·`b43e84d4` |

**B✓ 변이 표본**(스펙 §4.5: 파일마다 하나 이상, 20개 이상): 24개. 23개는 처음부터 지목된 테스트가 실패했다. v1(SafeLink의 http(s) 검사 삭제)은 react-markdown 기본 URL 변환이 `javascript:`를 비워 통과했다. 테스트 전용 커밋 `1c8a6b13`(mailto·상대 경로)를 더한 뒤 실패했다. codex 2차가 지적한 https만 살리는 변이(v3)도 `60e867f7`(`http://` 양성 사례)로 실패를 확인했다. 표는 #249 본문에 있다.

## 4. B 행별 처리

| # | 위치(4de64b7e) | 규칙 | 처리 |
|---|---|---|---|
| 1 | `cli/src/api-types.ts:1` | be 응답 최소 필드 | #247(타입 공유) |
| 2 | `cli/src/run.ts:168`, `mcp/server.ts:28-31` | stdout은 MCP 프레임 전용 | `cli/test/mcp-stdio.test.ts`(번들 실행 + AST 가드) |
| 3·4 | `cli/src/commands/meetings.ts:5`, `mcp/tools.ts:233` | limit을 항상 보낸다 | `commands.test.ts`·`mcp-tools.test.ts` 실제 URL. 호환 이유는 #247 자리 |
| 5 | `cli/src/commands/upload.ts:26` | 모델 조회 실패는 업로드를 막지 않는다 | `commands.test.ts` |
| 6 | `packages/contracts/src/index.ts:13-15` | 의존성 없음 | `contracts/test/no-deps.test.cjs`(의존성 0, 모듈 참조 0, exports 경로) |
| 7 | `packages/contracts/src/index.ts:138` | 동의 문구를 바꾸면 버전을 올린다 | fe `consent-version.test.ts` |
| 8 | `site/src/styles/site.css:7` | `@theme` 값은 fe 토큰 | `sync-from-fe.test.mjs` |
| 9 | `site/src/components/CliDocs.astro:2` | 문구는 i18n에만 | `site/scripts/copy-literals.test.mjs`(리터럴 가드. 다른 사전 네임스페이스 문구는 못 막는다) |
| 10 | `share/src/app.ts:75` | 같은 id 동시 POST는 하나만 | `app.test.ts` |
| 11 | `share/src/body.ts:1` | 읽으면서 상한 강제 | `app.test.ts` 스트림 |
| 12 | `packages/share-format/src/constants.ts:10` | noteChars = be 메모 상한 | 코드 이전(be가 import) + be `structure.spec.ts` CHECK 대조 |
| 13 | `packages/share-view/src/styles.css:1-7` | 색 = fe 토큰 | `share-document.test.tsx`(jsdom 색 파싱). 사본 이유는 #247 |
| 부가 | `cli/src/mcp/server.ts:16-17` | url 전용 클라이언트에 `complete_lens` 없음 | `mcp-complete-lens.test.ts`. url+다른 키는 #245 |
| 부가 | `cli/src/messages.ts:57-60` | 언어 파일 이름 = desktop | desktop `peers.test.ts` |
| 부가 | `cli/build.mjs:20-22` | 번들에 `/.pnpm/` 없음 | B✓ `desktop/scripts/check-bundle.mjs:161-190` |
| 부가 | `packages/contracts/src/index.ts:79` | gpu→mlx = worker | worker `test_structure.py`(빌더 실제 호출) |
| 부가 | `site/scripts/sync-from-fe.mjs:9` | 추출 정규식 = fe 테스트 | `sync-from-fe.test.mjs` |
| 부가 | `site/scripts/record-utterance-jump.mjs:42` | 데모 투어 키 사본 | B✓ 런타임 가드 `:54` |
| 부가 | `site/scripts/make-og.mjs:13-16` | TITLES = hero.title | `og-titles.test.mjs` |
| 부가 | `packages/share-format/src/constants.ts:28` | id 정규식 = 기간 목록 | 코드 이전(#248) |

검사가 일부만 지키는 것(#248 본문 "일부만 지키는 것" 절): contracts "순수 함수만"(`Date.now()` 같은 비순수 코드는 못 막음), MCP "진단은 stderr로"(stdout 오염만 막음), `SHARE_CONSENT_VERSION` 옛 행 불변(리뷰 규칙), CliDocs 사전 출처.

## 5. C 처리 (스펙 §4.3)

| 위치 | 처리 |
|---|---|
| `packages/share-format/src/constants.ts:28` `SHARE_ID_RE` | #248에서 `SHARE_DURATION_DAYS`로 파생. `shareIdDays`는 그대로. 캐스트는 `이슈 247` |
| `site/scripts/record-utterance-jump.mjs:3-4` | 앵커 대기로 고치고 남은 고정 대기는 `이슈 247` |
| `cli/src/connection.ts` 헬스 3초, `mcp/tools.ts` 확인 창 10분, `site/scripts/make-og.mjs` data URI | D 재분류, 이유를 남김 |
| `cli/build.mjs` pnpm 경로 치환 | 주석을 "생성 JS 전체에 닿는다"로 고치고 #247 코멘트 |
| #247 목록(타입 사본·캐스트, `ps` argv 추정, SIGINT 경쟁, MIME 매핑, limit, 생성 중 409, 삭제만 직렬화, 색 사본, 언어 헬퍼, GitHub API, 고정 대기, 이중 알림, stdin shim, `--` 제거) | 정당화 문구를 줄이고 `이슈 247`. 외부 제약 설명은 남김 |
| 죽은 `folder_name` 분기(`cli/src/mcp/tools.ts`) | 지우지 않고 "be 목록 행에는 없어 지금 죽어 있다(이슈 247)" |
| #245·#246 결함 자리 | 문구를 이슈 본문과 대조. codex가 짚은 과장 둘(교체 롤백 "닫히는 쪽", complete_lens 등록 조건)은 지금 예외를 적음 |

이슈 번호가 붙은 자리(`a5b245c8`): 이슈 245 6곳(cli), 이슈 246 3곳(share), 이슈 247 22곳(cli 12, share 4, packages 3, site 3).

## 6. 검증

`dev` `a5b245c8`, 2026-12-18.

| 명령 | 결과 |
|---|---|
| 루트 `pnpm build` | 통과 |
| 루트 `pnpm lint` | 통과 |
| 루트 `pnpm test` | 통과 |
| `uv run --directory be/worker pytest tests/test_structure.py tests/test_model_specs.py` | 통과 |
| `env CI=1 pnpm --filter damwha-site run check` | 통과 |

#249 각 반영 뒤(worktree, 리뷰 반영 포함): `pnpm cli build`·`lint`·vitest, contracts·share-format test, `pnpm --filter damwha-share run typecheck`·`pnpm share:test`, share-view typecheck·vitest, site vitest·`check`, be jest(`structure`·`cli-upload-contract`), desktop vitest(`peers`·`locale`), worker 두 파일, fe `src/features/share` 전부 통과. #248 검증은 PR 본문과 장부에 있다.

## 7. 완료 조건 (스펙 §7)

| 조건 | 판정 | 근거 |
|---|---|---|
| PR 1·2가 `dev`에 머지됐다 | 충족 | §1 |
| 분류표 B 행마다 검사·코드 이전이 있거나 없는 이유가 있다 | 충족 | §4. 검사 없는 것은 #247(타입 공유)과 기존 B✓ 둘 |
| 추가한 검사마다 위반 확인 기록이 PR 본문에 있다 | 충족 | #248 "위반 확인" 표, #249 B✓ 변이 표 |
| §4.3의 C가 고쳐졌거나, D 재분류, 또는 이슈 번호 | 충족 | §5 |
| A·B✓·D⚠ 처리 뒤 패키지 검증·상대 테스트·루트 build·test·lint 통과 | 충족 | §6 |
| 결과 보고서에 적용 전후 비율과 분류별 처리 | 충족 | §2·§3 |
| #187에 적용 결과 코멘트 | 충족 | 이 보고서와 함께 올린다 |

## 8. 판정

장부의 판정을 줄였다.

- notes.e2e 첫 실행 404는 supertest 루프백 포트 충돌. 단독 재실행 3/3 통과.
- 낡은 head 경합(요청 A가 head를 마친 뒤 멈춘 사이 B가 저장하면 A가 덮어씀)은 재현했다. be는 공유마다 새 id를 한 번만 올려 지금은 닿지 않는다. 이슈 대신 `share/src/app.ts` 주석에 전제를 적었다.
- cli stdio 테스트는 beforeAll에서 번들을 새로 만든다. 옛 번들로 초록불이 나는 것을 막는다(처음엔 CI 순서로 충분하다고 봤다가 뒤집음).
- 검사를 조였다가 PR 리뷰에서 정상 수정까지 막는 오탐이 드러나 되돌린 것: worker STT 대조(AST 모양 → 빌더 실제 호출), cli stdout 가드(stdout 참조만), share-view 색 판정(jsdom 파싱), be 메모 CHECK(body_md를 만지는 마지막 마이그레이션).
- Vite 설정의 CSP 이유는 되살리지 않았다. 폴리필은 진입 JS에 묶여 CSP가 이 설정의 이유가 아니고, 확인된 다른 이유가 없다.
- #249 커밋 분류 두 줄(contracts STT 백엔드 문장이 A 커밋, `config.ts` 이슈 표기가 B✓ 커밋)은 push한 이력을 다시 쓰지 않았다. 최종 diff는 같다.

## 9. 남은 일

- #245·#246: 결함 수정.
- #247: 우회·죽은 코드 정리.
- `share-format/src/envelope.ts:32` "gzip 해제는 상한을 넘는 순간 멈춘다": 지금 테스트는 끝까지 푼 뒤 검사해도 통과한다. 조기 중단을 보는 테스트 후보.
- `cli/vitest.config.ts`의 버전 주입: 빌드된 CLI 버전과 desktop 버전이 같은지는 패키징 검사도 형식만 본다.
- 장부의 deferred minor 넷: stdio 테스트가 stderr를 버려 시작 실패가 10초 타임아웃으로 보임, 파일 수 하한·`readFile(join(...))` 철자 고정·`new Function`, stdout 가드가 `process.stdout.isTTY` 같은 읽기 전용 참조도 막음, share 동시 생성 테스트가 head 전 종료 시 장벽 대기로 타임아웃.

이것으로 #187의 모든 범위(desktop/src, be/src, be/worker, fe/src, 소형 패키지)가 끝났다.
