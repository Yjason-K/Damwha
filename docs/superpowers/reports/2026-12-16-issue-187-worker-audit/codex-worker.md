# 이슈 #187 — be/worker 주석 점검

기준 커밋 `f05ae9a8`과 작업 트리의 대상 소스가 일치함을 확인했다. Python 소스 75개 파일, 11,381줄을 대상으로 정적 점검했다. 파일 수정, 테스트·모델 실행, 환경 변수 출력은 하지 않았다.

**가장 먼저 볼 곳은 라이브 첫 프레임의 시각 보정, 잘못된 색인 payload의 재시도, 외부 DB 모드에서의 다운로드 상태 조회다.** 세 곳 모두 주석을 그대로 신뢰하면 동작 결함을 놓치게 된다.

이하 Python 경로는 `be/worker/damwha_worker/` 기준이다. `BE`는 `be/src/`, `DESK`는 `desktop/src/`, `FE`는 `fe/src/`다.

## 1. 디렉터리별 집계

| 디렉터리 | D⚠ | C |
|---|---:|---:|
| 루트 | 35 | 6 |
| `audio/` | 3 | 3 |
| `db/` | 13 | 0 |
| `evaluation/` | 0 | 0 |
| `models/` | 19 | 5 |
| `pipeline/` | 10 | 6 |
| **합계** | **80** | **20** |

연속된 설명이나 docstring 하나를 한 블록으로 셌다. D와 C에 동시에 해당하는 블록도 있다. 완료된 작업 번호는 요청대로 포함하되, 유효한 설계 문서 참조와 구별했다. 외부 라이브러리 내부의 줄 번호는 해당 버전 원본을 대조하지 않았으므로 집계에서 제외했다.

## 2. D⚠ 낡은 주석

### 루트 — 35블록

