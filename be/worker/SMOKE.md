# Local smoke (real ML models) — Task 14

Not a CI test. Loads gated/heavy models; run by hand on a machine with the
`models` extra installed, ffmpeg, and Docker.

## One-time setup

1. **Accept the pyannote license** (logged into HF):
   - https://huggingface.co/pyannote/speaker-diarization-community-1

   This smoke script runs outside the desktop app, so it always loads
   diarization from the Hugging Face hub, not the app's bundled model — that's
   why it needs a token here even though the shipped app doesn't.
2. **Set your HF token** in `worker/.env`:
   ```
   HF_TOKEN=hf_xxx...
   ```
3. **Install the model deps** (already done if `uv sync --extra models` ran):
   ```
   cd worker && uv sync --extra models
   ```
4. **Pre-cache models** (optional; first real run downloads them anyway):
   ```
   uv run python scripts/download_models.py
   ```

The STT backend follows the job payload's `devices.stt`: `gpu` runs `mlx-whisper`
(Apple Silicon), `cpu` runs `faster-whisper`.

## Option A — scripted end-to-end (recommended)

Spins a throwaway pgvector Postgres, seeds a meeting + job, runs the real
pipeline on your audio, prints the speaker-attributed timeline:

```
uv run python scripts/smoke_process_meeting.py /path/to/2speaker.wav
# CPU-only embedder/diarizer: add --device cpu
```

Expect: `outcome: committed`, `meeting: status=done`, one utterance per
diarized turn with text, and the diarized speakers listed as unidentified
clusters (no speakers enrolled in a throwaway DB).

### Enroll + identify smoke

Verifies the enrollment and auto-identification paths with real models:

```
uv run python scripts/smoke_enroll_identify.py <enroll_audio> <meeting_audio>
```

It (1) enrolls a speaker from `enroll_audio` (real ECAPA → voiceprint, speaker
`ready`), (2) processes `meeting_audio` and reports whether the enrolled speaker
matched any diarized cluster (cross-recording — informational), and (3) does a
deterministic check: registers a real diarized cluster centroid as a voiceprint
and confirms `identify` matches it. Expect `[1] ENROLL: PASS` and
`[3] DETERMINISTIC IDENTIFY: PASS`.

> **Enrollment quality:** `enroll_speaker` embeds the *whole* sample as one
> voiceprint. Enroll from a **clean single-speaker clip** (~10–30 s of one
> person), not a full multi-speaker meeting — a multi-speaker clip yields a
> muddy averaged embedding that won't identify reliably. (That's why the
> cross-recording step can report "did not match" when enrolling from a meeting.)

## Option B — full stack via the Plan 1 API

1. Run Postgres (pgvector) + apply migrations (`pnpm be:migrate`).
2. `pnpm be:dev` (NestJS API).
3. `POST /meetings` with a 2-speaker audio file → creates a queued job.
4. `uv run python -m damwha_worker` (the real worker) → claims + processes.
5. `GET /meetings/:id` → speaker-attributed utterance timeline; `status=done`.
6. Enrollment: `POST /speakers` with a sample → `uv run python -m damwha_worker`
   → `GET /speakers/:id` shows `enrollment_status=ready`. Re-process a meeting
   with that speaker present to see auto-identification.

## Search indexing + embed service (Phase 2 addition)

### One-time: build the custom Postgres image

The search feature requires `pg_bigm` (Korean trigram FTS) alongside `pgvector`.
Build the combined image once before running any integration tests or the full stack:

```bash
# from be/ (the damwha-be package root)
docker build -t damwha/postgres-bigm:pg16 docker/postgres-bigm/
```

Or just `pnpm db:up` from the monorepo root (or `docker compose up -d` from `be/`) — the `postgres` service
builds and tags the same `damwha/postgres-bigm:pg16` image and runs it.

### Install search model deps

bge-m3 is included in the `models` extra:

```bash
cd worker && uv sync --extra models
```

### Start the embed service

The embed service exposes bge-m3 over HTTP (localhost RPC only):

```bash
cd worker
uv run uvicorn damwha_worker.embed_service:app --host 127.0.0.1 --port 8100
```

First load downloads / warms the bge-m3 model — expect **30–90 s** on first
start (subsequent starts use the local cache). Confirm it's ready:

```bash
curl -s http://127.0.0.1:8100/health | python3 -m json.tool
```

### Startup order (full stack)

Start services in this order; each step must be healthy before the next:

1. **Postgres** (`damwha/postgres-bigm:pg16`) + `pnpm be:migrate`
2. **Embed service** — wait for `/health` → `{"status":"ok"}`
3. **Lens LLM 서버** (렌즈 추출 / 요약이 쓴다 — 둘이 같은 서버) — 아래 "렌즈 추출 LLM" 참고.
   워커보다 먼저 띄우면 슈퍼바이저 기동 로그에 서빙 중인 모델이 찍힌다.
4. **NestJS API** — `pnpm be:dev`
5. **Python worker** — `uv run python -m damwha_worker`

The `uv run python -m damwha_worker` command launches a **supervisor parent process** that does not import heavy ML libraries. When a job is available, the parent spawns a child subprocess (`python -m damwha_worker --once`) to process a single job, waits for it to complete, and reclaims the next job. The child exits after processing, allowing the OS to fully reclaim its GPU memory (MLX, torch). This is the core mechanism to prevent OOM from GPU memory accumulation across jobs. When confirming smoke with BGE-M3 CPU embedder or MLX memory caps, verify that both the `index_meeting` (embedding) and `process_meeting` (speech models) paths complete OOM-free.

### Search smoke (Option B extended)

After a meeting is processed (`status=done`), trigger search indexing:

```bash
# reindex all un-indexed meetings
curl -s -X POST http://localhost:3000/api/meetings/reindex-missing | python3 -m json.tool

# hybrid search (BM25 + dense RRF)
curl -s 'http://localhost:3000/api/search' \
  -H 'Content-Type: application/json' \
  -d '{"q":"검색어","limit":10}' | python3 -m json.tool
```

`index_meeting` jobs are processed by the same worker poll loop. A failed index
job marks only the job (not the meeting) as failed — the meeting remains `done`
and searchable via BM25 alone until the dense index is rebuilt.

## 프리셋별 스모크 (spec 2026-07-13 processing-settings)

Payload v3가 단계별 디바이스(`devices.{diarization,stt}`), whisper 모델, 요약
LLM(`summary_model`)을 실어 나른다. STT 백엔드는 payload에서 파생된다:
`devices.stt: gpu` → `mlx-whisper`, `cpu` → `faster-whisper` (int8). 프리셋
정의는 `src/settings/presets.ts` (`PRESET_REVISION='2026-08-12.3'`).

각 프리셋에 대해: `PUT /settings/processing`으로 프리셋 설정 → 짧은 오디오 업로드
→ job 완료(`status=done`) 확인. (또는 업로드 시 multipart `processing`
JSON-string 필드 / reprocess JSON body로 job별 오버라이드.)

- **light**: whisper `small` + STT `cpu`(faster-whisper) — **ARM Mac에서
  faster-whisper CPU 경로가 실제로 도는지 확인** (이전엔 플랫폼 마커로 설치 자체가
  안 됐음; 지금은 전 플랫폼 설치).
- **standard**: `large-v3-turbo` + STT `gpu`(mlx).
- **quality**: `large-v3` + STT `gpu`(mlx).
- v3 payload의 `models.devices`/`preset`이 job 행에 그대로 박혔는지 psql로 확인:
  ```sql
  SELECT payload->'models'->'devices', payload->'models'->>'preset'
    FROM job WHERE type='process_meeting' ORDER BY created_at DESC LIMIT 1;
  ```
- 프리셋별 요약 모델 — light → `mlx-community/Qwen3.5-4B-8bit` /
  standard → `-9B-8bit` / quality → `-27B-8bit`. `mlx_lm.server`는 `--model`로
  띄운 것 외의 repo도 요청 시 HF에서 받아 로드하므로 미리 받아둘 필요는 없지만,
  **첫 요약 job이 다운로드 시간만큼 길어지고 모델 스왑이 일어난다.** repo명이
  틀리면 그 프리셋의 요약 job은 PERMANENT로 실패한다.
