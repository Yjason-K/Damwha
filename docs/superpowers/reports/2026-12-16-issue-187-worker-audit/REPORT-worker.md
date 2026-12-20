## be/worker 점검 보고

기준 커밋은 `f05ae9a8`이다. 대상은 `be/worker/damwha_worker/` 아래 `.py` 75개 파일, 11,381줄이다. 테스트(`tests/`)와 개발 스크립트(`scripts/`)는 뺐다.
분류 단위는 주석 블록이다. `#` 줄의 연속, docstring 하나, 꼬리 주석 하나가 각각 한 블록이다. 성격이 섞인 블록은 문장 단위로 나눴다. 개수는 근사치다.

### 주석 양 — #187 본문 수치보다 크다

#187 현황표의 `be/worker` 901줄(6%)은 `#`로 시작하는 줄만 센 값이다. **docstring이 빠져 있다.**

| 종류 | 줄 |
| --- | ---: |
| `#` 주석 | 777 |
| docstring | 1,603 |
| 합계 | 2,380 / 11,381 (**20.9%**) |

docstring을 넣으면 be/src(13.5%)보다 높고 desktop(29%) 다음이다. 적용 전후 비율은 이 측정 방식(`#` 줄 + AST docstring 줄)으로 잰다.

### 분류별 개수 (서브에이전트 5묶음)

| 묶음 | 범위 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| w1 | `__main__`·dispatch·jobs·errors·config·heartbeat 등 14파일 | 69 | 14 | 61 | 6 | 65 | 7 | 222 |
| w2 | contracts·lens/summary client·llm_server·embed·capabilities·inventory | 24 | 10 | 58 | 5 | 62 | 4 | 163 |
| w3 | `db/`·`audio/` | 61 | 5 | 43 | 0 | 49 | 8 | 166 |
| w4 | `models/`·`evaluation/` | 36 | 2 | 36 | 6 | 112 | 7 | 199 |
| w5 | `pipeline/` | 55 | 6 | 50 | 4 | 62 | 3 | 180 |
| 합계 | | **245** | **37** | **248** | **21** | **350** | **29** | **930** |

codex 패스(D⚠·C·결함만)를 더한 합계: **D⚠ 약 95, C 약 30**. 아래 "교차 검증" 참고.

가장 큰 덩어리는 desktop·be와 같이 **B✓**(248)이고, **A**(245)가 거의 같은 크기다. A의 대부분은 함수 이름을 풀어 쓴 docstring, 인자를 되풀이하는 설명, 그리고 아래의 죽은 `noqa`다.

### 죽은 지시문 — `# noqa: BLE001` 45곳

`be/worker/pyproject.toml`의 ruff `select`는 `E,F,I,UP,B`다. **BLE**(blind except)와 **SIM**이 없어서 `# noqa: BLE001` 45곳과 `# noqa: SIM115` 2곳은 아무것도 억제하지 않는다. 처리 방향은 둘 중 하나를 정해야 한다.
- `BLE`를 `select`에 넣는다. 그러면 지시문이 살아나고, 이유 없는 `except Exception`이 lint에 걸린다. 지시문 옆의 이유 문장은 D로 남는다.
- 지시문을 지운다.

**앞쪽을 권한다.** 지시문 대부분에 "왜 넓게 잡는가"가 붙어 있다. 이것을 검사가 지키는 규칙으로 바꾸는 것이 #187의 취지다.

### B — 검사 후보 (묶음별)

worker의 검사 수단은 pytest(실제 Postgres + fake 모델), ruff, pydantic, 소스 구조 테스트다(be `structure.spec.ts`가 이미 worker 소스를 읽는다). 타입 검사기는 CI에 없다.

1. **런타임을 넘는 상수·어휘 계약.** 양쪽이 각자 자기 값만 테스트하고, 맞대는 검사가 없다.
   - `contracts.py:9` job type별 허용 버전 ↔ `be/src/contracts/job-payload.schema.ts` union
   - `contracts.py:35` `SummaryLanguage`·`ModelRole`·`Device`, `models/base.py:14` `AUTO_LANGUAGE`, `pipeline/model_jobs.py:21` `_DELETABLE` ↔ `packages/contracts`
   - `capabilities.py:14-15,28-29` 보고 필드 이름·arch 별칭 ↔ be `WorkerCapabilitiesSchema`, Node `process.arch`
   - `db/queue.py:11-12` claim `ORDER BY` ↔ `be/src/jobs/jobs.repository.ts:38`
   - `audio/tail_source.py:12-14`·`wav_writer.py:21-22` `HEADER_LEN`·`STREAMING_SIZE`, `BYTES_PER_MS`(두 곳에 복제) ↔ be `live-audio.service.ts`
   - `config.py:73-75` heartbeat 기본값 ↔ fe `live-banner.tsx` `STALE_MS`(3배)
   - `db/core.py:42,179` 공유 설정 키 ↔ `be/src/system/capabilities.ts:77`, `be/src/models/model-inventory.ts:12`
   - 후보: `T/test_model_specs.py`의 `_ts_list` 방식(TS 소스를 읽어 대조)을 넓힌다. be 쪽 구조 테스트에 붙여도 된다.