| 위치 | 주석의 주장 | 실제 및 근거 |
|---|---|---|
| `__main__.py:193` | DB 접속에 실패하면 화면은 준비됨 | 현재 desktop은 첫 ready 전 실패를 `not-ready`로 유지한다. `DESK/services/worker.ts:48-61` |
| `browser_guard.py:14` | 아무것도 import하지 않으며 mlx보다 먼저 사용 | `re`·`Callable`을 import한다. LLM은 mlx 서버를 먼저 import한다. `browser_guard.py:20-21`, `llm_entry.py:62-67` |
| `capabilities.py:32` | Phase 4 작업 참조 | 현재 PATH 계약은 `DESK/process/python-launcher.ts:59`에 구현돼 있다. |
| `config.py:29` | 감독자 Task 10 | 완료된 작업 번호. 실제 판정은 `DESK/services/model-readiness.ts:22` |
| `config.py:40` | Task 9b, `_wait_ready`가 같은 파일에 있고 판정처는 둘 | 함수는 `llm_server.py:226`에 있다. BE도 같은 판정을 한다. `BE/models/models-view.ts:18,82` |
| `config.py:80` | 라이브 시간 상한이면 stop처럼 finalize | 미봉인이면 `io_error`로 미리보기만 실패한다. `pipeline/live_session.py:303-335` |
| `config.py:115` | ffmpeg 설정 필드는 `.env` 운용용 사본 | 실제 실행은 `os.environ`만 조회한다. Settings가 읽은 `.env` 값은 전달되지 않는다. `pipeline/ffmpeg.py:40-43` |
| `contracts.py:98` | worker는 API의 모델 목록을 알 필요가 없음 | 모델 관리 도입 후 요약 카탈로그 사본을 보유한다. `models/specs.py:13-14,217-231` |
| `contracts.py:295` | 내부 변환 대상 v1/v2/v3 | v4~v6도 변환한다. `contracts.py:549-591` |
| `contracts.py:302` | parse 경로 v1/v2/v3 | 여섯 버전 모두 명시적으로 채운다. `contracts.py:514-591` |
| `contracts.py:323` | 잘못된 색인 차원은 PERMANENT | Pydantic 검증 예외가 미분류 TRANSIENT가 된다. `errors.py:162-176`, `dispatch.py:41-56` |
| `dispatch.py:20` | Phase 6b-3 작업 참조 | 현재 계약은 `db/queue.py:84-96`, `BE/database/migrations/026_job_interruptions.sql` |
| `dispatch.py:29` | 예외가 밖으로 나가지 않음 | `on_shutdown`·`on_failure`의 예외는 그대로 전파된다. `dispatch.py:39-56` |
| `dispatch.py:217` | heartbeat 진입 후 JobContext 구성 | context를 먼저 만든다. `dispatch.py:218-235` |
| `dispatch.py:231` | 소유권 상실을 감지하면 LLM을 내림 | managed 서버가 준비된 뒤 훅을 등록한 경우만 가능하다. `jobs.py:101-118,251,286`, `llm_server.py:160-166` |
| `embed_service.py:1` | API가 localhost로만 호출 | 비루프백 허용 설정이 있다. `BE/search/embed.client.ts:16-23` |
| `embed_service.py:27` | Task 10에서 writer 구별 | 구현 완료. `DESK/services/supervisor.ts:272`, `DESK/windows/status-view.ts:278` |
| `embed_service.py:96` | 훅 다음 지연 초기화 | 실제 main은 uvicorn 전에 모델을 선적재한다. `embed_service.py:101-106` |
| `errors.py:55` | `audio_device_failed`는 마이크 열기 실패 | 지원하지 않는 mic payload와 0바이트 녹음에도 쓴다. `jobs.py:463-468`, `pipeline/live_session.py:336-343` |
| `errors.py:77` | Phase 5가 만든 백오프 5회 | 기본 총 시도 5회, 백오프는 4회다. `BE/database/migrations/025_job_retry_policy.sql:8`, `dispatch.py:55` |
| `heartbeat.py:10` | 소유권 상실 시 훅을 정확히 한 번 호출 | 미등록 상태라면 호출 없이 종료한다. 이후 등록도 상실을 재전달하지 않는다. `heartbeat.py:29-43,69-71` |
| `heartbeat.py:46` | 훅 실패가 heartbeat 스레드를 죽이면 안 됨 | 성공·실패 모두 바로 루프를 끝낸다. `heartbeat.py:69-71` |
| `inventory.py:3` | 모듈과 의존성이 표준 라이브러리만 사용 | `db`, `core`를 import하며 psycopg에 의존한다. `inventory.py:31-33`, `db/core.py:16-18` |
| `jobs.py:8` | handler 여섯 개 | 여덟 개다. `jobs.py:475-487` |
| `jobs.py:51` | index job이 torch import를 피함 | BGE 실모델을 구성한다. 피하는 것은 STT 스택이다. `jobs.py:234-239`, `models/bge_embed.py:16,31-39` |
| `jobs.py:246` | 렌즈 실패는 job에 기록되지 않음 | job과 extraction_run 모두 실패 처리한다. `db/lenses.py:267-275` |
| `jobs.py:317` | 소유권을 1초마다 읽음 | 메인 루프에서 동기 전사·임베딩을 마친 뒤 검사하므로 최대 간격 보장이 없다. `pipeline/live_session.py:181-225,262-278` |
| `jobs.py:459` | 1초마다 스냅샷 교체 | 같은 동기 처리 경로에서 지연된다. `pipeline/live_session.py:262-275` |
| `lens_client.py:85` | 잘못된 kind와 primary_index를 `_map_indexes`에서 항목별 제거 | kind는 검증 전에 제거한다. 누락·타입 오류인 primary는 응답 전체 검증을 실패시킨다. `lens_client.py:129-145,164,372-377` |
| `llm_entry.py:3` | 직접 실행하지 않는 이유 둘, 하는 일 다섯, supervisor 다음 세 번째 writer | 브라우저 가드가 추가됐고 supervisor는 다운로드 훅을 설치하지 않는다. `llm_entry.py:53-68`, `__main__.py:292-294` |
| `llm_server.py:118` | 요청한 모델을 서빙하는 서버를 보장 | 기존 서버의 `/models` 응답이 있으면 모델 일치 확인 없이 재사용한다. `llm_server.py:124-130,256` |
| `llm_server.py:153` | 다운로드 유예 포함 최대 600초 | 다운로드 중 시간은 예산에서 빠진다. `llm_server.py:241,272-285` |
| `llm_server.py:300` | readiness 대기는 다운로드 유예 시 600초까지 | 같은 이유로 실제 벽시계 상한이 아니다. `llm_server.py:272-285` |
| `runtime_report.py:3` | Electron이 나중에 `--run-id=<uuid>`로 실행 | 이미 실행하며 실제 값은 `desktop-<uuid>`다. `DESK/process/python-launcher.ts:61`, `DESK/process/orphans.ts:44-45` |
| `summary_client.py:134` | speaker_id는 인덱스로 대체됨 | 이름이 없으면 speaker_id를 출력한다. `summary_client.py:143,153-154` |