- 요약 완료 후 기록된 모델을 확인한다:
  `psql "$DATABASE_URL" -c "SELECT model, status FROM meeting_summary ORDER BY updated_at DESC LIMIT 1"`
- (선택) `devices.diarization: cpu` custom으로 pyannote CPU 경로 1회. 어떤 개별
  필드든(language만 바꿔도) preset은 `custom`으로 전환된다.
- tiny/base/small/medium 신규 모델은 여기서 처음 다운로드·추론된다 — repo 이름은
  `whisper_mlx.py::_REPO`에 실재 확인됨(HF 200); 여기서는 다운로드/추론 자체를 검증.
  미리 캐시하려면 `WHISPER_MLX_REPOS=...` 로 `download_models.py` 실행.

> **GPU 미가용 시**: payload가 `gpu`를 요청했는데 MPS가 없으면 job은
> `gpu_unavailable`로 **PERMANENT 실패**한다 — CPU 폴백 없음(재현성 보존).

## 렌즈 추출 LLM (`extract_lenses`)

`lens_client.py`와 `summary_client.py`는 **OpenAI 호환 chat-completions 서버**면
무엇이든 붙는 범용 어댑터이고, 둘은 `LENS_LLM_BASE_URL` **하나를 공유**한다
(모델명만 각자 갖는다). Ollama 의존성은 없다 — 서버는 `mlx_lm.server` 하나만 띄운다.
요약 모델명은 카탈로그(`@damwha/contracts`의 `SUMMARY_MODELS`)로 고정돼 있고, 그 값이
`mlx_lm.server`가 그대로 받는 **HF repo id**다.

mlx-lm은 **따로 깔지 않는다.** `mlx-lm==0.31.3`이 워커의 `models` extra에 고정돼 있고
(Apple Silicon 한정), 워커는 PATH의 `mlx_lm.server` 콘솔 스크립트가 아니라 자기
인터프리터로 `-m damwha_worker.llm_entry`를 띄운다(Electron Phase 4 스펙 §6.2 — 그
모듈이 `--run-id` 토큰을 걷어내고 같은 프로세스에서 `mlx_lm.server.main()`을 부른다).

```bash
uv sync --extra models      # mlx-lm·mlx·mlx-whisper가 여기 들어 있다
```

**기본값(`LENS_LLM_MANAGED=true`)에서는 서버를 직접 띄울 필요가 없다.** 렌즈/요약
자식이 job 직전에 payload의 모델로 아래 명령과 같은 프로세스를 띄우고, job이 끝나면
SIGTERM으로 내린다(`llm_server.py`). 큐가 빈 동안 모델이 메모리를 쥐고 있지 않게 하는
것이 목적이다 — 8bit 27B는 ~28GB고, 상시 띄워두면 무관한 `process_meeting`이 도는
동안에도 whisper와 나란히 그 메모리를 잡고 있다. 대가는 job당 모델 로드 1회다(렌즈와
요약은 `persist`가 같이 큐잉하므로 한 쌍이면 2회).

서버를 직접 띄워 찔러 보고 싶으면 그렇게 해도 된다 — **이미 떠 있는 서버를 발견하면
워커는 그걸 남의 것으로 보고 재사용만 하고 죽이지 않는다.**

```bash
mlx_lm.server --model mlx-community/Qwen3.5-4B-8bit \
  --chat-template-args '{"enable_thinking":false}' \
  --host 127.0.0.1 --port 8000
```

`--chat-template-args`로 서버 기본값도 추론 off로 맞춘다. 클라이언트가 요청마다
같은 값을 보내므로(아래 함정) 이 플래그 없이도 동작하지만, 서버를 직접 찔러 볼 때
기본값이 일치해 있는 편이 헷갈리지 않는다. 워커가 띄울 때도 같은 플래그를 붙인다.

```
# worker/.env — LENS_LLM_BASE_URL은 필수다(기본값 없음). 나머지는 config.py 기본값과 같다.
# 워커가 이 URL의 host:port로 서버를 띄우므로 포트가 명시돼 있어야 한다.
LENS_LLM_BASE_URL=http://127.0.0.1:8000/v1
LENS_LLM_MANAGED=true      # false면 예전처럼 사람이 띄운 서버를 그대로 쓴다
LENS_LLM_MODEL=mlx-community/Qwen3.5-4B-8bit
SUMMARY_LLM_MODEL=mlx-community/Qwen3.5-4B-8bit

# be/.env (API) — 값이 job payload에 각인되므로 워커와 반드시 같아야 한다
LENS_LLM_MODEL=mlx-community/Qwen3.5-4B-8bit
SUMMARY_LLM_MODEL=mlx-community/Qwen3.5-4B-8bit   # 카탈로그 밖 값이면 API가 아예 부팅하지 않는다
```

**`--model`로 띄운 것과 다른 repo를 요청하면** `mlx_lm.server`가 그 자리에서 HF에서
받아 로드하고 기존 모델을 내린다. 워커가 띄울 때는 payload의 모델을 그대로 `--model`로
주므로 스왑이 나지 않는다. **수동으로 띄운 서버를 재사용하는 경우엔** 렌즈와
요약(= light 프리셋)을 같은 repo로 맞춰 두는 게 좋다. standard/quality 프리셋으로
요약하면 9B/27B를 그때 받는다.

확인:

```bash
# 1) 워커 기동 로그 — 슈퍼바이저가 GET {LENS_LLM_BASE_URL}/models를 1회 확인한다
#    managed(기본): INFO ... is worker-managed — started per lens/summary job
#    managed=false + 떠 있음:  lens/summary LLM at ... serving: mlx-community/...
#    managed=false + 안 떠 있음: WARNING ... is unreachable — ... jobs will retry...
#    어느 쪽이든 워커는 정상 기동한다 (process_meeting은 LLM을 쓰지 않는다).
uv run python -m damwha_worker

# 2) 실제 추출
curl -s -X POST http://localhost:3000/api/meetings/<id>/lenses/extract   # status=done인 회의
# run/job이 done이 되고 lens_item + lens_evidence가 생기는지 확인

# 3) managed 경로 확인 — job 도는 동안에만 프로세스가 보이고, 끝나면 사라진다
watch -n1 'pgrep -fl mlx_lm.server'
```

managed=false에서 서버가 없을 때의 실패 경로: `httpx.RequestError` →
`llm_request_failed`(TRANSIENT) → 지수 백오프로 requeue → `max_attempts`(기본 3)
소진 후 job `failed`. 회의는 `done`을 유지한다. managed=true에서 서버를 못 띄우면
`llm_server_start_failed` — base URL에 포트가 없거나, `LENS_LLM_SERVER_BIN`을 채웠는데
그 값이 PATH에도 파일로도 없으면 PERMANENT(즉시 실패). 기동 타임아웃·조기 종료면
TRANSIENT(재시도)다. 비워 둔 기본값에서는 PATH를 보지 않는다 — 같은 인터프리터로
`-m damwha_worker.llm_entry`를 띄우므로, 이 실패가 나면 그 환경에 mlx-lm이 없는 것이다.

**브라우저 금지 가드** (spec 2026-10-08 §3.8). LLM 서버는 `mlx_lm.server`의 `--allowed-origins` 기본값 `*` 때문에
아무 웹페이지가 읽을 수 있었다. `llm_entry`가 서버를 띄우기 전에 `llm_guard.py`가 `APIHandler`의 메서드를 제자리에서
감싸, `Origin`·`Sec-Fetch-Site`가 실린 요청과 loopback·bind 이름이 아닌 `Host`를 403으로 거부하고 CORS 헤더를 내지 않는다.
`_set_cors_headers`가 `--allowed-origins`의 유일한 소비자라 워커는 그 플래그를 넘기지 않는다. 덮지 않는 것:
`LENS_LLM_SERVER_BIN` 탈출구와 이미 떠 있던 서버의 재사용. mlx-lm을 올리거나 바꿀 때는
`be/worker/tests/test_llm_guard.py::test_real_mlx_server_path_is_guarded`를 models venv에서 돌린다 — `APIHandler`의 모양이
바뀌면 가드가 `RuntimeError`로 기동을 거부한다.
embed 서비스(`embed_service.py`)도 FastAPI 미들웨어 `_refuse_browsers`로 같은 `browser_guard` 규칙을 적용한다 —
`Origin`·`Sec-Fetch-Site`가 실리면 403, `Host`는 loopback이거나 설정한 `embed_service_host`여야 한다.

