## desktop 1 점검 보고 — `services`·`services/postgres`·`config`·`process`

기준 커밋 `5294520a`, 테스트 제외. 파일 43개 · 7,264줄 · 주석 2,308줄(**31%**).
분류 단위는 주석 블록(성격이 섞인 블록은 문장 단위로 나눔). 개수는 근사치다.

### 분류별 개수

| 분류 | 블록 | 주석 줄(약) | 처리 |
| --- | ---: | ---: | --- |
| A 코드 반복 | 151 | 195 | 삭제 |
| B 강제 가능(미강제) | 79 | 155 | 검사 추가 후 삭제 |
| B✓ 이미 테스트가 강제 | 307 | 1,060 | 규칙 문장만 삭제 — 대부분 "왜"(D)가 같은 블록에 섞여 있어 그 문장은 남긴다 |
| C 우회 정당화 | 5 (+경계 3) | 30 | 아래 목록 |
| D 표현 불가한 왜 | 165 | 555 | 유지 |
| D⚠ 낡은 D | 40 | 110 | 고침 |

가장 큰 덩어리는 **B✓**다. 테스트가 이미 지키는 규칙을 주석이 한 번 더 말하고 있다. 진짜로 "강제력 없는 규칙"(B)은 79개이고, 그중 무게 있는 것은 아래 다섯 묶음으로 모인다.

### B — 검사 후보 (묶음별)

desktop에는 eslint가 없다(`lint` = `tsc`). 그래서 후보는 타입·vitest·소스 구조 테스트다.

1. **런타임·패키지를 넘는 문자열 계약** — 양쪽이 각자 자기 리터럴만 테스트하고, 둘을 맞대는 검사는 없다. 한쪽만 바꾸면 조용히 깨진다.
   - `services/supervisor.ts:63-67` `EMBED_WRITER` ↔ `be/worker/damwha_worker/embed_service.py:29`
   - `services/worker.ts:14,16` ready·reconnect 정규식 ↔ `be/worker/damwha_worker/__main__.py`의 로그 줄
   - `config/config.ts:62-65` `APP_WORKER_PREFIX` ↔ `be/src/jobs/worker-identity.ts`
   - `process/orphans.ts:29` `RUN_ID_FLAG` ↔ `be/worker/damwha_worker/runtime_report.py`
   - `services/model-readiness.ts:16-27` `STALL_MS`·`MODEL_READINESS_KEY` ↔ fe `MODEL_STALL_MS`, worker `HF_STALL_SECONDS`(대소 관계), `db/core.py`
   - `services/api-file.ts:7-8` api.json 모양 ↔ `cli/src/connection.ts`
   - 후보: TS↔TS는 `@damwha/contracts`로 옮기고, TS↔Python은 상대 소스를 읽어 대조하는 구조 테스트 하나(`tests/contracts/cross-runtime.test.ts`).
2. **"electron을 값으로 import하지 않는다"** — 순수 모듈 약 10곳(`mic-watch`, `system-audio`, `runtime-paths`, `tool-runner`, `api-process`, `generation`, `layout`, `pidfile`, `model-readiness`, `migration-runner`)에 주석으로만 있다. 소스를 grep하는 구조 테스트 하나로 대신한다.
3. **import 경계** — `supervisor.ts:27-45`(감독자는 DB·`ps`를 모른다), `config.ts:192-194,237-239`(자식 env는 `childEnv`로만 만든다). import 허용 목록 테스트로 막는다.
4. **테스트 없는 순수 동작**
   - `process/process-tree.ts:44-45` `descendantPids`: root를 빼고, 부모가 자식보다 먼저 나온다(BFS 순서). 소비자 셋(own-listener, worker-discovery, orphans)이 여기에 기대는데 이 함수 자체는 테스트가 없다.
   - `services/api-process.ts` 런처 배선 다섯 가지: spawn 때 pid 갱신, error 뒤 exit, 리스너 예외, 늦은 onExit, kill 예외. pid 갱신이 회귀하면 packaged 앱이 매번 30초 타임아웃으로 죽는다.