### `audio/` — 3블록

| 위치 | 주석의 주장 | 실제 및 근거 |
|---|---|---|
| `wav_writer.py:76` | 자체 writer의 44바이트 헤더만 복구 | RIFF/WAVE/data 위치와 길이만 검사한다. fmt·채널·샘플 폭·생성 주체는 검사하지 않는다. `wav_writer.py:88-103` |
| `wav_writer.py:108` | WriterThread가 미리보기와 병렬로 정본을 기록 | 현재 API가 기록한다. `BE/live/live.service.ts:138-146,263`, `pipeline/live_session.py:11-13` |
| `wav_writer.py:132` | 세션 루프가 WriterThread.error를 확인 | 세션은 Capture.error만 확인한다. `pipeline/live_session.py:267-269,309-310` |

### `db/` — 13블록

| 위치 | 주석의 주장 | 실제 및 근거 |
|---|---|---|
| `__init__.py:1` | 워커의 모든 SQL | `pipeline/identify.py:82`, `index_meeting.py:33`, `extract_lenses.py:34`, `summarize_meeting.py:86`에도 SQL이 있다. |
| `core.py:31` | 공유 행 writer 둘 | 세 공유 키 모두 같은 스위치를 사용한다. `core.py:52,131,189` |
| `live.py:1` | Python에서 committed/sealed를 읽고 씀 | Python은 조회·검증만 한다. 쓰기는 `BE/live/live.repository.ts:64-69`, `live.service.ts:251-253` |
| `live.py:15` | reaper 이후 다른 worker가 live job 재claim | live는 무조건 failed다. `queue.py:138,147`, `BE/jobs/jobs.repository.ts:245,256` |
| `live.py:40` | stop 신호는 봉인 완료를 의미 | 실제 조건은 `stop_requested_at`뿐이다. `live.py:75-78`, `pipeline/live_session.py:282-299` |
| `live.py:53` | autocommit READ COMMITTED에서 두 SELECT가 서로 다른 상태를 볼 수 없음 | 각 문장이 별도 스냅샷을 볼 수 있다. 실제 구현은 단일 SELECT다. `core.py:22`, `live.py:67-71` |
| `live.py:117` | v5를 큐잉하고 스냅샷은 최대 1초 낡음 | 현재 v2 envelope는 v6을 전달하며 폴링 간격도 보장되지 않는다. `BE/contracts/job-payload.schema.ts:191,305-312`, `pipeline/live_session.py:265,355` |
| `meetings.py:98` | 미결합 라벨은 provisional 생성 | centroid가 없으면 생성하지 않는다. `meetings.py:110-125`, `pipeline/process_meeting.py:122-125` |
| `meetings.py:194` | 최초 처리 GC는 무효, 재처리 시 이전 provisional 제거 | 전역 GC이며 과거 버전 utterance 참조도 보존한다. `meetings.py:94-95,202-209` |
| `queue.py:1` | 도메인 테이블 변경은 mark_processing뿐 | reaper도 run·summary·meeting·speaker를 변경한다. `queue.py:151-181` |
| `queue.py:80` | Phase 4·6b-3 작업 번호 | 현재 계산 근거는 `queue.py:90-96`, `dispatch.py:25,55` |
| `queue.py:116` | 회수 SQL의 차이는 선택자뿐 | crash 회수는 백오프·오류·종속 행 값도 다르다. `queue.py:188-211` |
| `queue.py:231` | Phase 5 결과 번호, 자식 회수 직후 자기 고아 회수 | 현재 정상 종료·exit 3 경로는 호출하지 않는다. `__main__.py:243-256,161` |