함정 다섯:

- **추론(thinking)을 끄는 키는 런타임마다 다르다 — 그래서 둘 다 보낸다.** Ollama는
  `reasoning_effort`를 읽지만 `mlx_lm.server`는 그 키를 **조용히 무시**하고
  `chat_template_kwargs`만 본다(`server.py`가 CLI `--chat-template-args` 위에
  `.update`로 덮는다). Qwen3.5의 chat template은 `enable_thinking`이 정의되지 않으면
  `<think>`를 열어 사고를 시작하므로, 두 클라이언트 모두
  `chat_template_kwargs={"enable_thinking": false}`를 함께 보낸다 — 안 읽는 키는
  무시되니 어느 런타임에 붙어도 안전하다. 이게 빠지면 커밋 `13dd6ae`가 Ollama에서
  겪은 증상 — 사고에만 수 분(398초), 사고 토큰이 `max_tokens` 예산을 잠식해 JSON이
  잘림 — 이 그대로 재현된다.
- **생성 길이 상한은 클라이언트가 바디로 보낸다**(`LENS_LLM_MAX_TOKENS`, 기본 8192).
  `mlx_lm.server`의 `--max-tokens` 기본값은 **512**라 서버 기본값에 맡기면 회의 하나
  분량의 JSON도 못 담고 배열 중간에서 잘린다 — `finish_reason=length`로 끝나고
  `llm_invalid_response`(`Unterminated string…`) PERMANENT 실패가 된다. 바디 값이
  서버 CLI 기본값을 덮으므로 서버를 어떻게 띄웠는지와 무관하게 동작한다.
- **`mlx_lm.server`는 요청의 `model` 필드를 무시하지 않으며, 별칭을 걸 방법이 없다.**
  받은 이름을 그대로 repo id/로컬 경로로 해석하므로 Ollama 태그 표기(`qwen3.5:4b-mlx`)를
  보내면 `Repo id must use alphanumeric chars…`로 거부당한다. 유효한 repo명이거나
  `default_model`(요청에서 `model`을 아예 생략했을 때의 기본값 — `--model`로 띄운
  모델에 매핑된다)이어야 한다. `server.py`의 `_model_map`에는 그 한 항목뿐이라 CLI로
  별칭을 추가할 수 없다 — **요약 모델 카탈로그를 HF repo id로 적는 이유가 이것이다.**
- **API는 `.env`를 부팅 시 1회만 읽는다**(`src/main.ts`의 `import 'dotenv/config'`).
  `nest start --watch`는 소스 변경에만 반응하므로 `.env`를 고쳤으면 **실제로 재시작**해야
  한다(`touch`는 tsc incremental이 건너뛴다). 안 하면 API가 옛 `LENS_LLM_MODEL`을
  payload에 계속 각인한다.
- **`response_format`은 로컬 런타임에서 권고사항이다.** 모델이 nullable 필드를 통째로
  생략하므로 `LensCandidate`의 `assignee_speaker_id`/`due_at`은 기본값 `None`을 갖는다
  (생략 = 명시적 null). `extra="forbid"`는 유지되므로 없는 필드를 지어내는 것은 여전히
  거부된다. `reasoning_effort` 같은 미지원 키는 서버가 조용히 무시한다.

## 화자 식별 품질 측정 (`scripts/eval_speaker_id.py`)

**`IDENTIFY_THRESHOLD`/`IDENTIFY_SUGGEST_THRESHOLD`는 이 도구로 정한다 — 감으로 바꾸지 말 것.**
DB만 읽는 읽기 전용 도구다(SELECT만 발행). `meeting_cluster.centroid`가 이미 저장돼 있으므로
모델도 오디오도 없이 식별 정책 전체를 오프라인 리플레이할 수 있다.

```bash
cd worker
# 기본: health(위생) + scoring(EER) + policy(F1 리플레이)
uv run python scripts/eval_speaker_id.py --labels scripts/eval_speaker_labels.json

# 임계값 실측: 각 클러스터 발화를 교대로 반씩 갈라 재임베딩 → 라벨 없이
# 동일화자/다른화자 분포를 얻는다. 모델 extra + 회의 normalized.wav 필요.
uv sync --extra models
uv run python scripts/eval_speaker_id.py --halves --thresholds 0.5,0.6,0.7,0.8
```

- **정답 라벨**은 `scripts/eval_speaker_labels.json` — `"<meeting_id>/<diar_label>": "<사람>"`.
  일부만 채워도 되고, 없는 클러스터는 scoring/policy에서 빠진다(health에는 남는다).
  `_`로 시작하는 키는 파일 자체 메모로 취급돼 무시된다.
- **`--halves`의 동일화자 점수는 낙관적이다.** 두 반쪽이 같은 녹음을 공유하므로 실제
  회의 간 매칭보다 높게 나온다. **다른화자 최댓값을 자동 연결의 하한**으로 읽고,
  동일화자 최솟값은 상한으로만 쓴다.
- **policy 표의 F1은 `threshold`만 움직인다.** 제안 밴드에 든 클러스터도 자기 화자를
  새로 만들기 때문에 파티션이 바뀌지 않는다. 밴드는 사용자에게 무엇을 보여줄지만 정한다.
- 미해결 이슈(구버전 잔존 화자·회의 내 병합·발화 0건 클러스터)와 centering을 기각한
  근거는 `docs/backlog.md`의 "화자 식별 — RC3/RC4/RC5 후속" 항목에 있다.

## 화자 분할 품질 측정 (`scripts/eval_diarization.py`)

과분할(한 사람이 여러 라벨) / 과소분할(여러 사람이 한 라벨)은 위 두 도구로는 안 보인다 —
`eval_speaker_id.py`는 회의 **간** 동일성, `eval_stt.py`는 텍스트만 본다. 이 도구는 직접
들으며 만든 정답 RTTM과 대조해 DER에 더해 **purity/coverage**를 낸다:

- **purity ↓ = 사람이 합쳐짐(과소분할)**, **coverage ↓ = 사람이 쪼개짐(과분할)**.
  DER 하나로는 둘 다 confusion으로 뭉뚱그려진다.
- `ref/hyp speakers` 수 차이가 가장 빠른 감.

```bash
cd worker
# 사용자가 실제 보는 결과(diarize + 클러스터 병합 + align) 채점 — DB 읽기 전용
uv run python scripts/eval_diarization.py --ref refs/mtg_10.rttm --meeting mtg_10 --from 600 --to 2400
# 파이프라인 후처리 없이 모델만 채점 — pyannote 출력을 RTTM으로 덤프해서
uv run python scripts/eval_diarization.py --ref refs/mtg_10.rttm --hyp raw_mtg_10.rttm
```

- 정답은 회의 전체 말고 **20~30분 창**만 라벨하고 `--from/--to`(초)로 자른다. 창 밖은 양쪽 다 무시.
- RTTM 한 줄 = 한 턴: `SPEAKER <mtg> 1 <start_s> <dur_s> <NA> <NA> <사람> <NA> <NA>`.
  Audacity 라벨 트랙(start\tend\tlabel TSV)은
  `awk -F'\t' '{printf "SPEAKER m 1 %.2f %.2f <NA> <NA> %s <NA> <NA>\n",$1,$2-$1,$3}'`로 변환.
- 정답 파일은 `worker/refs/`에 두고 gitignore — 회의 음성 자체가 개인 데이터다.
- 파이프라인의 과분할 보정 상수(`pipeline/cluster_merge.py`의 cosine 0.85 / 발화 5초 / 바닥 0.5,
  `pipeline/align.py`의 `MERGE_GAP_MS` 1.5초)는 이 도구의 coverage/purity로 조정한다 — 감으로 바꾸지 말 것.

## STT 품질 측정 (`scripts/eval_stt.py`)

