## desktop 1 보강 — codex 2차 패스 (D⚠·C만)

[1차 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7686712999) 뒤, 1차에서 codex 대조를 안 한 40개 파일을 codex(gpt-6.1-sol)로 한 번 더 훑었다. 이번에는 **낡은 주석(D⚠)과 우회 정당화(C)만** 찾게 했고, 이미 알려진 항목은 빼게 했다.

새로 나온 것은 D⚠ 21건, C 3건, 동작 결함 주장 7건이다. 결함 주장 7건은 전부 코드로 확인했다. D⚠는 3건을 표본으로 확인했고 모두 맞았다. 나머지는 적용 PR에서 하나씩 대조한다.

→ 갱신된 합계: **D⚠ 약 61 · C 8(+경계 4)**. 1차 패스가 놓친 D⚠가 1차에서 찾은 양보다 많았다.

### 동작 결함 (주석의 가정이 코드에서 깨짐)

| # | 위치 | 무엇 | 판정 |
| --- | --- | --- | --- |
| 1 | `process/orphans.ts:619-647` | worker 재시작 회수(`OWN_ONCE_PLAN`, `only: p.once`)에서 `--once`가 아닌 우리 프로세스는 `untouchable`에 들어간다. `push`는 자손을 훑을 때도 `untouchable`을 건너뛴다. 그래서 `--once` 아래의 `llm_entry`가 살아남는다. LLM 서버가 모델 메모리를 쥔 채 남고, 다음 job은 그것을 "남의 서버"로 보고 재사용한다. | **확인. 영향 중** |
| 2 | `services/postgres/lock.ts:36-39` | `postmaster.pid`가 있는데 읽지 못하거나 파싱이 안 되면 `return`해서 "락 없음"으로 통과한다. 머리 주석은 데이터 가드가 "살아 있는 postmaster가 없음을 **증명**해야 한다"고 말한다. 증명하지 못하면 거부해야 맞다. | **확인. 확률 낮음, 영향 큼**(실행 중 클러스터 복사) |
| 3 | `services/embed.ts:61-62` + `process/process-tree.ts:19-20` | `listenerPids`가 lsof 실패(1초 타임아웃·실행 실패)를 빈 배열로 돌려준다. 그러면 `refusal`이 `null`이 되고, 주인을 확인하지 못한 embed를 채택한다. 주석은 "주인을 읽지 못하면 채택하지 않는다"고 말한다. | **확인. 영향 낮음** |
| 4 | `services/supervisor.ts:370-385` | `probeHealth`가 await 뒤에 `rt.result === null`만 보고, 같은 인스턴스인지는 대조하지 않는다. 재시작 중에 끝난 옛 프로브가 두 가지를 할 수 있다. ① 새 인스턴스를 준비 전에 ok로 적는다. ② 정지 실패 분기에서 되돌린 참조 위에 ready를 적어 방금 실은 안내를 지운다. 815행 주석이 피하려던 바로 그것이다. 수정은 `rt.result !== result` 대조 한 줄이다. | **확인. 창이 좁음** |
| 5 | `services/api-process.ts:63-72` (dev 전용) | `ALLOWED_HOSTS`·`DAMWHA_CLI_LAUNCHER`를 `delete`만 하므로, be의 `dotenv/config`가 `be/.env`에서 다시 채울 수 있다. 같은 블록 주석이 "dotenv는 있는 env를 덮지 않는다"고 스스로 적고 있다. 지운 키에는 그 보호가 없다. | **확인. dev에서 be/.env에 그 키가 있을 때만** |
| — | `process/readiness.ts:47-50` | probe가 끝난 뒤에 생존을 다시 보지 않고, deadline을 넘긴 ready도 받는다. dev Vite 대기에서만 쓴다. | 이론적. 처리 안 함 |
| — | `services/supervisor.ts:388-398` | 예산 리셋이 `process === "running"`만 봐서 degraded도 "안정"으로 센다. 예산은 크래시 재시작용이라 의도일 수 있다. | 주석과 의도가 어긋남 → D⚠로 처리 |

### 추가 D⚠ (codex 근거 기준, 표본 3건은 확인됨)