### `models/` — 19블록

| 위치 | 주석의 주장 | 실제 및 근거 |
|---|---|---|
| `audio_io.py:1` | 모델 입력의 단일 진입점, 항상 FLAC | faster는 경로, MLX는 자체 load_audio, live는 WAV다. `whisper_faster.py:95`, `whisper_mlx.py:57,76`, `pipeline/live_session.py:124-129` |
| `bge_embed.py:20` | ECAPA와 같은 이유로 CPU 사용 | ECAPA의 명시적 사유는 MPS 연산 지원과 작은 속도 이득이다. `ecapa_embed.py:25-28` |
| `cache_scan.py:1` | bytes가 실제 `du` 사용량과 일치하고 인덱스가 있으면 shard 검사 | `st_size`를 합산하고 명세에 인덱스가 있을 때만 검사한다. `cache_scan.py:56-68,91-99` |
| `device.py:1` | HF 네트워크 실패는 미분류 | 별도 다운로드 분류가 있다. `errors.py:121-159,167-168` |
| `device.py:11` | torch import 실패는 TRANSIENT | ImportError는 PERMANENT다. `errors.py:169-170` |
| `disk.py:1` | embed·LLM의 디스크 부족은 서비스 기동 실패 | LLM 지연 적재 실패는 요청 중 job 오류로 전달된다. `llm_server.py:351-367,409-415` |
| `downloads.py:1` | 캐시가 차면 DB 연결 없음, shared state off에서도 연결 없음 | 캐시 판정 전에 readiness를 읽는다. `downloads.py:431-435,465`, `db/core.py:163` |
| `downloads.py:178` | 남은 failed는 실제 다운로드만 덮음 | 캐시 적재 성공과 번들 확인도 덮는다. `downloads.py:479-480,504-506`, `inventory.py:85-101` |
| `downloads.py:251` | 5분 무진행이면 중단 표시 | 현재 120초다. `DESK/services/model-readiness.ts:22,148`, `BE/models/models-view.ts:18,82` |
| `downloads.py:333` | stall=0은 apply_hf_limits 실행 전을 의미 | 설정값 0도 가능하고 실제 감시를 끈다. `config.py:125`, `downloads.py:573,815` |
| `downloads.py:420` | 감시에 버려진 다운로드만 판별, off면 False | 모든 `model_download_failed:`를 잡으며 off 가드가 없다. `downloads.py:431-442`, `errors.py:157-159` |
| `downloads.py:446` | 온라인 폴백은 캐시 미스 예외에만 발생 | 이전 실패 접두사 또는 내부 호출의 누적 misses도 사용한다. `downloads.py:465-474,722-723` |
| `downloads.py:486` | Task 9·11, 여기만 전체 적재 성공을 보고 | 번들 검사만으로도 ready를 기록한다. `pipeline/model_jobs.py:55-63`, `inventory.py:95-101` |
| `downloads.py:559` | daemon이라 종료를 막지 않고 세 소비자가 즉시 종료 | `--once`는 종료 교착 때문에 hard exit을 쓴다. LLM 요청 스레드는 별도다. `__main__.py:474-493`, `llm_server.py:356-367` |
| `downloads.py:726` | 비문자열 repo까지 사전 디스크 점검 | `isinstance(_repo, str)` 조건으로 제외한다. `downloads.py:738-743` |
| `ecapa_embed.py:38` | 한 job이 한 파일만 처리 | live job은 세그먼트별 임시 파일을 재사용한다. `pipeline/live_session.py:182-194,223,239` |
| `registry.py:1` | build_models는 `__main__.main()` 안에서만 import | 실제 import 위치는 `wiring.py:11-14` |
| `registry.py:23` | v1/v2/v3 정규화 | v1~v6이다. `contracts.py:514-591` |
| `whisper_faster.py:1` | non-Apple-Silicon용 | Apple Silicon에서도 CPU 설정이면 선택한다. `registry.py:25-32,65-72` |