2. **부모 프로세스 import 경량 규칙.** "supervisor가 import하는 모듈은 표준 라이브러리만 쓴다"는 규칙이 `bundle`·`cache_scan`·`inventory`·`capabilities`·`browser_guard`·`wiring`·`embed_service`에 주석으로만 있다. `T/test_model_specs.py:90`의 서브프로세스 import 검사를 이 모듈들로 넓힌다.
3. **호출처 하나 규칙.** `write_model_inventory`는 `inventory.py`에서만, `reap_own_orphans`는 `__main__`에서만, `committed_bytes` SQL은 `db/live.py`에만 있다는 규칙. 구조 테스트로 옮긴다.
4. **테스트 없는 동작.**
   - `align.py:153` 이웃 간격 동점은 앞 화자 우선
   - `identify.py:18-25` `ClusterMatch`의 id는 둘 중 하나만
   - `stt_spans.py:4-5` 실패 분류는 패딩 전 원본 span으로
   - `embed_service.py` `/health`가 모델을 부르지 않는다, 이중 초기화 락
   - `jobs.py:392` 다운로드 취소·최종 실패에서만 readiness key 제거
   - `shared_state_enabled`가 `"0"`·`"false"`를 거부 어휘로 받지 않는다
5. **로그 개인정보 규칙.** `progress.py:5-6`·`timing.py:18-19`의 "로그에 발화 텍스트·PII·절대경로를 남기지 않는다". caplog 테스트나 구조 테스트로 옮긴다.

### C — 우회 정당화