전사 백엔드/모델/가드 조합을 하나의 wav에 대해 돌리고 참조 스크립트와 CER/WER을
비교한다. 파이프라인 밖에서 STT만 격리해 재는 용도 — 프로덕션 수치는 항상 DB의
`utterance`로 확인한다(아래 "실측" 참고).

```bash
# 오디오 + 참조 자막 준비 (수동 자막이 있는 영상이면 --write-subs 사용)
yt-dlp -x --audio-format wav -o "audio.%(ext)s" --write-auto-subs \
  --sub-langs ko --sub-format json3 <URL>
ffmpeg -y -i audio.wav -ac 1 -ar 16000 -f wav audio16k.wav

cd worker
uv run --with jiwer python scripts/eval_stt.py \
  --wav /path/audio16k.wav --json3 /path/ref.ko.json3 --outdir /path/out \
  --runs turbo,large,faster,pipeline        # 기본값: 넷 다

# Qwen3-ASR(mlx-audio)까지 재려면 --with를 하나 더 준다
uv run --with jiwer --with mlx-audio python scripts/eval_stt.py \
  --wav ... --json3 ... --outdir ... --runs turbo,qwen17,qwen06
```

- 기본 동작은 프로덕션 경로와 같다 — Silero VAD → `prepare_stt_spans` → 그 구간만
  디코딩. `--full-file`을 주면 VAD를 건너뛰고 전체 파일을 전사하므로
  **clip_timestamps 가드만 분리**해서 잴 수 있다(디코딩 파라미터 가드는 어댑터
  모듈 상수라 항상 켜져 있다). 그래서 `--full-file`은 아래 표의 "가드 없음" 행이
  **아니라** "가드, 전체 파일" 행이다 — 무가드 수치는 어댑터 상수를 손으로 고쳐야
  나온다.
- `qwen17`/`qwen06` 런은 두 플래그와 무관하게 **항상 전체 파일**을 전사하고
  `full_file: true`를 결과에 남긴다. Qwen3-ASR엔 `clip_timestamps` 대응물이 없다.
- 한국어는 띄어쓰기 차이가 WER을 지배한다 — **CER을 주 지표로** 본다.
- **유튜브 자동 자막은 ground truth가 아니다**(구글 ASR 출력). 절대 정확도가 아니라
  런 사이 *상대* 비교로만 쓴다. 실제로 아래 실측에서 참조 쪽이 "크리스토퍼 놀란"을
  "논란"으로 적었다.
- `jiwer`는 dev 의존성이 아니라 `--with jiwer`로 넘긴다(이 스크립트 전용).

### 실측 (2026-08-09, 한국어 강연 17분, 단일 화자)

| 조건 | 모델 | CER | 비고 |
|---|---|---|---|
| 가드 없음, 전체 파일 | turbo | 3.98% | 깨끗한 오디오 최저 |
| 가드 없음, 전체 파일 | large-v3 | 8.18% | |
| 가드 없음, 파이프라인 | large-v3 | **21.27%** | `ithmion` 반복 루프 발생 |
| 가드, VAD clip | turbo | 5.07% | |
| 가드, VAD clip | large-v3 | 8.21% | |
| 가드, 전체 파일 | turbo | 7.68% | decode 파라미터만 |
| 가드, 파이프라인(DB) | turbo | 5.22% | |
| 가드, 파이프라인(DB) | large-v3 | 5.53% | |

세 가지가 확인됐다:

1. **한국어에서 `large-v3`가 `large-v3-turbo`보다 낫지 않다.** 평균이 비슷할 뿐
   아니라 런 간 분산이 크다(large-v3 5.53↔8.21 vs turbo 5.07↔5.22). 무가드
   large-v3가 같은 오디오에서 8.18%↔21.27%로 널뛴 것은 temperature fallback의
   비결정성 때문이다. 전역 기본 프리셋을 `standard`(turbo)로 둔 근거.
2. **환각 가드는 세트로만 의미가 있다.** turbo에 decode 파라미터만 걸면 3.98% →
   7.68%로 오히려 나빠진다(`condition_on_previous_text=False`의 문맥 손실).
   VAD clip이 이를 되돌려 5.07%가 된다. 하나만 떼지 말 것.
3. **가드는 공짜가 아니다.** 깨끗한 오디오에서는 무가드가 여전히 1.2%p 낮다.
   회의 녹음(BGM·잡음·다화자)의 참사 리스크와 맞바꾼 값이다.

남은 알려진 한계: 발화 없는 BGM 구간(예: 아웃트로)에서 유령 발화가 붙을 수 있다.
`hallucination_silence_threshold`는 무음 기준이라 음악에는 걸리지 않는다. 실측에서
해당 utterance의 confidence는 0.18–0.46으로 본편(0.92–0.98)과 뚜렷이 갈렸다 —
다만 conf가 만능은 아니다. 위 21.27% 케이스의 반복 루프는 conf 0.95였다.

### 실측 (2026-08-13, Qwen3-ASR 도입 검토, 같은 오디오/참조)

`mlx-community/Qwen3-ASR-{1.7B,0.6B}-bf16`을 mlx-audio로 돌려 turbo와 비교했다.
2026-08-09와 **같은 wav·같은 영상의 자막**을 썼다(참조는 그날 것이 남아있지 않아
`yt-dlp`로 재수집).

| 조건 | 모델 | CER | WER | 시간 |
|---|---|---|---|---|
| 전체 파일 | qwen17 | **4.59%** | 18.71% | 148.1s |
| 가드, VAD clip | turbo | 5.22% | 21.26% | 70.1s |
| 전체 파일 | qwen06 | 5.72% | 19.96% | 86.9s |
| 가드, 전체 파일 | turbo | 7.68% | 23.71% | 49.0s |

turbo 두 줄은 2026-08-09의 5.07%/7.68%를 재측정한 것이다 — 전체 파일은 소수점까지
일치했고, VAD clip은 5.07%→5.22%로 재현 오차가 있다.

1. **Qwen3-ASR 1.7B가 프로덕션 turbo보다 낫다.** 5.22% → 4.59% (상대 12% 감소).
   같은 전체 파일 조건끼리면 7.68% → 4.59%지만, 그쪽 turbo 수치는
   `condition_on_previous_text=False`의 문맥 손실이 섞인 값이라 과대평가다.
2. **0.6B는 turbo와 동급이다.** 표기 규약 차이가 CER을 0.5%p씩 흔든다 — 0.6B만
   숫자를 한글로 풀어쓴다("1177년"→"천백칠십칠 년"). 참조의 숫자를 한글로 바꿔
   다시 재면 순위가 뒤집힌다(turbo 5.74% / qwen17 5.09% / qwen06 5.17%).
   **qwen17만 두 표기 조건 모두에서 1등**이다. 0.6B를 쓸 이유는 없다.
3. **시간 비교엔 편향이 있다.** turbo의 `elapsed_s`는 모델 생성을 포함하고 qwen은
   `generate()`만 잰다. 그걸 감안해도 qwen17은 turbo의 2배가량 느리다.

### 실측 (2026-08-13, 실제 회의 녹음 29분, 다화자)

위 강연은 단일 화자·깨끗한 오디오라 실사용처와 성격이 다르다. 실제 회의 녹음
(참조 전사 없음, 로컬 파일)으로 turbo(프로덕션 경로)와 qwen17을 다시 비교했다.
참조가 없으므로 CER은 못 낸다 — 대신 **텍스트만으로 판정 가능한 파국적 실패**를
셌다. VAD 207 span, 발화비율 91.9%.

| | turbo | qwen17 |
|---|---|---|
| 전체 문자 | 11,919 | 8,325 |
| 반복 루프 문자 | 3,783 (**31.7%**) | 8 (0.1%) |
| 루프 제거 후 | 8,136 | 8,317 |
| 전사 시간 | 287.3s | 218.7s |

**turbo가 이 오디오에서 반복 루프로 무너진다.** 5개 구간에서 각각 약 223단어의
리터럴 `CON`이 쏟아졌고(전체 4,429단어 중 1,109개 = 25%), 각 구간의 실제 오디오는
0.3–2.3초에 불과하다. 1,109개 중 **1,045개가 길이 0초** — 오디오 시간을 안 쓰고
디코더가 토큰 상한까지 루프를 돈 것이다. 207 clip 중 5개가 그렇게 됐다.