### `pipeline/` — 10블록

| 위치 | 주석의 주장 | 실제 및 근거 |
|---|---|---|
| `align.py:10` | 겹침 없는 짧은 발언은 재귀속 제외 | arbiter가 True면 겹침 없이도 흡수한다. `align.py:110-125` |
| `align.py:184` | 끝에 1.0을 한 번 보고 | segments가 비면 보고 없이 반환한다. `align.py:191-192,211-212` |
| `ffmpeg.py:140` | 라이브 외 파일에는 복구가 무효 | 모든 원본에 적용하며 다른 WAV도 수정할 수 있다. `audio/wav_writer.py:88-103` |
| `ffmpeg.py:164` | ecapa_embed의 soundfile.read | 실제 호출은 `models/audio_io.py:39`, `models/ecapa_embed.py:46-52` |
| `live_segmenter.py:1` | prepare_stt_spans와 같은 최소 길이 규칙 | 배치에는 최소 길이 필터가 없다. `stt_spans.py:16-27`, `live_segmenter.py:101` |
| `live_session.py:1` | 매초 검사, 오류 전부 PERMANENT | 동기 추론으로 검사 지연 가능. 미분류 예외는 TRANSIENT로 기록되지만 재시도만 금지된다. `live_session.py:262-278`, `jobs.py:338-342`, `errors.py:175` |
| `model_jobs.py:80` | 삭제 실패는 모두 PERMANENT, 재시도 없음 | handler는 TRANSIENT 재시도 정책을 상속한다. API가 `maxAttempts: 1`로 제한한다. `jobs.py:404-409`, `BE/models/models.service.ts:174-179` |
| `progress.py:18` | 첫·마지막 unit은 항상 보고 | 분모는 clip 수, faster 콜백은 segment 수다. `process_meeting.py:158-160`, `models/whisper_faster.py:106-108`, `progress.py:90-93` |
| `stage.py:1` | 세 파이프라인 공통 | 여덟 job type에서 사용한다. `extract_lenses.py:32`, `summarize_meeting.py:116`, `live_session.py:156`, `model_jobs.py:49,87` 등 |
| `process_meeting.py:129` | 5초 미만 클러스터를 접음 | cosine 0.5 미만과 centroid 없는 라벨은 남긴다. `cluster_merge.py:29,83-93` |

## 3. C — 우회 정당화

정상적인 장애 격리, 설계된 재시도 예산, 외부 라이브러리 제약 자체는 제외했다. 아래는 자체 구현을 개선하거나 중복·예외를 없앨 여지가 있는 경우다.