5. **타입으로 옮길 것**
   - `services/worker-shutdown.ts:49-50`: `StopWorkerOptions.log`를 필수로 바꾼다.
   - `services/types.ts:96-140`: StopOutcome·LaunchResult를 판별 유니온으로 바꾼다.
   - `process/runtime-paths.ts:58`: `out/mac-arm64` ↔ `electron-builder.yml` 짝 테스트.

### C — 우회 정당화

| 위치 | 무엇 | 처리안 | 난이도 |
| --- | --- | --- | --- |
| `services/api-process.ts:10-16` | electron을 쓰는 자리에서 `require` + 죽은 `eslint-disable` | 기존 `forkFn` 주입점으로 호출자가 넘기게 하고 기본값 삭제 | 소 |
| `services/postgres/migration-runner.ts:19` | 죽은 `eslint-disable`, 지연 `require` | 지시문 삭제(소) / utilityProcess 주입(중) | 소~중 |
| `services/postgres/migration-gate.ts:151` | 백업 검증이 `pg_restore --list`에서 멈추고 "복원 리허설은 Phase 5". Phase 5 스펙에 리허설이 없어 약속 자체가 낡았다 | **이슈 분리** | 중~대 |
| `process/orphans.ts:342` (?) | SIGKILL 뒤 폴링 | macOS에서 자식 아닌 프로세스를 기다리는 표준 방법이라 D에 가깝다 | — |
| 경계(codex만 C로 봄) `worker-shutdown.ts:220-223` 회수 폴링, `worker-discovery.ts:102-114` ps 평탄 문자열 휴리스틱, `config-reload.ts:20-22` 파생 설정 재시작까지 동결 | 셋째는 제품 정책, 첫째는 OS 제약이라 D로 본다. 둘째만 진짜 후보(`KERN_PROCARGS2`로 실제 argv를 읽는 길이 있다) | 판단 필요 | 대 |

### D⚠ — 낡은 주석 (전부 코드로 대조함)

**사실이 틀린 것**
- `services/worker-shutdown.ts:66`: `unattended` 문구가 "화면에 닿지 않는다"고 적혀 있다. 지금은 `supervisor.ts:560` `holdUnstoppedChild`가 상태 창에 싣는다.
- `services/worker-shutdown.ts:47-49`: "logs.ts는 자식 stdout/stderr만 회전한다"고 적혀 있다. 지금은 supervisor.log도 돌린다(`diagnostics/logs.ts:46`).
- `services/worker-shutdown.ts:109-111`, `:342-345`: 두 번째 SIGTERM이면 "반드시 즉시" `os._exit`한다고 적혀 있다. 실제로는 자식이 있을 때만 그렇다(`__main__.py:417`).
- `services/worker-shutdown.ts:285-286`: 두 번째 신호가 `proc.kill()`을 한다고 적혀 있다. 지금 우선 경로는 그룹 `killpg`이고 `proc.kill()`은 폴백이다(`__main__.py:403-405`).
- `services/worker-shutdown.ts:310-311`: "SIGTERM을 받았으니 새 job을 집지 않는다"고 적혀 있다. peek와 spawn 사이에 경쟁 창이 있다(아래 "곁가지" 1).
- `services/worker-discovery.ts:115-117`: "2번을 3번보다 먼저 둬야 한다"는 근거가 틀렸다. `readsAsSupervisor`는 판독 셋을 다 시도하므로 순서가 결과를 바꾸지 않는다.
- `services/worker-discovery.ts:145-149`, `:177`: "지금은 root가 uv"라고 적혀 있다. Phase 4 이후 root는 python supervisor 자신이다.
- `config/config.ts:486-489`: `startOnce`의 예외가 실패 화면에 닿지 못한다고 적혀 있다. 지금은 `app/service-lifecycle.ts:257-260`이 잡아 `reportFailure`한다.
- `process/executables.ts:4-9`: 앱은 uv를 부르지 않고, 자식 PATH도 이 목록으로 만들지 않는다. `findExecutable`·`buildChildPath`는 테스트 말고 호출하는 곳이 없다(죽은 코드).
- `process/readiness.ts:9-13`: "NestJS 콜드 스타트"가 근거라고 적혀 있다. 이 상수는 이제 dev Vite 대기(`windows/renderer-target.ts`)에서만 쓰고, API 준비 시간은 `supervisor.ts:49-50`이 정한다.
- `services/model-readiness.ts:5-10`: "FE와 같은 해석을 쓰려고 있다"고 적혀 있지만 FE는 따로 구현했다(`fe/src/features/settings/lib/model-readiness.ts`). "두 함수"는 지금 넷이다.
- `services/embed.ts:87-88`: "uv로 실측"이라고 적혀 있다. 지금은 번들 python `launchPython`으로 띄운다.
- `process/orphans.ts:16-17`, `:411-413`, `:447-448`: 회수 루틴 사용자를 둘이라고 적었다. 셋이다(`reapOwnOnceChildren`).

