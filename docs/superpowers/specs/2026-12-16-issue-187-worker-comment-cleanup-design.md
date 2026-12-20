# be/worker 주석을 분류대로 검사로 옮기거나 지운다 (#187, worker 적용)

- 작성일: 2026-12-16
- 선행 branch/commit: `dev` / `f05ae9a8` (#225 병합 직후). 작업 브랜치는 PR마다 `refactor/issue-187-worker-*`
- 근거: GitHub 이슈 #187과 worker 점검 기록
  - [worker 점검 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7761014321) (서브에이전트 5묶음 + codex 1 패스)
  - 블록 단위 분류표: [`reports/2026-12-16-issue-187-worker-audit/`](../reports/2026-12-16-issue-187-worker-audit/README.md) (`f05ae9a8` 기준, `w1`~`w5`).
    아래에서 "분류표"라 하면 이것과 `codex-worker.md`의 합집합이다.
- 사용자 결정: **be/src 때와 같은 방식으로 한다**(PR 넷, 결함은 따로 이슈).
- 함께 등록한 이슈: 결함 #226(늦게 잡은 라이브의 미리보기 시각)·#227(계약 검증 실패가 TRANSIENT)·#228(외부 DB 모드의 readiness 읽기).
  중·대 C와 죽은 코드는 PR 2 전에 worker용 이슈 하나로 등록한다(§4.3). 이 문서에서는 "worker C 이슈"라 부른다.
- 선례: [be/src 적용 spec](2026-12-16-issue-187-be-comment-cleanup-design.md)과 [desktop 적용 spec](2026-12-14-issue-187-desktop-comment-cleanup-design.md).
  분류 기준·처리 방식은 그것을 따르고, 여기서는 worker에서 다른 점만 적는다.
- 설계 리뷰: 빌더 점검(서브에이전트) 1회. BLE001 위반 수의 근거(실측), PR 1과 PR 3·4의 주석 경계, CI 체크아웃 범위,
  `SIM115` 처리, PR 2 동작 동일 테스트의 모양을 반영했다.
  codex 설계 리뷰 1회. 죽은 BLE 지시문 8곳(RUF100 실측), embed_service가 CI에서 import되지 않는 점, 대조 상대의 실제 위치,
  `stt_chunk_minutes` 삭제가 잘못된 값 검증을 없애는 점, job 버전 대조·로그 개인정보·`ClusterMatch` 검사 모양을 반영했다.
- 대체 범위: 없음.

## 1. 왜

#187 배경과 같다. 에이전트가 쓴 코드에서 주석은 다음 에이전트가 따라 할 선례다. 주석으로만 적힌 규칙은 기계가 강제하게 하고,
우회 정당화는 고치거나 이슈로 떼고, 남는 주석은 코드로 담을 수 없는 "왜"만 담게 한다.

worker는 75파일 11,381줄이다. 주석은 `#` 777줄 + docstring 1,603줄 = **2,380줄(20.9%)** 이다. #187 본문의 6%는 docstring을 빠뜨린 값이다.
분류표에서 드러난 것:

- **B✓(248)와 A(245)가 거의 같은 크기다.** A는 함수 이름을 풀어 쓴 docstring, 인자를 되풀이하는 설명, 그리고 아무것도 억제하지 않는 `# noqa` 47곳이다.
- **D⚠는 약 95건으로, 세 코드베이스 중 가장 많다.**
  - 개수·버전이 낡은 것: handler 여섯→여덟, v1/v2/v3→v1~v6, 5분→120초.
  - 책임 서술이 뒤집힌 것: 큐 코드가 "도메인 테이블을 건드리지 않는다"고 하지만 회수 SQL이 건드린다. live DB 모듈이 "committed를 쓴다"고 하지만 읽기만 한다.
  - 끊어진 참조: Task·Phase·R-n·P4-C 번호가 47줄.
- **B는 37건이다.** 대부분 **런타임을 넘는 상수·어휘 대조**(be·packages/contracts·fe와), **부모 프로세스 import 경량 규칙**, **호출처 하나 규칙**이다.

## 2. 목표·비목표·실패 조건

목표
- 분류표의 B 행마다 검사를 더하고, 그 검사가 대신하는 주석 문장을 지운다. **추가한 검사는 일부러 위반을 넣어 실패하는 것을 확인한다.**
- 작은 C를 고친다. 중·대 C와 죽은 코드는 worker C 이슈(또는 기존 #219)를 가리키게 문구를 바꾼다.
- A를 지우고, B✓는 규칙 문장만 지우고, D⚠를 지금 코드에 맞게 고친다.
- ruff에 `BLE001`과 `RUF100`(쓰이지 않는 `noqa` 금지)을 켠다. 살아나는 BLE 지시문은 37곳이고, 여전히 쓰이지 않는 8곳은 지운다(§4.1).
- 적용 전후 주석 비율(`#` + docstring)과 분류별 처리 결과를 결과 보고서에 남긴다.

비목표
- 결함 수정. #226·#227·#228은 각자 PR로 고친다(이 작업 PR에 섞지 않는다). 작업 중 새 결함을 찾으면 이슈로 올린다.
  올리기 전에 호출처(be·desktop·fe)와 원 설계를 확인한다(#212 오판).
- 상수를 `@damwha/contracts`로 옮기는 일. Python은 그 패키지를 import할 수 없다. 대신 **TS 소스를 읽는 대조 테스트**로 묶는다(선례 `T/test_model_specs.py`의 `_ts_list`).
- `be/worker/tests/`와 `be/worker/scripts/`의 주석. 단 RUF100이 잡는 죽은 `noqa` 토큰은 지운다(§4.1).
- 타입 검사기(mypy·pyright) 도입. CI에 없다.
- 주석 비율 목표치.

실패 조건(검사가 초록이어도 실패로 본다)
- "왜"(D)가 지워졌다. 사고 이력, 외부 제약(psycopg·ffmpeg·pyannote·mlx·HF hub·OS), 실측 근거, 원 설계에 적힌 정책이 여기에 든다.
- 추가한 검사가 위반을 잡지 못한다.
- 주석만 바꾸는 PR(3·4)에 동작 변경이 섞였다.
- D⚠를 "고친다"며 주석을 코드의 결함 쪽에 맞췄다. 주석이 맞고 코드가 틀렸으면 주석을 두고 결함을 이슈로 보낸다.
  **#226·#227·#228 자리의 주석은 이 경우다.** 주석을 그대로 두고 이슈 번호만 단다.
- 바뀐 것이 `desktop/tests/contracts/worker.test.ts`나 be `structure.spec.ts`가 읽는 worker 문자열을 깨뜨렸다. 두 테스트는 PR마다 돌린다.

## 3. 분류 기준

be spec §3과 같다(A·B·B✓·C·D·D⚠). worker에서 더한 경계 규칙:

- **docstring은 블록이다.** 함수 이름·서명을 되풀이하는 docstring은 A다. 단 공개 함수의 반환·예외 계약(무엇을 던지는가, None이면 무엇인가)은 이름으로 알 수 없으므로 D로 둔다.
- **`# noqa`·`# pragma: no cover`·`# type: ignore`는 블록이다.**
  - 지시문이 아무것도 억제하지 않으면(ruff에 그 규칙이 없으면) 지시문은 A다.
  - 옆에 붙은 이유 문장은 따로 분류한다. 대부분 D, 일부 C다.
  - 이번에 `BLE001`을 켜므로 BLE 지시문 대부분이 살아난다. 그래도 쓰이지 않는 것은 `RUF100`이 잡는다. §4.1 참고.
- **라이브러리 버전에 묶인 사실**(pyannote 4.x API, mlx 심볼, HF hub 내부 동작)은 D다. 그 버전이 pin과 다르면 D⚠다. 외부 라이브러리 소스의 줄 번호 인용은 D⚠다(버전이 바뀌면 끊어진다). 심볼 이름으로 바꾼다.
- **결함 이슈 자리의 주석.** 주석이 맞고 코드가 틀린 곳(#226 첫 프레임, #227 PERMANENT 주장, #228 연결 미생성)은 주석을 고치지 않는다. 이슈 번호만 붙인다.

## 4. 처리 방식

### 4.1 검사 수단

worker의 검사:
- **pytest** — `be/worker/tests/`. 실제 Postgres(testcontainers)와 fake 모델을 쓴다. DB mock은 쓰지 않는다.
- **ruff** — CI가 `ruff check .`를 돌린다.
  - `select`에 **`BLE001`과 `RUF100`을 더한다.** `f05ae9a8`에서 `ruff check --extend-select BLE001,RUF100 damwha_worker`의 결과(ruff 0.15.18):
    - BLE001 위반은 `__main__.py:360` 한 곳이다(`tests/`·`scripts/`는 0).
    - RUF100(쓰이지 않는 지시문)은 10곳이다. BLE 8곳(`__main__.py:113,156,206`, `audio/source.py:125`, `llm_server.py:343,345`, `pipeline/live_session.py:225`, `reaper.py:16`)과 SIM115 2곳이다.
      그 자리는 다시 던지거나 로그를 남기는 핸들러라 BLE001이 원래 걸지 않는다. 지시문을 지운다(A). 옆의 이유 문장은 따로 분류한다.
    - CI는 `ruff check .`로 `tests/`·`scripts/`도 본다. 거기에도 RUF100이 13곳 있다(`tests/` 5, `scripts/` 8).
      죽은 지시문 토큰만 지운다. 주석 정리 비목표(§2)의 예외이고, 지시문 옆 문장은 건드리지 않는다.
    - 그래서 살아 있는 BLE 지시문은 37곳 + `__main__.py:360` 하나다. RUF100이 앞으로 죽은 지시문을 lint에서 막는다.
    지시문 없는 넓은 `except` 8곳(`llm_server.py:161`, `ffmpeg.py:202`, `downloads.py` 등)은 다시 던지거나 `log.exception`을 남겨 ruff가 제외한다.
    `__main__.py:360`은 이유를 단 `noqa`로 처리한다(제품 코드 무변경이라 PR 1에 둔다). 예외를 좁히는 것은 하지 않는다.
    PR 1 첫 단계에서 같은 명령으로 위반 목록을 다시 확인한다.
  - `SIM115` 지시문 2곳(`wav_writer.py:43`, `tail_source.py:85`)은 지시문만 지운다(A). `SIM115`를 켜면 `tests/test_wav_writer.py`에 무관한 위반 2건이 생긴다.
    옆의 수명 설명은 D로 남긴다. `WavWriter`가 죽은 코드라는 기록과는 별개다. `SIM` 전체는 켜지 않는다.
- **소스 구조·대조 테스트** — 새 파일 `be/worker/tests/test_structure.py` 하나에 둔다.
  - worker 소스를 읽어 호출처·import·SQL 위치를 단언한다.
  - 다른 패키지 파일(`be/src`, `packages/contracts/src`, `fe/src`)을 읽어 리터럴을 대조한다.
  - be와 같은 원칙을 따른다. **상대 파일에서 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다.** worker 쪽 값은 소스를 grep하지 않고 모듈을 import해 쓴다.
  - 주석과 docstring은 `ast`·`tokenize`로 걷어낸 뒤 읽는다. 문자열 안 SQL은 남긴다.
- **pydantic 모델, 런타임 assert, 타입 별칭.** 타입 힌트는 검사기가 없으므로 검사로 치지 않는다. 별칭으로 바꿔 주석을 없애는 것(A로 만드는 것)은 된다.
- **부모 프로세스 import 경량 규칙**은 `T/test_model_specs.py:90`의 서브프로세스 import 검사를 넓혀 지킨다.

### 4.2 검사를 더할 때마다

be spec §4.2와 같다.
1. 검사를 쓴다.
2. 규칙을 일부러 어기는 변경을 넣어 실패를 본다. 그 변경과 실패 메시지를 PR 본문에 적는다.
3. 되돌린다.
4. codex에 "이 검사를 통과하면서 규칙을 어기는 코드"를 찾게 한다.
5. 검사가 대신하는 주석 문장을 지운다. 같은 블록의 "왜"는 남긴다.

### 4.3 C 처리

| 처리 | 위치 | 무엇 |
| --- | --- | --- |
| PR 2 | `config.py:115-118` | 아무도 읽지 않는 `ffmpeg_bin`·`ffprobe_bin` 필드를 지운다. 실행은 `os.environ`만 본다(`pipeline/ffmpeg.py:40-43`). Settings가 `extra="ignore"`라 `.env`에 남은 키도 기동을 막지 않는다. |
| PR 2 | `config.py:79`, `models/whisper_mlx.py:5-8` | 쓰지 않는 `stt_chunk_minutes`를 지운다. `be/worker/.env.example`의 `STT_CHUNK_MINUTES` 줄과 `be/docs/worker-architecture.md:554`의 설명도 고친다. |
| PR 2 | `models/bge_embed.py:49,62` | 스펙의 줄 번호 인용 때문에 파일 끝에 둔 import(`noqa: E402`)를 위로 옮긴다. 인용은 심볼 이름으로 바꾼다. |
| PR 2 | `__main__.py:19` | `noqa: F401` 재수출을 `__all__`로 명시한다. |
| PR 2 | `models/whisper_faster.py:1-5` | 도달하지 않는 CUDA 분기를 지운다. device는 `cpu`만 온다(`registry.py`). |
| worker C 이슈 | `__main__.py:234-236` spawn 직후 SIGTERM 유실 창 | desktop 점검 곁가지 1과 같은 것이다. 한 줄 수정이지만 신호 경쟁이라 테스트 설계가 필요하다. |
| worker C 이슈 | `models/downloads.py:420` 중단 여부를 오류 문자열 접두사로 추정, `:611` 디스크 계수 1.2 | 구조화된 중단 사유, 계수의 근거 재측정 |
| worker C 이슈 | `llm_server.py:173` 별도 DB 연결 | 연결 주입 |
| worker C 이슈 | `audio/tail_source.py:31,35`, `pipeline/live_session.py:22-25,63,283` stop·seal 경쟁을 60초·10초 대기로 흡수 | be는 이제 둘을 한 트랜잭션에 쓴다(`be/src/live/live.repository.ts:64`). cancel 경로까지 확인하고 대기를 명시적 오류로 바꿀지 정한다. |
| worker C 이슈 | `pipeline/live_session.py:277` 입력 상태 폴링 DB 오류 무시 | 연속 실패 상한 |
| worker C 이슈 | `pipeline/ffmpeg.py:25` 6시간 절대 상한 | 진행 감시와 분리 |
| worker C 이슈 | 죽은 코드: `audio/wav_writer.py` `WavWriter`·`WriterThread`(테스트만 씀), `errors.py` `DB_ERROR`, `models/` `_DIM`, `db/summaries.py` stale 블록 중복 | 지우지 않고 기록한다(be와 같은 규칙) |
| #219 | `jobs.py:452` `MicSource` 경로 | #219의 라이브 `source: 'mic'` 항목과 같은 묶음이다. 그 항목에 worker 위치를 더한다. |
| #226 | `pipeline/live_session.py:255` 첫 프레임 점프 무시 | 결함이다. 주석에 이슈 번호만 붙인다. |

PR 2의 작은 C 다섯은 **레포 안 설정 기준으로 동작이 같아야 한다**(be spec §4.5와 같은 기준).
- 지우는 env(`STT_CHUNK_MINUTES`)와 Settings 필드를 레포 안에서 읽는 곳이 0건임을 PR 본문에 적는다. desktop은 `FFMPEG_BIN`·`FFPROBE_BIN`을 env로 넘기고 `ffmpeg.py`가 `os.environ`에서 읽는다. 이 경로는 그대로다.
- 같다는 것을 테스트로 보인다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓴다.
  예: `FFMPEG_BIN`·`FFPROBE_BIN`·`STT_CHUNK_MINUTES`가 env에 있어도 `Settings()`가 만들어지는지, 그리고 ffmpeg 실행 경로가 여전히 `os.environ`의 값을 쓰는지(기존 `test_ffmpeg.py`).
- **알려진 차이 하나:** 지금은 `STT_CHUNK_MINUTES`가 숫자가 아니면 `Settings()`가 실패한다. 지운 뒤에는 무시된다(`extra="ignore"`). 아무도 읽지 않는 값의 검증이 없어지는 것이라 받아들인다. PR 본문에 적는다.

### 4.4 B 처리

분류표의 **모든 B 행**이 셋 중 하나가 된다.
- 검사를 더해 주석을 지운다.
- 검사를 만들 수 없어 D로 다시 분류하고, 이유를 PR 본문에 적는다.
- 검사가 동작 변경을 요구하면 이슈로 뗀다.

정리 PR(3·4)에서 새 B를 찾았는데 테스트만 더해 지킬 수 있으면 별도 커밋으로 더한다.

### 4.5 B✓ 삭제의 확인

be spec §4.6과 같다. 정리 PR마다 지우는 B✓ 블록 중 **파일마다 최소 하나, PR당 최소 20개**를 골라 코드를 일부러 어기고, 지목된 테스트가 실패하는지 본다.
실패하지 않으면 그 블록은 B로 바꿔 검사를 더하거나 남긴다. codex 리뷰에는 "지운 주석 중 D였던 것"을 찾게 한다.

## 5. PR 구성

동작을 바꾸는 변경과 주석만 바꾸는 변경을 섞지 않는다. 검사와 그 검사가 대신하는 주석은 같은 PR에서 함께 지운다.
네 PR은 순서대로 머지하고, 각 PR은 앞 PR이 머지된 `dev`에서 분기한다. 모든 PR 본문은 `Refs #187`이다.

### PR 1 — 검사 추가 (테스트·lint 설정만)

분류표(브랜치 `docs/issue-187-worker-audit`의 커밋)와 이 spec·plan을 함께 싣는다. 제품 코드는 바꾸지 않는다. 검사가 대신하는 주석 문장만 지운다.

구조·대조(`T/test_structure.py`):
- **런타임 간 대조**
  - job type별 허용 버전 집합(`contracts.SUPPORTED_SCHEMA_VERSIONS`) ↔ `be/src/contracts/job-payload.schema.ts`
    - TS 쪽 구조가 type마다 다르다. version union도 있고, 단일 schema도 있고(enroll·index), download·delete는 schema 하나를 공유한다.
    - 그래서 8종 type → TS schema 이름의 매핑을 테스트에 명시한다.
    - 각 schema의 `schema_version` 리터럴은 그 type의 union이 **실제로 참조하는** 것만 센다. 선언만 모으면 union에서 버전을 빼도 통과한다.
  - `SummaryLanguage`·`ModelRole`·`Device`, `models/base.py` `AUTO_LANGUAGE`, `pipeline/model_jobs.py` `_DELETABLE` ↔ `packages/contracts/src/index.ts`
  - worker 보고 필드 이름 ⊇ be `WorkerCapabilitiesSchema`(`be/src/system/capabilities.ts:86-93`)의 필수 키. TS는 `arch`를 그냥 문자열로 받고 `gpu_probe`를 버린다. 그래서 집합 같음이 아니라 포함으로 대조한다. arch 별칭(`capabilities.py:30`)은 Python 단위 테스트로 따로 고정한다.
  - claim `ORDER BY` ↔ `be/src/jobs/jobs.repository.ts`
  - `HEADER_LEN`·`STREAMING_SIZE`(worker 안 두 사본 포함) ↔ be `storage/live-audio.service.ts`, `BYTES_PER_MS` ↔ be `live/live.service.ts:24`
  - 공유 설정 키 ↔ be `system/capabilities.ts`, `system/model-readiness.ts:14`(`MODEL_READINESS_KEY`), `models/model-inventory.ts`
  - heartbeat 기본값 × 3 = fe `live-banner.tsx` `STALE_MS`
  - 이미 대조되는 것(`desktop/tests/contracts/worker.test.ts`, be `structure.spec.ts`)은 다시 만들지 않는다.
  - CI worker 잡은 `actions/checkout` 기본값으로 레포 전체를 받는다. `T/test_model_specs.py`가 이미 `packages/`를 읽는다. 그래서 `be/src`·`fe/src`도 읽을 수 있다.
- **호출처 하나**: `write_model_inventory`는 `inventory.py`에서만, `reap_own_orphans`는 `__main__`에서만, `committed_bytes`를 담은 SQL은 `db/live.py`에만 있다.
- **import 규칙**: `wiring.py`에 최상단 heavy import가 없다. `audio/*.py`에 `numpy`·`soundfile` import가 없다.
- **live 오류 종류**: `pipeline/live_session.py`의 `WorkerError`는 전부 PERMANENT다.

부모 import 경량(`T/test_model_specs.py` 확장): `bundle`·`cache_scan`·`disk`·`specs`·`inventory`·`capabilities`·`browser_guard`·`wiring`을 새 인터프리터에서 import해도 torch·mlx·huggingface_hub·numpy가 올라오지 않는다.
대상 목록은 각 모듈 docstring의 주장에서 뽑는다. 주장이 틀린 모듈(codex: `inventory`는 `db`를 import한다)은 D⚠로 고치고 검사 대상에서 뺀다.

단위:
- `align` 이웃 간격 동점은 앞 화자
- `ClusterMatch`의 id는 최대 하나이고, id가 있으면 similarity도 있다(둘 다 없는 미식별 결과는 정상이다, `identify.py:120-132`)
- `stt_spans` 실패 분류는 패딩 전 span으로
- `DownloadModelHandler.on_failure`는 취소·최종 실패에서만 readiness key를 지운다
- `shared_state_enabled`의 어휘(`"0"`·`"false"`는 켬으로 남는다)
- `config` `2*HF_DOWNLOAD_TIMEOUT_SECONDS + 1 < HF_STALL_SECONDS`
- `hf_limits()` 폴백
- `run_single_job` 예외 전파
- shutdown 중 자식의 nonzero 종료를 크래시로 세지 않는다
- `report_host_capabilities`는 던지지 않는다
- 미등록 job type은 `parse_payload`에서 `ValueError`
- 로그 개인정보: `progress`·`timing` 함수 단위가 아니라 **실제 호출부**(`process_meeting.py`의 단계 로그)를 식별 가능한 발화 텍스트와 절대경로를 넣고 돌린다. 그 단계 로그가 **나왔다는 것**과 그 문자열이 **없다는 것**을 같이 단언한다(caplog). 로그가 안 나와도 통과하는 테스트는 공허하다.

`embed_service`(부모 import 경량, `/health`가 모델을 부르지 않음, 이중 초기화)는 PR 1 검사에서 뺀다. 이 모듈은 최상단에서 FastAPI를 import한다. FastAPI는 `models` extra에만 있고 CI는 extra 없이 설치한다(기존 `T/test_embed_guard.py`도 건너뛴다). 그래서 CI에서 지킬 수 없다. 해당 B 행은 D로 재분류하고 이유를 대응표에 적는다(dev 의존성 추가는 이번 범위 밖).

lint: ruff `select`에 `BLE001`·`RUF100`, `__main__.py:360` 처리, 죽은 지시문 23곳 삭제(`damwha_worker/` 10, `tests/`·`scripts/` 13, §4.1).

PR 1이 지우는 주석의 경계: **PR 1이 더한 검사가 대신하는 문장만 지운다.** 같은 블록의 다른 문장(A·D⚠ 포함)은 PR 3·4에 남긴다.
PR 1 본문에 "분류표 B 행 → 검사(테스트 이름) 또는 D 재분류/이슈" 대응표를 싣는다. 대상은 순수 B 37행에 **섞인 분류(`B·D⚠` 등, 예 `w2.md:113`)도 더한다.** 위 목록의 검사마다 출처 행(`w*.md:줄`)을 적는다.

### PR 2 — 작은 C (코드 변경, 동작 동일)

- §4.3의 PR 2 행 전부.
- 타입 별칭으로 옮겨 주석을 없앤다: `jobs.py:68` `build_live_source` 서명, `align.py` `arbitrate`·`resolve_fragment` 인자(`speaker_arbiter`의 별칭 재사용). 검사기가 없으므로 이건 A 처리이고, B를 닫은 것으로 세지 않는다.
- 위 변경을 하다 결함이 드러나면 고치지 않고 이슈로 보낸다.
- PR 2 시작 전에 worker C 이슈를 등록하고, #219에 `MicSource` 위치를 더한다.

### PR 3·4 — 정리 (주석만)

- PR 3: w1·w2·w3 — 루트 모듈, `db/`, `audio/`
- PR 4: w4·w5 — `models/`, `evaluation/`, `pipeline/`
- 커밋을 셋으로 나눈다: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`.
- §4.3의 worker C 이슈·#219·#226~#228 자리의 주석에 이슈 번호를 단다. 정당화 문구는 지운다(결함 자리는 §2대로 주석을 둔다).
- 끊어진 참조(Task·Phase·R-n·P4-C·`fix round`·`Minor N`·`task-N-report.md`·"브리프"·라이브러리 줄 번호)는 grep으로 한 번에 훑는다. 분류표에 없던 것도 고친다. 지금도 유효한 스펙 절 참조(§6.6-b 등)는 남긴다.
- D⚠는 분류표 `w*.md`와 `codex-worker.md`의 **합집합**을 처리한다. 두 패스의 겹침이 약 15/95라서, 한쪽만 보면 절반 이상 놓친다.
- §4.5의 B✓ 확인을 한다.

## 6. 검증

PR마다:
- `uv run --directory be/worker ruff check .`
- `uv run --directory be/worker pytest -q`(Docker 필요). 테스트 수가 0이 아닌지 본다(memory: `pnpm worker:test -- <경로>`는 인자가 안 넘어간다. 개별 실행은 `uv run --directory be/worker pytest <경로>`).
- `pnpm --filter damwha-desktop run test -- tests/contracts/worker.test.ts`, `pnpm --filter damwha-be exec jest test/structure.spec.ts`. worker 문자열을 읽는 상대 테스트다.
- PR 1·2: §4.2의 위반 확인 기록. PR 3·4: §4.5의 B✓ 변이 표본 기록.
- codex 리뷰: PR 1·2는 "동작이 바뀌었는가 / 검사에 구멍이 있는가", PR 3·4는 "지운 주석 중 D였던 것".

마지막 PR 뒤:
- 루트 `pnpm build`·`pnpm test`·`pnpm lint`, `pnpm worker:test`.
- 적용 전후 비율을 같은 방식(`#` 줄 + AST docstring 줄, `damwha_worker/` 전체)으로 재서 결과 보고서에 남긴다. 측정 스크립트를 결과 보고서에 싣는다.

## 7. 완료 조건

- [ ] PR 1~4가 `dev`에 머지됐다.
- [ ] 분류표의 B 행마다 검사가 있거나, 없는 이유(D 재분류 근거 또는 이슈 번호)가 결과 보고서에 있다.
- [ ] 추가한 검사마다 위반 확인 기록이 PR 본문에 있다.
- [ ] §4.3의 C가 고쳐졌거나 해당 주석이 이슈 번호를 가리킨다.
- [ ] ruff `BLE001`·`RUF100`이 켜졌다. 남은 `noqa`는 모두 무언가를 억제한다(RUF100). 지시문 없는 넓은 `except`는 lint에 걸린다.
- [ ] A·B✓·D⚠ 처리 후 worker ruff·pytest, 루트 build·test·lint, desktop·be의 worker 대조 테스트가 통과한다.
- [ ] 결과 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-worker-comment-cleanup-results.md`에 적용 전후 비율과 분류별 처리 결과가 있다.

## 8. 빌더에게 남기는 것

- `test_structure.py`의 헬퍼 모양(주석 걷어내기, TS 리터럴 뽑기). 단 "못 찾으면 실패"는 지킨다. `T/test_model_specs.py`의 `_ts_list`는 첫 일치만 읽어(`re.search`) "두 개 이상이면 실패"를 지키지 않는다. 새 헬퍼는 일치 수를 센다.
- 단위 테스트를 기존 파일에 더할지 새 파일로 낼지. 기존 파일 옆이 기본이다.
- 분류표의 블록 판정이 틀렸다고 보면 그 자리에서 다시 분류하고 PR 본문에 적는다. 서브에이전트 판정 중 외부 사실에 기댄 것(예: `heartbeat.py:55` "psycopg 연결은 스레드 간 공유 불가")은 라이브러리 문서로 다시 확인한다.