| 위치 | 우회하는 것 | 처리안 | 난이도 |
|---|---|---|---|
| `__main__.py:19` | 공개 진입점이라는 이유로 F401 억제 | 명시적 재수출 또는 호출처 import 이전 | 소 |
| `__main__.py:94` | 종료 회수를 위한 0.5초 반복 wait | 신호 전달 책임과 blocking wait 분리 검증 | 소 |
| `__main__.py:234` | spawn 직후 신호 유실을 작은 창이라 수용 | holder 등록 직후 shutdown 재확인 | 중 |
| `config.py:115` | 실행과 분리된 설정 사본 유지 | Settings에서 실행 경로까지 일관되게 전달 | 소 |
| `jobs.py:452` | 미래 시스템 오디오용으로 미사용 mic 구현 보존 | 실험·참조 코드 분리, 의존성 정리 | 중 |
| `llm_server.py:173` | 호출부 변경을 피하려 별도 DB 연결 생성 | 연결 공급자 주입 후 소유권·timeout 명시 | 중 |
| `audio/source.py:5` | 미래 구현을 위한 추상화 | 실제 사용하는 frame source 계약으로 제한 | 소 |
| `audio/tail_source.py:31` | 파일 생성 순서 경쟁을 60초 대기로 흡수 | API가 파일 생성 후 claim 가능하게 전이 | 중 |
| `audio/tail_source.py:35` | 봉인 후 파일 부족을 10초 유예 | 봉인·동기화 계약 검증 후 지연 근거 재측정 | 중 |
| `models/bge_embed.py:49` | 문서의 14행 인용을 유지하려 상수 배치 고정 | 문서를 심볼 참조로 변경 | 소 |
| `models/bge_embed.py:62` | 같은 이유로 E402 억제 | import를 상단으로 이동 | 소 |
| `models/downloads.py:420` | 중단 여부를 오류 문자열 접두사로 추정 | 구조화된 중단 사유 또는 캐시 완전성 사용 | 중 |
| `models/downloads.py:611` | 크기 미상·동시 쓰기를 1.2배로 흡수 | 미상 크기와 예약량 분리, 경계 테스트 | 중 |
| `models/whisper_mlx.py:6` | 미래 chunking용 미사용 설정 보존 | `config.py:79` 제거 또는 실제 연결 | 소 |
| `pipeline/live_session.py:22` | API의 분리된 stop·seal 쓰기를 가정 | 현행 원자적 전이와 이전 버전 호환 정책 분리 | 중 |
| `pipeline/live_session.py:63` | 위 경쟁에 대한 60초 상한 | 불가능 상태의 명시적 오류 전이 정의 | 소 |
| `pipeline/live_session.py:283` | 동일한 봉인 대기 예외를 루프에 구현 | 입력 상태 판정 함수로 통합 | 중 |
| `pipeline/live_session.py:255` | 불필요한 skip_to(0)을 피하려 첫 점프 무시 | 첫 예상 위치를 FRAME_MS로 초기화 | 소 |
| `pipeline/live_session.py:277` | DB 오류를 무시하고 이전 스냅샷 유지 | 연결 복구 또는 연속 실패 상한 도입 | 중 |
| `pipeline/ffmpeg.py:25` | heartbeat가 멈춘 프로세스를 계속 유지해 6시간 상한 사용 | 진행 감시와 절대 상한 분리 검토 | 대 |

참고로 `config.py:148`의 `type: ignore`에는 정당화 문구가 없다. BLE001·SIM115 억제는 현재 `be/worker/pyproject.toml`의 ruff 선택 규칙에도 포함되지 않는다. 억제 주석 전체를 일괄 C로 세지는 않았다.

## 4. 곁가지 — 동작 결함

### 확정 — 정적 재현 경로 확인

**① 라이브 첫 seek 이후 미리보기 타임스탬프 오류**

- worker가 늦게 시작해 이미 60초 분량이 확정된 상태로 첫 프레임을 읽는다.
- `audio/tail_source.py:168-184`에서 약 30초 위치로 이동한다.
- `pipeline/live_session.py:255-261`은 첫 프레임의 점프를 무시한다. `live_segmenter.py:40,46`은 0부터 누적한다.
- 다음 점프 전까지 미리보기 시각이 약 30초 앞당겨진다.

호출처 `jobs.py:319-335`, 설계 `docs/superpowers/specs/2026-09-05-live-recording-browser-capture-design.md:513-537`, `be/docs/live-session.md:16-21` 대조. 기존 테스트의 점프는 두 프레임 이후다(`be/worker/tests/test_live_session.py:212`).

**② 잘못된 색인 차원이 재시도 예산을 소모**

`search_embedding_dim`을 1024 이외로 설정하면 `config.py:84`가 허용하고 `db/meetings.py:217-231`이 그대로 enqueue한다. `contracts.py:326`에서 검증에 실패한 뒤 `errors.py:162-176`에서 TRANSIENT로 분류되어 `dispatch.py:55-56`이 재큐잉한다.