- `supervisor.ts:456`: "게이트는 셋뿐"이라고 적혀 있다. 지금은 postgres·api 둘이다(확인).
- `supervisor.ts:455`, `specs.ts:21`, `types.ts:158-159`: embed가 bge-m3를 "import 시점"에 올린다고 적혀 있다. 실제로는 `main()`에서 `_service()`를 부를 때 올린다.
- `supervisor.ts:37`: "2초 간격이 놓치는 상태 변화는 없다"고 적혀 있다. 첫 바이트와 완료는 즉시 기록되므로 두 폴링 사이에 `downloading → ready`가 다 지나갈 수 있다.
- `supervisor.ts:314`: 핸들 없는 서비스의 예로 "postgres 컨테이너"를 든다. 지금 구현에는 없다.
- `supervisor.ts:665`: `start()`를 다시 부르면 두 번째 인스턴스가 뜬다고 적혀 있다. 지금은 가드가 막는다.
- `types.ts:39-41`: worker의 두 번째 신호가 `proc.kill()`이라고 적혀 있다. 지금은 그룹 kill이 우선이다(1차 `worker-shutdown.ts:285`와 같은 것).
- `embed.ts:83`: "DB를 쓰지 않는다"고 적혀 있다. embed는 model_readiness를 쓴다.
- `embed.ts:111`: "worker/embed는 HOST/PORT를 읽는다"고 적혀 있다. 읽는 것은 embed뿐이다.
- `model-readiness.ts:16-18`: worker 무진행 감시가 "언제나 90초"라고 적혀 있다. 이 값은 `hf_stall_seconds` 설정을 따르고 0으로 끌 수도 있다.
- `migration-gate.ts:83-84`: 러너 출력 "전체"를 남긴다고 적혀 있다. 실제로는 스트림마다 400줄까지다(확인).
- `postgres/service.ts:169-170`: "파일 없음"과 "읽지 못함"을 구분한다고 적혀 있다. 둘 다 `null`로 합쳐진다.
- `config.ts:56-58`: "그런 경로는 없다", "reaper는 나이만 본다"고 적혀 있다. 지금은 시간 조건 없는 `reap_own_orphans`가 있다.
- `config.ts:72`: `withDatabase`라고 적혀 있다. 지금 이름은 `withEmbeddedDatabase`다(확인).
- `config.ts:203`: `DAMWHA_SHARED_STATE=off`가 끄는 writer를 둘이라고 적었다. 셋이다(model_inventory 포함).
- `config.ts:303-305`: `be/worker/.env`가 이길 수 있다고 적혀 있다. Python 자식의 cwd는 userData다.
- `config.ts:566`: "API의 zod가 판정한다"고 적혀 있다. 일부 키는 worker의 pydantic이 판정한다.
- `orphans.ts:375-377`: 자손 순서가 "한 스냅샷"에서 나온다고 적혀 있다. 실제로는 root마다 ps를 새로 부른다.
- `orphans.ts:468-469`: "같은 args는 그 프로세스뿐"이라고 적혀 있다. 같은 실행의 `--once` 자식들은 args가 같다.
- `api-file.ts:7`: api.json이 CLI의 "유일한 길"이라고 적혀 있다. `DAMWHA_API_URL`이 있으면 파일을 읽지 않는다.
- `tool-runner.ts:9`: "던지지 않는다"고 적혀 있다. `spawn`의 동기 예외는 잡지 않는다.

### 추가 C

- `supervisor.ts:125`: 선언되지 않은 의존을 조용히 무시한다("모드마다 집합이 다를 수 있다"). 필수 의존과 선택 의존을 선언으로 구분하면 된다. 난이도 소.
- `config.ts:328-336`: `SUMMARY_LANGUAGE` 추가가 재시도에 반영되지 않고 삭제 뒤 기본값도 복원되지 않는데, 이를 받아들이고 있다. 1차에서는 D로 봤던 경계 항목이다. 근본 수정은 파일 값과 앱 기본값을 따로 들고 재합성하는 것이고, 난이도 중.
- `readiness.ts:46`: 테스트의 가짜 시계 때문에 주입한 sleep 대신 실제 타이머를 쓴다. 스케줄러를 같이 주입하면 된다. 난이도 소.
- 경계: `config.ts:374-386` embed 설정을 재적용하는 대신 재실행을 요구한다. 1차의 `config-reload.ts:20-22`와 같은 정책 판단이다.

### 운영 메모

- 1차 패스(서브에이전트)는 TS 쪽 이름·위치 변경을 잘 잡았다. codex는 **다른 런타임(Python·be·cli)의 실제 동작과 대조한 항목**과 동작 결함을 잘 잡았다. desktop 2부터는 처음부터 두 패스를 같이 돌린다.