| 위치 | 무엇 | 처리안 | 난이도 |
| --- | --- | --- | --- |
| `config.py:115-116` | `ffmpeg_bin`·`ffprobe_bin` Settings 필드를 아무도 읽지 않는다. 실행은 `os.environ`만 본다(`pipeline/ffmpeg.py:40-43`) | 필드 삭제 또는 실행 경로까지 전달 | 소 |
| `models/whisper_mlx.py:5-8`, `config.py:79` | 쓰는 곳 없는 `stt_chunk_minutes`를 "미래 chunking용"으로 보존 | 삭제 | 소 |
| `models/whisper_faster.py:1-5` | 도달하지 않는 CUDA 분기 | 삭제 또는 #219식 표기 | 소 |
| `models/bge_embed.py:49,62` | 스펙의 줄 번호 인용을 지키려고 import를 파일 끝에 두고 `noqa: E402` | 스펙 참조를 심볼로, import는 위로 | 소 |
| `__main__.py:19` | 공개 진입점이라 `noqa: F401` | 명시적 재수출(`__all__`) | 소 |
| `jobs.py:452` | 시스템 오디오용으로 쓰지 않는 `MicSource` 보존 | 이슈 분리(#219의 `source: 'mic'`과 같은 묶음) | 중 |
| `jobs.py:489-492` | `UNKNOWN_TYPE_POLICY` = process_meeting 정책 재사용 | 명시적 정책 객체 | 소 |
| `__main__.py:234-236` | spawn 직후 SIGTERM 유실을 "작은 창"으로 수용(desktop 점검 곁가지 1과 같은 것) | spawn 직전·직후 `shutdown` 재확인 | 중 |
| `models/downloads.py:420` | 중단 여부를 오류 문자열 접두사로 추정 | 구조화된 중단 사유 | 중 |
| `models/downloads.py:611` | 디스크 필요량에 임의 계수 1.2 | 근거 재측정 또는 D로 근거 명시 | 중 |
| `llm_server.py:173` | 호출부를 안 바꾸려고 별도 DB 연결 생성 | 연결 주입 | 중 |
| `audio/tail_source.py:31,35`, `pipeline/live_session.py:22-25,63,283` | stop·seal 순서 경쟁을 60초·10초 대기로 흡수. be는 이제 둘을 한 트랜잭션에 쓴다(`be/src/live/live.repository.ts:64`. cancel 경로가 같은지는 적용 때 확인) | 지금 be 계약에 맞춰 불가능 상태를 명시적 오류로 | 중 |
| `pipeline/live_session.py:255` | 첫 프레임의 점프를 무시(아래 결함 ①의 원인) | 첫 예상 위치를 소스 위치로 초기화 | 소 |
| `pipeline/live_session.py:277` | 입력 상태 폴링 DB 오류를 무시하고 이전 스냅샷 유지 | 연속 실패 상한 | 중 |
| `pipeline/ffmpeg.py:25` | heartbeat가 멈춘 ffmpeg를 붙잡으므로 6시간 절대 상한 | 진행 감시와 절대 상한 분리 | 대 |
| `capabilities.py:39` | 프로브 타임아웃 120초 | 근거 확인(D일 수 있음) | ? |

### D⚠ — 낡은 주석 (대표)

**개수·버전이 낡은 것** — 다음 에이전트가 그대로 믿으면 틀린 코드를 쓴다.
- `jobs.py:8-10`은 "handler 여섯"이라고 적었는데 실제는 여덟이다.
- `contracts.py:295,302`, `models/registry.py:23`은 "v1/v2/v3"라고 적었는데 지금은 v1~v6이다.
- `pipeline/stage.py:1`의 "세 파이프라인 공통"은 지금 여덟 job type이 쓴다.
- `errors.py:77`은 "백오프 5회"라고 적었는데 총 시도가 5회이고 백오프는 4회다.
- `downloads.py:251`은 "5분 무진행"이라고 적었는데 지금은 120초다(desktop `model-readiness.ts:22`).

**책임 서술이 틀린 것**
- `db/queue.py:1-4`는 "도메인 테이블은 건드리지 않는다"고 적었지만 `_REAP_SQL`이 meeting·speaker·lens run·summary를 바꾼다.
- `db/live.py:1-4`는 "committed/sealed를 쓴다"고 적었지만 worker는 읽기만 한다. 쓰는 쪽은 be `live.repository.ts`다.
- `jobs.py:246`, `db/lenses.py:3-4`는 "렌즈 실패는 job이 아니라 run에 기록된다"고 적었지만 둘 다 failed로 쓴다.
- `dispatch.py:29-30`은 "예외가 밖으로 나가지 않는다"고 적었지만 `on_failure`·`on_shutdown`의 DB 오류는 나간다.
- `heartbeat.py:10,46`은 "소유권 상실 시 훅을 정확히 한 번 부른다"고 적었지만 미등록 상태면 부르지 않고 끝난다. 뒤에 등록해도 다시 알리지 않는다.
- `wav_writer.py:108,132`은 "WriterThread가 정본을 쓰고, 세션 루프가 그 error를 본다"고 적었다. 정본은 이제 be가 쓰고, 그 코드는 테스트에서만 쓴다(아래 곁가지).
- `downloads.py:1`, `db/core.py:31`은 "shared state off면 연결을 열지 않는다"고 적었지만 연다(결함 ③).

**다른 런타임과의 관계가 낡은 것**
- `runtime_report.py:3`은 "Electron이 나중에 `--run-id`로 띄운다"고 적었다. 이미 띄우고, 값은 `desktop-<uuid>`다.
- `__main__.py:193`이 desktop의 not-ready 판정을 다르게 적고 있다.
- `embed_service.py:1`은 "API는 localhost로만 부른다"고 적었지만 비루프백 허용 설정이 있다.
- `models/registry.py:1-4`는 "`__main__`에서만 import한다"고 적었지만 실제 import 위치는 `wiring.py`다.

**끊어진 참조** — `Task 9b`·`Task 10`·`Phase 4`·`Phase 6b-3`·`R-9c-c`·`P4-C7`·`fix round 1`·`Minor 5`·`task-10-report.md`·"브리프"·"핵심 성질 3"·외부 라이브러리 줄 번호(`hf_api.py:3311`). 이런 꼬리표가 들어간 줄이 47개다. 스펙 절(§6.6-b 등)처럼 지금도 유효한 참조와 끝난 계획·리뷰의 번호를 가려서 뒤의 것만 지운다.

### 곁가지 — 동작 결함 (코드로 확인함)

| # | 위치 | 무엇 | 판정 |
| --- | --- | --- | --- |
| ① | `audio/tail_source.py:168-184` + `pipeline/live_session.py:255-261` | 라이브 미리보기 시각이 어긋난다. worker가 30초(`DRIFT_BYTES` 960,000) 넘게 늦게 claim하면 TailSource가 **첫 프레임 전에** 뒤로 건너뛴다. 그런데 세션 루프는 첫 프레임을 "건너뛰기 아님"으로 보고 `skip_to`를 부르지 않는다. 세그먼터는 0부터 세므로 다음 건너뛰기 전까지 미리보기 발화 시각이 약 30초 앞당겨진다. 다른 회의를 처리하는 중에 녹음을 시작하면 실제로 생긴다(job은 하나씩 돈다). | **확인. 영향은 미리보기만.** 녹음 뒤 본처리가 다시 쓴다 |
| ② | `contracts.py:323-326` + `errors.py:162-176` | 잘못된 payload가 재시도 예산을 다 쓴다. pydantic `ValidationError`를 `classify`가 모르므로 미분류 TRANSIENT가 된다. 주석은 "계약 경계에서 PERMANENT로 거절"이라고 한다. 색인 차원뿐 아니라 **모든 잘못된 payload**가 30·90·210·450초 재시도를 거친 뒤에 실패한다. | **확인. 영향 낮음**(어차피 실패, 늦게 실패) |
| ③ | `models/downloads.py:431` + `db/core.py:163` | 외부 DB 모드에서도 readiness를 읽는다. `_last_attempt_was_abandoned`는 writer 설치 여부만 보고 `shared_state_enabled()`는 보지 않는다. 그래서 `DAMWHA_SHARED_STATE=off`(desktop 외부 DB 모드)에서도 DB 연결을 열어 `model_readiness`를 읽는다. 쓰기 차단은 유지된다. | **확인. 영향 낮음.** 주석의 "연결 자체를 열지 않는다"가 틀림 |

**(?) — 경로는 있으나 발생 조건을 다 확인하지 못한 것** (codex)
- 라이브 화자 임베딩 오염: 저장 실패로 seq가 안 늘면, 다음 클립이 같은 임시 파일 경로를 쓴다(`live_session.py:182-239`).
- 소유권 상실 뒤 미리보기 INSERT: `db/live.py:94-101`에 소유권 조건이 없다.
- 업로드 WAV 원본 변형: 선언 길이가 실제보다 큰 일반 WAV를 `repair_streaming_header`가 고칠 수 있다(`ffmpeg.py:143`).
- LLM 취소 유실: 서버 준비 중에 소유권 상실이 감지되면, 훅이 아직 없어 알림 없이 끝난다(`heartbeat.py:34-43`).
- `llm_server.py:405-416` DISK_FULL 감지 경쟁.
- 캐시 우선 오판: 일반 네트워크 실패도 버려진 다운로드로 판정될 수 있다.
- `temperature`를 보내지 않으면서 "temperature=0이라 재실행해도 같다"를 PERMANENT의 근거로 쓴다. 관리형 mlx 서버의 기본이 0이라 맞지만, 외부 서버면 흔들린다.

### 죽은 코드·중복 (지우지 않고 기록)

- `audio/wav_writer.py`의 `WavWriter`·`WriterThread`: 프로덕션 호출처가 없고 테스트만 쓴다. 정본 WAV는 be가 쓴다.
- `errors.py` `DB_ERROR`: 정의만 있다.
- `models/` `_DIM` 상수: 참조가 없다.
- `jobs.py` `MicSource` 경로: 위 C 참고. #219의 `source: 'mic'`과 같은 묶음이다.
- `db/summaries.py:24-43`과 `:82-101`: stale 블록이 주석까지 통째로 중복된다.
- `lens_client.py`·`summary_client.py`: 코드와 주석이 크게 겹친다.

### 교차 검증 (codex)

같은 범위를 codex(gpt-6.3-astra)에 D⚠·C·결함만 찾게 했다.

- **D⚠는 codex 80건, 서브에이전트 29건이고, 겹친 것은 약 15건이다.**
  - 서브에이전트에만 있던 것: psycopg 스레드 공유 서술, `errors.py` Permanent 머리 아래의 TRANSIENT 코드, `cluster_merge.py` 임계값 범위, `extract_lenses.py` 가드 위치 등.
  - codex에만 있던 것: 다른 런타임과 대조한 것, 개수·버전, 책임 서술 대부분.
  - 합집합은 약 95건이다. desktop(1차 9 대 6, 겹침 1)·be와 같은 모양이다. **D⚠는 한 번 훑어서는 절반 이상 놓친다.** 적용 PR에서는 표의 행을 하나씩 코드와 대조한다.
- **C는 codex 20건, 서브에이전트 21건이고, 겹친 것은 8건쯤이다.** codex는 live 대기·폴링을, 서브에이전트는 `noqa`·`pragma`·죽은 노브를 잘 잡았다.
- **결함 주장 3건은 모두 코드로 재확인했다**(위 ①~③).

### 적용 방향 제안

be/src와 같은 4단계로 나눈다.
1. 검사를 더하고 그 규칙 문장을 지운다.
   - 런타임 간 대조
   - 부모 import 경량 규칙
   - 호출처 하나 규칙
   - 로그 개인정보 규칙
   - ruff `BLE` 켜기
2. 작은 C를 고치고 죽은 노브를 지운다. 결함 ①~③은 각각 별도 이슈·PR로 처리한다(결함 수정은 정리 PR에 섞지 않는다).
3. 정리 PR 1: 루트, `db/`, `audio/`
4. 정리 PR 2: `models/`, `pipeline/`

분류표 `w1.md`~`w5.md`가 적용의 단일 목록이다.