1. **confidence로 못 거른다.** 루프 단어의 max confidence가 0.97–0.98이다.
   2026-08-09의 "반복 루프는 conf 0.95였다"와 같은 양상이며, 이번엔 더 높다.
   `hallucination_silence_threshold`도 무음 기준이라 걸리지 않는다.
2. **루프를 걷어내면 두 모델의 실질 분량이 같다**(8,136 vs 8,317자). 같은 회의를
   비슷한 밀도로 받아썼고 turbo만 쓰레기를 덧붙였다는 뜻이다.
3. **속도도 여기선 qwen17이 빠르다**(218.7s vs 287.3s). 강연과 반대인데, turbo는
   clip마다 개별 호출하므로(207회) span이 많아질수록 오버헤드가 커진다.
4. 루프 외 불일치 블록 194개(4자 이상)는 이 시점엔 참조가 없어 판정하지 못했다 —
   아래 "참조 확보 후 재측정"에서 뒤집힌다.

**이건 Qwen 도입과 무관하게 현재 프로덕션의 결함이었다.** `CON` 단어들은 정상
타임스탬프를 달고 나오므로 `build_utterances`가 화자에 배정한다. 원인 규명과 수정은
아래 참고.

### 반복 루프의 근본 원인과 수정 (2026-08-13)

**원인 — upstream Whisper의 안전망 두 개가 같은 성질 하나에 함께 무력화된다.**
짧은 VAD span은 30초 창으로 패딩되어 대부분 무음이 되므로 `no_speech_prob`가 높다.
`mlx_whisper/transcribe.py`에서:

- `237-241`: `compression_ratio > 2.4`가 "too repetitive"로 `needs_fallback=True`를
  걸지만, 바로 다음 분기가 `no_speech_prob > 0.6`이면 `needs_fallback=False`로
  되돌린다. **temperature fallback이 아예 돌지 않는다.**
- `301-309`: 그러면 무음으로 스킵될 차례인데, 반복 루프는 `avg_logprob`이 높아
  `should_skip=False`가 되어 살아남는다.

즉 "모델이 쓰레기를 확신한다"는 성질 하나가 두 방어를 동시에 뚫는다. 관측된 단어당
confidence 0.96–0.98이 그 값이다. 반복 횟수 223/111/55는 전부
`sample_len = n_text_ctx // 2 = 224`(`decoding.py:419`) 토큰 상한에 도달한 결과이며,
토큰 수가 다른 단어일수록 횟수가 줄 뿐이다(`max`=1토큰→223, `넣은`=2→111,
`반죽을`=4→55). **`faster_whisper/transcribe.py:1513,1223`에 같은 로직이 있으므로
`devices.stt=cpu`는 회피로가 아니다.**

**기각한 수정: `no_speech_threshold=None`.** 반복 판정은 살아나지만 무음 스킵도 함께
꺼진다. 회의 루프는 run당 2.2건→0.33건으로 줄었으나 강연 CER이 5.07% → 8.82%로
악화됐다(단어 1994→2220, 무음 구간 환각). 두 효과가 한 파라미터에 묶여 있어 분리할
수 없다 — 값을 1.1로 올려도 None과 같고, 낮추면 fallback이 아예 죽는다.

**채택한 수정: `pipeline/stt_repetition.py::drop_repetition_loops`.** 어댑터 출력에서
축퇴 구간만 제거한다. 판정은 두 조건을 모두 요구한다.

- 동일 텍스트 **6회 이상 연속**. 회의 전사 4개(약 14,000단어) 실측에서 정상 반복의
  최대는 5회였고 **6–10회는 0건**, 그 위는 11/55/111/218/222/223으로 전부 루프였다.
- **초당 5단어 초과**. 루프는 55–223단어를 1–3초에 몰아넣는다(65–147단어/초). 이
  조건 덕분에 "네"를 3초에 걸쳐 여섯 번 말한 경우는 남는다.

교차 검증: 루프 안 단어의 93.8%가 길이 0초인 반면 루프 밖은 0.7%였다.

**검증 결과**

| | 수정 전 | 수정 후 |
|---|---|---|
| 회의 루프 span (run당) | 2, 2, 1, 4, 2 | **0, 0, 0** |
| 회의 단어 수 | 3351, 3405, 3213 | 3124, 3099, 3099 |
| 강연 CER | 5.07% / 5.22% | 5.27% |
| 강연 단어 수 | 1997 | 1998 |

강연에서 단어 수가 그대로인 것은 **깨끗한 오디오에서 필터가 발동하지 않는다**는
뜻이다(오탐 없음). 회의에서 줄어든 단어 수는 제거된 루프 크기와 일치한다.

남은 한계: 루프는 **비결정적**이라 같은 파일·같은 파라미터로도 매 run 다른 span에서
터진다(격리 호출 72회에서는 0건, 207-clip 배치에서는 run당 1–5건). 필터는 결과를
걷어낼 뿐 발생 자체를 막지 못하므로, 발생률이 오르면 다시 볼 것.

### 회의 오디오 재측정 — 참조 확보 후 (2026-08-13)

같은 회의 녹음의 Clova Note 전사를 확보해 CER을 냈다. **참조 자체가 ASR 출력이라**
유튜브 자동 자막과 같은 한계다 — 절대 정확도가 아니라 상대 비교로만 읽는다. 다만
turbo/qwen과 독립된 제3의 엔진이므로 한쪽에 편향될 이유는 없다. 참조 8,583자
(화자·시각 줄과 `clovanote.naver.com` 푸터 제거 후).

| 전사 | run별 CER | 평균 |
|---|---|---|
| turbo 수정 전 | 30.65 / 45.78 / 27.33 / 68.08% | **42.96%** |
| turbo 수정 후 | 25.20 / 27.80 / 24.93% | **25.98%** |
| qwen17 | 26.19 / 26.19 / 26.19% | **26.19%** |

1. **반복 루프 수정이 회의 CER을 42.96% → 25.98%로 낮춘다**(상대 40% 감소). 루프
   개수뿐 아니라 전사 품질로도 수정 효과가 확인됐다.
2. **qwen17의 회의 우위는 turbo의 결함이 만든 착시였다.** 26.19%는 수정 후 turbo의
   범위(24.93–27.80%) 안이고 평균으로는 0.21%p 뒤진다. 루프를 고치자 격차가 사라진다.

| 오디오 | turbo (수정 후) | qwen17 |
|---|---|---|
| 강연 17분 · 단일 화자 | 5.22% | **4.59%** |
| 회의 29분 · 다화자 | **25.98%** | 26.19% |

**실사용처에서는 동률이다.** Qwen이 이기는 것은 깨끗한 단일 화자 오디오뿐이고, 그
대가로 2배 느린 디코딩과 ForcedAligner 2단 체인이 붙는다 — 도입 근거가 약해졌다.

Qwen에 유리한 관측 하나: **qwen17은 3회 모두 12,293자·CER 26.19%로 동일**했다.
turbo는 같은 조건에서 2.9%p 퍼진다. payload 재현성을 설계 가치로 두는 이 저장소에서
무의미한 차이는 아니지만, 3회로 결정성을 단정할 수는 없다.

### Qwen3-ASR 도입의 남은 관문

**word timestamp가 없다.** mlx-audio의 `STTOutput.segments`는
발화 구간이 아니라 청크 경계다(`chunk_duration` 기본 1200s). 30초 슬라이스가
세그먼트 1개(`start=0.0, end=30.0`)로 나오는 것으로 확인했다. `align.build_utterances`가
단어 중점으로 화자를 배정하므로(`_segment_for`), 이대로는 `Transcriber` 프로토콜을
만족시킬 수 없다. 채우려면 `Qwen3-ForcedAligner-0.6B`를 2단으로 얹어야 하고, 그쪽은
5분 제한이 있어 VAD span 단위 정렬이 강제된다. 그래서 `eval_stt.py`의 qwen 경로는
`Transcriber`가 아니라 텍스트만 돌려주는 `qwen_transcribe()`로 두었다.

