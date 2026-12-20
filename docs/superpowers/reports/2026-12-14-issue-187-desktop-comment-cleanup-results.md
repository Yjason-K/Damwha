# #187 desktop 주석 정리 — 결과

- 작성일: 2026-12-15
- 스펙: [`specs/2026-12-14-issue-187-desktop-comment-cleanup-design.md`](../specs/2026-12-14-issue-187-desktop-comment-cleanup-design.md)
- 계획: [`plans/2026-12-14-issue-187-desktop-comment-cleanup.md`](../plans/2026-12-14-issue-187-desktop-comment-cleanup.md)
- 점검 기록: [`reports/2026-12-14-issue-187-desktop-audit/`](2026-12-14-issue-187-desktop-audit/README.md) (기준 커밋 `5294520a`)
- 이슈: #187 · 갈라 낸 이슈 #189(주석이 맞고 코드가 틀린 것), #192(C — 우회의 근본 수정)

## 1. PR

| PR | 범위 | 병합 커밋 |
|---|---|---|
| #190 | 구조 테스트(`desktop/tests/structure/`)로 옮긴 앱 구조 규칙, `require("electron")` 두 곳을 `forkFn` 주입으로 | `9f17d645` |
| #191 | 계약 테스트(`desktop/tests/contracts/`)로 옮긴 다른 패키지와의 리터럴, 상수 export·중복 상수 통합 | `81914e7b` |
| #193 | 테스트가 없던 동작 고정, 작은 C 셋 근본 수정, 중·대 C를 #192로 | `1b38e23c` |
| #194 | `services`·`config`·`process` 주석 정리(A / B✓ / 낡은 D 세 커밋) | `05d63b5c` |
| #195 | `app`·`windows`·`diagnostics`·`update`·`dev`·`i18n`·`main.ts` 주석 정리(같은 세 커밋) | `f3a47d95` |

모두 `dev`로 나갔고, 앞 PR이 병합된 뒤 다음 PR을 시작했다(스펙 §5). #193은 desktop CI가 macOS 러너 용량 부족으로
돌지 못한 채 사용자 판단으로 병합했다. 나머지 넷은 4개 잡이 모두 green이었다.

## 2. 주석 비율 (스펙 §6 명령, `desktop/src`의 테스트 아닌 `.ts`)

| 시점 | 주석 줄 / 전체 줄 | 비율 |
|---|---|---|
| 적용 전 `5294520a` | 4,810 / 16,557 | 29.05% |
| #190 뒤 | 4,789 / 16,532 | 28.97% |
| #191 뒤 | 4,787 / 16,536 | 28.95% |
| #193 뒤 | 4,749 / 16,515 | 28.76% |
| #194 뒤 | 4,581 / 16,346 | 28.03% |
| #195 뒤 `f3a47d95` | 4,295 / 16,054 | 26.75% |

주석 515줄이 줄었다. 비율 목표는 스펙에 없다 — 남긴 주석의 대부분은 D(외부 제약·사고 이력·실측)다.

## 3. 분류별 처리

점검표의 블록 수는 근사치다(점검 README "주의"). 아래는 실제로 처리한 결과다.