**이름·위치·작업 번호가 낡은 것** (#177 분리 이후)
- `renderStatus`·`lastStatusLine`: `config/config-reload.ts:75-77`, `services/api-file.ts:66,71`. 지금은 `app/status-feed.ts`에 있다. *범위 밖인 `main.ts`, `app/service-lifecycle.ts`에도 같은 이름이 남아 있다.*
- "main.ts의 verifyOwnListener / lsof": `worker-shutdown.ts:171-178`, `worker-discovery.ts:198-199`, `own-listener.ts:12`. 지금은 `process/own-listener.ts`, `process-tree.ts`에 있다.
- 줄 번호 참조: `worker-discovery.ts:90-93`(`__main__.py:279` → `_once_argv`), `embed-probe.ts:13-17`, `api.ts:13-15`, `config.ts:546`.
- 끝난 계획의 Task·Phase 서술: `worker-shutdown.ts:50-52`, `worker.ts:73`, `service.ts:24`, `types.ts:154`(?), `runtime-paths.ts:101`, `supervisor.ts:282-285`.

### 곁가지 — 주석 정리 범위 밖에서 나온 것

1. **worker 종료 경쟁 (be/worker, 실제 동작).** `__main__.py:201`에서 루프 머리에서만 `shutdown`을 확인하고, peek·`db_now` 뒤 `:233`에서 다시 확인하지 않고 spawn한다. 그 사이에 첫 SIGTERM이 오면 `proc is None`이라 전달할 곳이 없고, 새 자식이 job을 끝까지 돈다. 창은 쿼리 두 번 정도로 좁다. 수정은 spawn 직전에 `shutdown.is_set()`을 다시 확인하는 한 줄이다. **별도 이슈 후보.**
2. `process/executables.ts`의 `findExecutable`·`buildChildPath`가 죽은 코드다.
3. 어느 선언에도 붙지 않는 JSDoc: `worker-shutdown.ts:92-121`(`REAP_CHECKS` 위에 떠 있음), `config.ts:44-60`, `config.ts:237-256`. 에디터 hover에 안 뜬다.
4. `process/readiness.ts:58`(?): race 뒤 타이머를 `clearTimeout`하지 않는다. 미확인.

### 교차 검증 (codex)

`worker-shutdown.ts`·`worker-discovery.ts`·`config-reload.ts` 세 파일을 codex(gpt-6.1-sol)에 같은 지침만 주고 따로 분류시켜 대조했다.

- **D⚠는 두 패스가 서로 다른 것을 찾았다.** 서브에이전트 9건, codex 6건이고 겹친 것은 1건뿐이다. 불일치 항목을 코드로 확인해 보니 양쪽이 찾은 것이 모두 진짜였다. codex는 Python 쪽 동작과 대조한 것(`__main__.py`), 서브에이전트는 TS 쪽 이름·위치 변경을 잘 잡았다. → **D⚠는 한 번 훑어서는 절반쯤 놓친다.**
- **C는 codex가 훨씬 엄격하다** (0건 대 3건). 셋 다 "대" 난이도이고, 위 C 표에 경계로 올렸다.
- A·B✓·D의 경계는 많이 갈렸다. 다만 적용 단계의 처리("규칙 문장은 지우고 왜는 남긴다")는 같아서 결과에 영향이 작다.