### 짧은 소음 clip의 상투구 환각 (2026-09-30)

**증상.** 기침·웃음·키보드·숨소리처럼 1초 안팎(관측 0.7–1.4초)인 VAD clip에서
large-v3-turbo가 유튜브 자막 맺음말을 뱉는다 — "감사합니다.", "시청해주셔서
감사합니다.", "다음 영상에서 만나요.", "한글자막". 회의 중간에 맥락 없는 "감사합니다."
발화로 나타난다.

**기존 방어가 못 거른 이유 (mtg_17 재현).**

- VAD: 소음도 발화 구간으로 잡혀 clip으로 들어온다.
- `hallucination_silence_threshold=2.0`: 앞뒤 2초+ 무음이 있어야 돈다. clip은 VAD 구간
  + 200ms 패드라 거기에 못 미친다.
- 내장 무음 스킵(`no_speech_prob > 0.6` **그리고** `avg_logprob < -1`): VAD clip 207개
  (세그먼트 707개) 전부에서 `no_speech_prob`가 0.000이었다. 환각 세그먼트의
  `avg_logprob`도 -0.31 ~ -0.98로 -1을 넘는다.

반복 루프(위)와는 반대 모양이다 — 루프는 확신(0.96–0.98)한 쓰레기였고, 이쪽은
**확신하지 못한** 상투구다.

**채택한 수정: `pipeline/stt_stock_phrases.py::drop_stock_hallucination`.** Whisper
세그먼트 하나를 단위로, 두 조건을 모두 요구한다.

- 공백·문장부호를 걷어낸 세그먼트 전체가 상투구(`STOCK_PHRASES`)의 반복·연쇄다.
  "도와주셔서 감사합니다"처럼 문장의 일부인 상투구, "감사합니다만" 같은 부분 일치는
  남긴다.
- 세그먼트의 **가장 높은** 단어 확률이 `MAX_CONFIDENCE=0.8` 미만이다.

**검증 결과**

| | 단어 확률 | 결과 |
|---|---|---|
| mtg_17 상투구 단독 세그먼트 9개 | 0.10 – 0.72 | **제거** |
| mtg_17 나머지 세그먼트 698개 | — | 무변경 |
| mtg_6 실제 인사 "함께해 주셔서 감사합니다" | 0.98 | 유지 |

남은 한계: 기준값 0.8은 회의 **두 건**의 관측(환각 최대 0.72, 실제 인사 0.98) 사이에서
정했다. 0.8 이상으로 나온 환각은 통과하고, 0.8 미만으로 작게 말한 진짜 "감사합니다"는
잘린다. 두 어댑터가 버린 세그먼트를 워커 로그에 남기므로
(`stt dropped N stock-phrase segment(s): ...`) 오탐은 거기서 본다. 상투구 목록도 관측된
것뿐이다 — 새 문구는 재현 사례가 나왔을 때 더한다. `bench_stt_batching.py`는 같은
필터를 걸고 `dropped_by_stock_filter`로 제거량을 따로 보고한다.

## 라이브 세션 (`live_session`, 설계 2026-09-05)

**워커는 이제 writer가 아니라 reader다.** 실제 사용자 흐름은 브라우저가 마이크로 녹음해 API에
초당 업로드하고, API가 그 바이트를 라이브 WAV에 append·봉인(`sealed_bytes`)하면, 워커의
`TailSource`가 그 파일을 따라 읽으며 미리보기를 낸다 — 아래 `--tail`이 이 경로를 브라우저·API
없이 흉내낸다. `--mic`는 워커가 이 Mac의 마이크를 직접 여는 **옛 경로**이고, 지금은 시스템 오디오
구현체를 붙일 때를 위한 참조 경로로만 남아 있다(`AudioSource` 프로토콜이 `TailSource` 말고 다른
구현도 지탱한다는 증거).

```bash
uv sync --extra models          # sounddevice 포함
uv run python scripts/smoke_live_session.py --tail ~/x/16k-mono.wav --seconds 60
                                 # <path>의 PCM을 새 파일에 실시간 append하며 TailSource로 미리보기
uv run python scripts/smoke_live_session.py --file ~/x/16k-mono.wav  # 완결 파일을 실시간 속도로
uv run python scripts/smoke_live_session.py --mic --seconds 60      # 참조 경로: 마이크 60초 뒤 자동 stop
```

**실제 기기 스모크(브라우저 녹음)는 코드가 아니라 사람이 브라우저에서 확인해야 한다.** 절차:

```bash
pnpm db:up && pnpm be migrate
pnpm worker            # 별 터미널
pnpm dev               # 별 터미널
```

1. `http://localhost:5173`을 브라우저로 연다.
   **“녹음 시작”은 두 번 눌러야 한다** — 첫 클릭은 `checkCaptureSupport()` 게이트(장치 목록을
   받아 마이크 선택 콤보를 띄운다), 두 번째가 실제 시작이다. 이걸 모르면 “버튼을 눌렀는데
   아무 일도 안 일어난다”로 오해한다.
2. **AudioWorklet이 실제로 로드되는지 본다.** `pcm-worklet.ts`는 `ctx.audioWorklet.addModule()`로
   로드되는 별도 컨텍스트라 jsdom으로는 실행 자체가 안 된다(jsdom에 `AudioContext`가 없다) —
   `pnpm fe build`가 초록불이어도 이 경로가 브라우저에서 실제로 도는지는 전혀 증명하지 않는다.
   `?worker&url` 트랜스파일이 깨지면(예: 원본 `.ts`가 그대로 복사되는 회귀) 콘솔에
   `SyntaxError`/`addModule` reject가 뜨고 녹음이 시작되지 않는다 — 개발자 도구 콘솔을 열어
   두고 녹음 시작 버튼을 눌러 에러가 없는지 확인한다(`be/docs/backlog.md`의 "AudioWorklet 로딩"
   결정 기록 참고). 그 회귀만은 이제 자동으로도 잡힌다: `pnpm fe build && pnpm fe verify:worklet`이
   빌드 산출물 `fe/dist/assets/pcm-worklet-*.js`를 `node:vm`으로 평가해 begin/flush 프로토콜까지
   확인한다. **다만 vm 통과는 브라우저 `addModule()` 증명이 아니다** — 이 단계는 여전히 사람이 한다.
2-1. **권한 거절 경로를 먼저 본다** (설계 §6). 브라우저 사이트 설정에서 마이크를 **차단**으로
   두고 녹음 시작을 누른다. 합격 기준은 화면이 아니라 서버다: `POST /meetings/live`가 **한 번도
   찍히지 않고**(API 로그) `meeting` 행이 늘지 않아야 한다. 캡처 준비가 회의 생성보다 먼저이므로
   권한 거절은 빈 `recording` 회의를 만들 수 없다 — 만들었다면 그 순서가 깨진 것이다.
   끝나면 권한을 원래대로 되돌린다.
3. 녹음 시작 → 1분 말하기 → 종료. 발화가 화면에 흘러오는지, 지연이 얼마인지 본다(실측을 아래
   표에 적는다).
4. `meetings/<id>/live.wav`가 자라는지, 종료 후 `ffprobe`로 duration이 실제와 맞는지 본다.
4-1. **바이트 회계를 맞춰 본다** (설계 §3). 이 네 등식이 라이브 녹음의 정본 계약이고, 하나라도
   어긋나면 확정 경계가 새고 있다는 뜻이다.

   ```sql
   SELECT m.id, m.status, m.duration_ms, m.capture_error,
          j.committed_bytes, j.sealed_bytes
   FROM meeting m JOIN job j ON j.meeting_id=m.id
   WHERE j.type='live_session' AND m.id = 'mtg_NN';
   ```

   - `physical_size = 44 + committed_bytes = 44 + sealed_bytes`
   - WAV `data` 청크 크기 = `sealed_bytes`
   - `duration_ms = floor(sealed_bytes / 32)`
   - `ffprobe` duration = `duration_ms / 1000`, 16 kHz · mono · 16-bit

   stop 요청 헤더도 같이 본다: `X-Audio-Offset`은 마지막 확정 경계(청크 크기의 배수),
   `X-Final-Offset − X-Audio-Offset`이 flush가 건져 온 자투리(32,768 미만)다.
   갭은 `X-Capture-Elapsed − sealed_bytes/32`이고, 이게 임계값을 넘으면 `capture_gap`이 붙는다.