`BE/contracts/job-payload.schema.ts:141`, `005_search_hardening.sql:11`, `be/docs/superpowers/specs/2026-06-26-damwha-search-design.md:87`은 모두 1024 고정이다. 설정 검증과 payload 검증 예외 분류를 함께 고치는 것이 적절하다.

**③ 외부 DB 모드에서도 다운로드 훅이 DB를 읽음**

`DAMWHA_SHARED_STATE=off`인 외부 모드에서 훅 설치 후 모델 적재를 시작하면 `_last_attempt_was_abandoned`가 연결을 열고 readiness를 읽는다. `models/downloads.py:295-306,431-442,465,918`, `db/core.py:163-165`.

`DESK/config/config.ts:221`과 Phase 4 설계 §6.9의 **쓰기 차단은 유지된다.** 깨지는 것은 주석의 연결 미생성·캐시 우선 보장이다. 외부 DB에 남은 실패 값이 로컬 캐시 선택에도 영향을 줄 수 있다.

### (?) — 추가 검증 필요

| 후보 | 재현 경로 및 근거 |
|---|---|
| 라이브 화자 임베딩 오염 | embed 이후 DB 저장 실패 → seq 미증가 → 다음 클립이 같은 경로 사용 → ECAPA가 이전 파형을 반환. `pipeline/live_session.py:182,192,212-239`, `models/ecapa_embed.py:48-52` |
| 소유권 상실 후 미리보기 INSERT | 추론 중 reaper가 live job을 failed로 변경 → 다음 폴링 전에 INSERT. `db/live.py:94-101`에 소유권 조건이 없다. `pipeline/live_session.py:212,274` |
| 업로드 WAV 원본 변형 | 일반 업로드 WAV의 선언 길이가 실제보다 크면 normalize가 원본을 수정·절단할 수 있다. `BE/meetings/meetings.service.ts:133-147`, `pipeline/ffmpeg.py:143`, `audio/wav_writer.py:88-103` |
| LLM 취소 유실 | 서버 준비 중 heartbeat가 소유권 상실 감지 → 훅 없이 종료 → 이후 훅 등록. `heartbeat.py:34-43,69-71`, `jobs.py:251,286` |
| DISK_FULL 감지 경쟁 | event 검사 직후 stderr 감지와 요청 완료가 겹치면 `done.wait()`에서 빠져나와 event를 재검사하지 않는다. `llm_server.py:405-416` |
| 캐시 우선 오판 | 일반 네트워크 실패도 중단된 다운로드로 판단해 완전한 캐시를 건너뛸 수 있다. `models/downloads.py:442,465-467`, `errors.py:157-159` |

위 여섯 건은 코드상 경로가 있으나 실제 발생 조건이나 의도된 예외 범위를 모두 검증하지 못했다.

## 5. B 후보 — 패키지 간 계약 대조

확인한 테스트에서 직접적인 양쪽 소스 대조를 찾지 못한 후보들이다.

| 계약 | 대조 위치 |
|---|---|
| 공유 설정 키 두 개 | `db/core.py:42,179` ↔ `BE/system/capabilities.ts:77`, `BE/models/model-inventory.ts:12` |
| heartbeat 기본값과 배너 stale 배수 | `config.py:76` ↔ `FE/features/meeting/ui/live-banner.tsx:29` |
| 요약 언어 전체 집합 | `contracts.py:36` ↔ `packages/contracts/src/index.ts:95` |
| STT 자동 감지 예약어 | `models/base.py:14` ↔ `packages/contracts/src/index.ts:60` |
| 라이브 PCM 시간 환산·헤더 길이 | `audio/source.py:21-24`, `audio/tail_source.py:27-28`, `pipeline/live_session.py:60` ↔ API·FE PCM 상수 |

반면 `model_readiness` 키, embed writer, run-id 접두사, ready 로그, 90/120초 관계, 디스크 부족 문구는 `desktop/tests/contracts/worker.test.ts:17-64`에서 이미 대조한다. 이를 중복 후보로 올릴 필요는 없다.