| 분류 | 처리 | 어디서 |
|---|---|---|
| A 삭제 | 주석 줄 −376 (#194 −123, #195 −253). 빈 `catch`의 이유와 방어적 설계의 이유는 A로 보지 않고 남겼다 | `1dbe070d`, `4a3d1348` |
| B → 검사 | 구조 테스트 4파일(경계·electron import·앱 불변식·소스 헬퍼), 계약 테스트 3파일(be/worker·fe·cli·빌드 설정 리터럴). 검사가 대신하게 된 규칙 문장을 지웠다 | #190, #191 |
| B → 테스트로 동작 고정 | `process-tree`의 `descendantsIn` 등 테스트가 없던 동작을 테스트로 고정하고 설명 주석을 줄였다 | #193 |
| B✓ 삭제 | 테스트가 이미 지키던 규칙 문장만 지웠다(#194 −180/+109, #195 −240/+133). 변이 표본 161건(#194 56, #195 105) 중 테스트가 못 잡은 6블록은 지우지 않고 남겼다 — 남은 B | `5e98caf3`, `6aef5ad4` |
| B → D 재분류 | 검사로 만들 수 없는 규칙(특정 창의 UX 동작, `main.ts` 배치 이유 12곳 등)은 D로 두었다 | #190, #194, #195 본문 |
| C 수정 | 작은 C 셋(예: `supervisor.orderOf`가 선언되지 않은 의존을 조용히 건너뛰지 않고 던진다)을 동작이 같다는 테스트를 먼저 통과시킨 뒤 고쳤다 | #193 |
| C → 이슈 | 중·대 C 9건 + `StopOutcome`·`LaunchResult` 판별 유니온 + `permissions` `mediaTypes` + 죽은 코드 5건 → #192(16항목). 해당 주석은 `#192`를 가리킨다 | #193 |
| D⚠ 수정 | #177 분리 뒤 위치가 바뀐 "main.ts의 X", 줄 번호 참조, 지금 동작과 어긋난 설명, 떠 있는 JSDoc(#194 +147/−126, #195 +164/−122). 죽은 코드는 지우지 않고 쓰는 곳이 없다고 적었다 | `5a7693b7`, `92cee181` |
| 주석이 맞고 코드가 틀린 것 | 주석은 그대로 두고 #189에 올렸다(18항목, 16~18은 #195 중에 더함) | #189 |

정리 PR(#194·#195)은 codex 리뷰가 "지운 주석 중 D였던 것"을 짚을 때마다 되살렸다 — #194 5건, #195 18건. 남긴 지적은
죽은 지시문(`eslint-disable`·`prettier-ignore`) 삭제를 되돌리라는 것 하나와, 이 작업 전부터 `QuitFlowDeps`에 붙어 있던
순서 JSDoc 하나다.

## 4. 남은 B

검사가 없어 주석으로만 지켜지는 규칙. 목록은 각 PR 본문의 "남은 B"에 있다.

- #194 본문: `supervisor`·`worker`·`worker-shutdown`·`worker-discovery`의 미강제 행, `config.ts`·`mask-db-url`·
  `ui-language-store`·`orphans` 등, 변이에서 PASS가 나와 되살린 3블록.
- #195 본문: g1~g5 묶음별 목록, 변이에서 PASS가 나와 되살린 3블록(`service-lifecycle` 종료 중 재시도 가드,
  `reap-on-start` 종료 회수 배선, `data-guard` 보류 중 prune).
- #190 본문: 셸 창의 `focusable:false`·`show()` 없음 — 특정 창의 UX라 구조 테스트로 옮기지 않았다.
- #191 본문: worker↔be 전용 계약(`worker_capabilities`·`model_inventory` 키)과 행동 계약(훅 인자·health 응답 등) —
  스펙 범위가 desktop 쪽 리터럴이라 뺐다.

이 항목들에는 이슈 번호가 없다(§5의 둘째 조건).

## 5. 완료 조건 (스펙 §7)

| 조건 | 판정 | 근거 |
|---|---|---|
| PR 1~5가 `dev`에 머지됐다 | 충족 | §1 |
| 점검 보고 세 건의 B 항목마다 검사가 있거나, 없는 이유(이슈 번호)가 결과 보고서에 있다 | **부분** | 검사로 옮긴 것은 §3, 남은 B는 §4와 PR 본문에 이유와 함께 있다. 다만 남은 B를 묶은 이슈가 없어 "이슈 번호"는 비어 있다 |
| 추가한 검사마다 위반 확인 기록이 PR 본문에 있다 | 충족 | #190·#191·#193 "위반 확인", #194·#195 변이 표본 표 |
| §4.3의 C가 고쳐졌거나 이슈 체크리스트에 있고, 해당 주석이 이슈 번호를 가리킨다 | 충족 | 작은 C 셋은 #193에서 수정, 나머지는 #192. 긴 D 설명이 섞인 자리는 정당화 문장에만 `#192`를 달았다 |
| A·B✓·D⚠ 처리 후 desktop lint·test, 루트 build·test·lint, worker:test가 통과한다 | 충족 | §6. 루트 `pnpm test`의 첫 실행에서 be e2e 1건이 한 번 실패했고 재현되지 않았다 |
| 결과 보고서에 적용 전후 비율과 분류별 처리 결과가 있다 | 충족 | 이 문서 §2·§3 |

## 6. 검증 (`dev` `f3a47d95`, 2026-12-15)

| 명령 | 결과 |
|---|---|
| `pnpm --filter damwha-desktop run lint` | 0 errors (#195 마지막 커밋 `c4943656`) |
| `pnpm --filter damwha-desktop run test` | 112 files, 1792 passed + 1 expected fail(#189-15를 `it.fails`로 고정) |
| `pnpm worker:test` | 1055 passed |
| 루트 `pnpm build` | 통과 |
| 루트 `pnpm lint` | 통과 (fe 경고 1건 — 기존 `react-hooks/exhaustive-deps`, 오류 0) |
| 루트 `pnpm test` | desktop 1792 + 1 expected fail, cli 124, site 30, share-view 11, fe·share 통과. be는 첫 실행에서 1175 중 1건 실패 — `speakers-management.e2e-spec.ts:371` `PUT /speakers/spk_999999/me`가 404 대신 501. 그 파일만 다시 돌리면 20/20, be 전체를 다시 돌리면 1175/1175 통과. #187은 be를 건드리지 않았다(`git diff 5294520a f3a47d95 -- be` 비어 있음) |

루트 명령의 첫 실행은 이 작업 트리에 `cli/node_modules`가 없어 cli 단계에서 셋 다 멈췄다. `pnpm install --frozen-lockfile` 뒤
다시 돌린 결과가 위 표다.

## 7. 남은 일

- #189: 주석이 맞고 코드가 틀린 18항목.
- #192: C의 근본 수정 16항목.
- 남은 B를 이슈로 묶을지 정해야 한다(§5 둘째 조건).
- 범위 밖이라 두었다: `tests/app/reap-on-quit.test.ts`의 describe가 아직 "main.ts stopServices()의 순서",
  `tests/app/window-flow.test.ts`의 "mirrors mayAutoRetry(null)". `desktop/CLAUDE.md` "디스크 부족"은 `causes.ts` 머리
  주석이 새 사본을 금한다고 하지만 그 문장은 `5294520a`에도 없다.