5. 종료 후 회의가 `uploaded` → `processing` → `done`으로 가는지 본다.
6. `meeting.capture_error`를 조회해 **NULL**인지 본다(`psql`이든 API 응답이든). 정상 녹음인데
   이 값이 채워져 있으면 `X-Capture-Elapsed`가 캡처 시각이 아니라 전송 시각으로 새고 있다는
   뜻이다(설계 §3.3.2가 막으려던 오탐 `capture_gap`) — 시계를 되짚어 원인을 찾는 대신 이 한
   줄이 곧바로 잡아낸다.
7. **크래시 테스트:** 녹음 중 API를 `kill -9`하고 다시 띄운다. 브라우저가 409로 재동기화하고
   이어지는지 본다.
8. **탭 닫기 테스트:** 녹음 중 탭을 닫고 90초 뒤 회의가 `uploaded` + `capture_error=producer_abandoned`가
   되는지 본다.
9. **워커 사망 테스트(미리보기만 죽는다, 설계 §4.1–4.2):** 녹음 중 워커에 `SIGTERM`을 보낸다.
   합격 기준은 세 가지다 — (a) 그 뒤로도 `POST /live/audio`가 계속 **200**이고
   `committed_bytes`가 청크 크기만큼 계속 는다, (b) `job.status='failed'`이고
   `error.code='worker_shutdown'`인데 `meeting.status`는 여전히 `recording`이다,
   (c) 그 상태에서 종료를 누르면 워커가 없으므로 **API가 finalize**하고
   `capture_error='preview_worker_lost'`가 붙는다. 워커를 다시 띄우면 정본 처리가 이어지고,
   그때 `meeting.error`는 NULL이 되지만 **`capture_error`는 남아 있어야 한다** — 이 필드가
   `error`와 따로 있는 이유가 그것이다.
10. **(retired) 배포 형상(API 컨테이너 + 호스트 워커)을 따로 봤다.** 개발은 API·워커가 같은
   호스트에서 같은 디렉터리를 보지만, 걷어낸 셀프호스팅 배포는 컨테이너가 쓴 파일을 호스트
   워커가 bind mount로 읽었다. 확인할 것은 컨테이너의 append가 확정한 prefix를 호스트가
   **제때** 보는가였다 — 그 배포 자체가 없어졌으므로 지금은 항목 기록으로만 남긴다.

- 로그의 `latency_ms=`가 세그먼트 끝 → `live_utterance` INSERT 지연이다. 실측(날짜, 머신, 값)을 아래에 적는다.
- 식별 결합 기준은 `suggest_threshold`(0.6)다. bind(0.8)와의 적중률 비교는 `eval_speaker_id.py`
  방식으로 같은 클립을 두 기준에 돌려 여기 기록한다 — 설계 §2.8을 되돌릴 근거가 된다.
- **`sealed_bytes`가 EOF의 권위다, 파일 크기가 아니다.** `TailSource`는 헤더의 크기 필드를 읽지
  않고 `job.sealed_bytes`(1초 폴링)가 오기를 기다린다 — 상세는 `docs/worker-architecture.md`
  "라이브 세션 자식" 절.
- **`--file`/`--mic`는 스스로 봉인하지 않는다 — `IO_ERROR`로 끝나는 게 정상이다.** 둘 다
  `job.sealed_bytes`를 아무도 쓰지 않으므로, 소스가 자연히 끝나면(`--file`의 EOF) 또는 stop
  요청 뒤 60초(`STOP_WITHOUT_SEAL_SECONDS`)가 지나면(`--mic`) `run_live_session`이 PERMANENT
  `io_error`로 끝난다 — 이건 스모크 스크립트가 봉인 계약을 흉내내지 않기 때문이지 버그가 아니다.
  이 계약을 실제로 만족시키는 건 `--tail`뿐이다(내부에서 `job.sealed_bytes`를 직접 찍는다).
- **프레임을 한 개도 못 잡은 세션은 finalize하지 않고 PERMANENT `audio_device_failed`로 실패한다.**
  `discarded`로 끝내는 방안도 검토했지만, `discarded`는 어떤 job도 완료 처리를 하지 않는 경로라
  회의가 `recording`에 계속 머문다 — `meeting_single_recording_idx`가 동시 녹음을 하나로
  제한하므로, 그 상태로 남으면 이후의 모든 녹음 시작이 막힌다.
- `MicSource`의 stop 신호 큐는 `frames()`가 아니라 생성자에서 만든다. 캡처가 시작되기도 전에
  `stop()`이 먼저 오는(즉시 취소) 경쟁에서도 신호가 버려지지 않게 하기 위해서다.

### 실측

| 날짜 | 머신 | STT | latency_ms (중앙값/최대) | 비고 |
|---|---|---|---|---|
| 2026-09-05 | Apple M4 Pro, 48GB, macOS 26.6.2 | large-v3-turbo (mlx, gpu) | 5147 / 7356 | `--file`, 실제 회의 녹음 아님(공개 강연 클립) 60초, 4 세그먼트(4219/4360/5934/7356ms). `--mic`는 이 환경에 마이크 권한을 부여할 수 없어(비대화형 에이전트 세션) 실행하지 못했다 — 실행 경로는 `--file`과 캡처 스레드만 다르다. |
| 2026-09-06 | Apple M4 Pro, 48GB, macOS 26.6.2 | large-v3-turbo (mlx, gpu) | 1428 / 2767 | `--tail`(같은 강연 클립 60초를 새 파일에 1초 청크로 실시간 append, `TailSource`로 미리보기), 4 세그먼트(2767/1389/1467/1030ms), `skips=0`, `outcome=committed`. `--file`보다 훨씬 낮다 — 표본 4개뿐이고 두 실행의 시스템/모델 warm-up 상태가 달라 이 차이의 원인은 이 데이터만으로 가르지 못한다. 같은 세션에서 `--mic`도 실행됐다: 이번엔 마이크 권한 프롬프트 없이 스트림이 열렸다(과거 실측 시점과 환경이 달라진 것으로 보인다) — 다만 위 "`--file`/`--mic`는 스스로 봉인하지 않는다" 대로 `stop` 60초 뒤 `io_error`로 끝났다. |
| 2026-09-07 | Apple M2, 16GB, macOS 26.0 (Darwin 27.0.0) | large-v3-turbo (mlx, gpu) | 측정 안 함 | **실기기 브라우저 스모크**, commit `585e358`, Chromium 152, 실제 MacBook Pro 내장 마이크. 세 회의: `mtg_29`(개발 서버 :5173), `mtg_30`(프로덕션 빌드 `pnpm fe preview` :4173), `mtg_31`(워커 SIGTERM 테스트). 바이트 회계는 셋 다 정확히 맞았다 — 아래 표. latency는 조용한 방이라 발화 세그먼트가 거의 안 생겨 의미 있는 표본을 못 얻었다(전사 품질이 아니라 프로토콜 검증이 목적이었다). |

#### 2026-09-07 브라우저 스모크 바이트 회계

실행 시각 2026-09-07 14:29–14:35 KST · commit `585e358` · macOS 26.0(Darwin 27.0.0), Apple M2 16GB ·
Chromium 152 · 마이크 = MacBook Pro 내장(실제 권한 부여) · **개발 호스트 형상**(API·워커 모두 호스트).

| 회의 | 경로 | physical | committed = sealed | data 청크 | duration_ms | ffprobe | stop 자투리 | 갭 | capture_error |
|---|---|---|---|---|---|---|---|---|---|
| `mtg_29` | 개발 서버 :5173 | 1,432,876 | 1,432,832 | 1,432,832 | 44,776 | 44.776s | 23,808 B (offset 1,409,024 = 43×32,768) | 4 ms | NULL |
| `mtg_30` | 프로덕션 빌드 :4173 | 1,534,764 | 1,534,720 | 1,534,720 | 47,960 | 47.960s | 27,392 B (offset 1,507,328 = 46×32,768) | 44 ms | NULL |
| `mtg_31` | 프로덕션 빌드 + 워커 SIGTERM | 1,260,076 | 1,260,032 | 1,260,032 | 39,376 | 39.376s | — | — | `preview_worker_lost` |

셋 다 `physical = 44 + committed = 44 + sealed`, `data 청크 = sealed`,
`duration_ms = floor(sealed/32)`, ffprobe 16 kHz·mono·16-bit가 정확히 성립했다.
`mtg_29`/`mtg_30`의 stop 자투리는 32,768 미만이고 마지막 확정 경계는 청크 크기의 배수다 —
설계 §3.4·§7의 "flush로 건진 나머지를 stop 본문에 싣는다"가 실제로 그 모양으로 일어났다.

**`mtg_31`(워커 SIGTERM)이 §4.1–4.2를 통째로 태운 회의다.** 워커를 죽인 뒤(프로세스 0개)
`POST /live/audio`가 **15번 더 전부 200**이었고 `committed_bytes`가 491,520 → 983,040으로
정확히 15 × 32,768만큼 늘었다. job은 `failed`/`worker_shutdown`인데 meeting은 `recording`을
유지했다. 종료를 누르자 워커가 없으므로 API가 finalize했고 `capture_error=preview_worker_lost`가
붙었다. 워커를 다시 띄우니 `process_meeting` → `index_meeting`이 `done`으로 끝났고
**`meeting.error`는 NULL, `capture_error`는 `preview_worker_lost` 그대로 남았다.**

권한 거절도 실제로 봤다: Chromium 사이트 권한을 `denied`로 두면 `getUserMedia`가
`NotAllowedError`로 거절되고, 그 상태에서 "녹음 시작"을 세 번 눌러도 `POST /meetings/live`가
**0회**이고 `meeting`·`live_session` 행이 늘지 않았다(설계 §6).

#### 2026-09-07 배포 형상(API 컨테이너 ↔ 호스트) 실측

`deploy/api.Dockerfile`을 이 브랜치에서 빌드한 이미지로 API를 컨테이너에 띄우고
`deploy/storage`를 bind mount한 뒤, 호스트에서 실제 `TailSource`로 읽었다.

- 컨테이너가 만든 44바이트 헤더 파일이 호스트에 **즉시** 보였다.
- append 12회 전부 200, 요청 지연 15.7–88.3 ms(첫 요청이 88.3, 이후 중앙값 ≈18 ms).
- **확정된 prefix가 호스트 `stat`에 보이기까지의 지연 0.01–0.02 ms** — Docker Desktop VM 경계에서
  측정 가능한 지연이 사실상 없었다. (이 값은 이 머신·이 Docker Desktop 버전의 실측이다.
  다른 파일 공유 구현에서 같으리라 가정하지 말 것.)
- 자라는 파일을 호스트 `TailSource`가 따라 읽어 봉인에서 정확히 멈췄다: `frames=201`,
  `pcm_bytes_read=205,824`, `skips=0`, `signal=stop`, `sealed=206,384`.
  읽은 값이 `sealed`보다 560바이트 작은 것은 **정상**이다 — `frames()`는 1024바이트 프레임만
  내보내고 206,384 = 201×1024 + 560이라 마지막 한 프레임을 못 채운 나머지는 미리보기로 가지
  않는다(정본 패스는 파일 전체를 읽는다).
- 워커가 소유하지 않은 job에 대해 `get_live_input_state`가 `signal=lost`, `committed=0`을 돌려주고
  `TailSource`가 아무것도 읽지 않는 것도 같이 확인됐다(소유권 가드).

**이번에 검증하지 못한 것 — 미검증으로 남긴다.**

- **HTTPS origin에서의 다른 기기 브라우저 녹음(수용 테스트 R7의 뒷부분).** 이 환경에 HTTPS
  origin도, 두 번째 노트북도 없다. 위 실측은 전부 `http://localhost`(secure context이지만
  HTTPS origin은 아니다)에서 했다. 설계 §8대로 **HTTP LAN IP는 권한 지원 환경으로 세지 않는다** —
  LAN 브라우저 녹음은 여전히 미검증이다.
- **운영 배포.** 위 컨테이너 실측은 검증용 일회성 컨테이너이고, 운영 배포는 수행하지 않았다.
- **4시간 상한(R9)·orphan 경합(R4)·동시성(R8)의 브라우저 경유 실측.** 결정적 테스트로는 덮여
  있지만 실기기로는 돌리지 않았다.
- 2026-09-06 `mtg_15` 결과는 **이번 작업의 근거가 아니다**. 그때 코드에는 `committed_bytes`가
  아예 없었다(migration `024`는 이 브랜치에서 추가됐다) — 위 표만 이번 변경의 증거다.

**이 실측은 설계의 "1~2초" 가정과 어긋난다.** 설계 §5.3/§9는 세그먼트 끝→미리보기 노출 지연을
"보통 1~2초"로 예상했다. 실측 중앙값 5.1초·최대 7.4초는 그 값의 2.5~5배다. 설계 문서는 날짜
스냅샷이라 고치지 않고, 정정은 여기(살아있는 문서)에 남긴다: **large-v3-turbo(mlx, GPU)로 15초
세그먼트 하나를 전사·임베딩·식별·INSERT하는 데 걸리는 실제 시간은 1~2초가 아니라 4~7초대다.**

**그런데도 설계 §2.7의 결론(SSE를 넣지 않는다)은 이 실측으로 흔들리지 않고, 오히려 더 힘을
받는다.** §2.7의 논거는 "지연의 큰 덩어리가 전사 자체이고, 폴링이 얹는 지연(1초 폴링이면 평균
0.5초)은 그 옆에서 작다"는 것이었다. 전사가 1.5초였다면 폴링 오버헤드 0.5초는 전체의 약
1/3(0.5/1.5)을 차지했겠지만, 실측처럼 5초라면 약 1/10(0.5/5)로 줄어든다 — **전사가 예상보다
느릴수록 전송 방식(SSE vs 폴링)이 전체 지연에서 차지하는 비중은 오히려 작아진다.** 이 숫자는
SSE를 넣을 근거를 강화하지 않는다. 반대로, 그 결정이 더 안전했다는 뜻이다.

**이 값을 확정값으로 쓰지 말 것.** 표본이 4개뿐이고, 60초 안에서 세그먼트 순서대로
4219→4360→5934→7356ms로 단조 증가했다 — 즉 최댓값은 시작 시점(모델은 세션 시작 전에 이미
로드돼 있다)이 아니라 **끝 쪽 세그먼트**에서 나왔다. 그래서 "첫 호출 warm-up이 최댓값을
끌어올렸다"는 흔한 설명은 이 데이터 모양과 맞지 않는다 — 열 스로틀링, 시스템 부하, 혹은 표본이
너무 작아 생긴 잡음일 수 있고, 이 실행만으로는 구분할 수 없다. 모델을 예열한 채로 더 긴
녹음·더 많은 세그먼트를, 가능하면 실제 `--mic`로 재측정하기 전까지는 중앙값도 최댓값도 잠정치로
읽을 것.

**2026-09-06의 `--tail` 재측정(중앙값 1.4초·최대 2.8초)은 설계의 "1~2초" 가정에 오히려 가깝다** —
위 5.1초/7.4초와 같은 클립·같은 머신인데도 크게 다르다. `--tail`은 실제 배포 경로(자라는 파일 +
`TailSource`)이고 `--file`은 완결 파일을 흘리는 옛 경로라는 차이는 있지만, 둘 다 같은
`LiveSegmenter`→whisper→ECAPA→식별 코드를 타므로 이 차이가 경로 자체에서 온다고 보기는 어렵다 —
더 그럴듯한 설명은 두 실행 시점의 워밍업 상태(캐시된 HF 메타데이터, 열 상태)다. 표본이 도합 8개뿐이라
어느 쪽도 정착값이 아니다: **1~2초 가정을 다시 살릴 근거로도, 5~7초를 정설로 굳힐 근거로도 쓰지 말 것.**
