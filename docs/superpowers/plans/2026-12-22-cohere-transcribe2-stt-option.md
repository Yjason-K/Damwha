# Cohere Transcribe 2 전사 모델 선택지 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 설정에서 전사 모델로 `cohere-transcribe-2`를 고르면 모델을 받아 배치·라이브 전사가 그 모델로 돌게 한다. Whisper와 기본 프리셋은 그대로 둔다.

**Architecture:** PR 세 개를 `dev`에 순서대로 낸다. PR 1은 mlx 버전만 올리고, PR 2는 워커에 어댑터·받기 명세·배선을 넣고(API 경계를 넘지 못하므로 사용자에게 변화 없음), PR 3에서 TS 카탈로그에 값을 넣어 선택지를 연다. 모델은 기존 논리 키 `(stt, cohere-transcribe-2, mlx)`에 얹고, "모델이 지원하는 백엔드" 표 하나를 contracts와 워커가 같이 말하게 한다.

**Tech Stack:** Python 3.12(uv, pytest, ruff, mlx 0.32.5, mlx-audio 0.6.12), NestJS 10 + zod(jest, testcontainers), React 19(vitest), `@damwha/contracts`(node:test).

**Spec:** [`../specs/2026-12-22-cohere-transcribe2-stt-option-design.md`](../specs/2026-12-22-cohere-transcribe2-stt-option-design.md)

## Global Constraints

- 모델 값은 `cohere-transcribe-2`. 설정 키·payload 필드 이름 `whisper_model`, TS 상수 이름 `WHISPER_MODELS`는 바꾸지 않는다.
- HF 저장소 `CohereLabs/cohere-transcribe-2.0`, 리비전 `e7a14c47621a0b2f905fe22e42f601ac0e218201` 고정.
- 버전: mlx `0.32.5`, mlx-audio `0.6.12`. `desktop/scripts/mlx-pin.txt`의 `VERSION`과 `be/worker/pyproject.toml`의 mlx가 같아야 한다.
- 2B는 `devices.stt=gpu`(백엔드 `mlx`)에서만 돈다. 어느 층도 `gpu`↔`cpu`를 대신 바꿔 주지 않는다.
- DB 마이그레이션, job payload 버전, `model_job_refs`, 프리셋 정의, `PRESET_REVISION`은 건드리지 않는다.
- 로그에 전사 텍스트를 넣지 않는다.
- 리포 하드 룰: `be/`에서 `npm install` 금지, 패키지는 리포 루트에서 실행하지 않는다(`cd be/worker && uv run …`, `pnpm --filter damwha-be exec …`), 커밋 메시지·문서는 한국어, 코드 수정 뒤 `graphify update .`.
- 워커 테스트는 `cd be/worker && uv run pytest tests/<file>`로 돌린다(`pnpm worker:test -- <경로>`는 인자가 안 넘어간다).
- 푸시와 PR 생성은 PR마다 사용자 확인을 받는다. 앱 버전을 올리거나 릴리스하지 않는다.
- 실사용 앱(`/Applications/Damwha.app`)과 그 프로세스, Docker의 `damwha-postgres`는 건드리지 않는다.

## Review Focus

1. **옛 자유 문자열 언어(`한국어`, `kor`)가 저장된 설정에서 2B를 고른 경우.** 재시도 다섯 번을 태우지 않고 한 번에 원인이 보이는 실패가 나와야 한다 → Task 5.
2. **전사 GPU가 꺼진 상태에서 2B를 고르는 경우.** 저장 요청에 `devices.stt=gpu`가 실려야 하고 400이 나면 안 된다 → Task 10.
3. **GPU를 쓸 수 없는 기기에 2B 설정이 남아 있는 경우**(DB를 옮겨 왔을 때). 업로드가 워커까지 가지 않고 400으로 막혀야 한다 → Task 8.
4. **전사 장치가 CPU인 설정에서 모델 목록을 볼 때.** 2B 행은 `mlx`로 한 번만 나오고 받기 요청도 `mlx`로 가야 한다 → Task 9.
5. **2B를 쓰는 라이브 세션이 대기·진행 중일 때 모델 삭제.** 409로 막혀야 한다 → Task 9.

---

## PR 1 — `chore/mlx-0.32.5`

### Task 1: mlx 버전업과 문서 이동

**Files:**
- Modify: `be/worker/pyproject.toml`, `be/worker/uv.lock`, `desktop/scripts/mlx-pin.txt`
- Create(스파이크에서 가져옴): `be/docs/handoff/2026-12-20-stt-cohere.md`, `docs/superpowers/reports/2026-12-21-cohere-transcribe2-adoption-test-results.md`, 이 스펙과 계획

- [ ] **Step 1: 브랜치.** 스파이크 작업 트리의 미커밋 문서(보고서 수정분, 스펙, 계획)를 먼저 스파이크 브랜치에 커밋한다. `git switch -c chore/mlx-0.32.5 origin/dev` 뒤 `git checkout spike/cohere-transcribe2-adoption-test -- <위 문서 4개>`.
- [ ] **Step 2: 버전업 전 기준선.** 아직 mlx 0.31.2인 venv에서(`pnpm worker:sync`) rec2를 turbo로 한 번 돌린다. 벤치 스크립트는 리포에 넣지 않고 스크래치에 꺼내 쓴다.

```bash
S=/private/tmp/claude-501/s/842682510436/scratchpad/pr1; mkdir -p $S
git show spike/cohere-transcribe2-adoption-test:be/worker/scripts/bench_cohere_adoption.py > $S/bench_adoption.py
B=~/.cache/damwha-bench/cohere-adoption
cd be/worker && uv run python -I $S/bench_adoption.py run --wav $B/audio/rec2.wav \
  --vad $B/out/main/vad/rec2.json --engine turbo --out $S/rec2__turbo__mlx0312.json
```

  스크립트가 `cohere_mlx`를 모듈 머리에서 import해 실패하면, 그 import를 함수 안으로 옮긴 스크래치 사본으로 돌린다. CER은 `/private/tmp/claude-501/s/842682510436/scratchpad/verify/cer.py`와 `$B/ref/rec2.txt`로 계산한다.
- [ ] **Step 3: 의존성.** `git checkout spike/cohere-transcribe2-adoption-test -- be/worker/pyproject.toml be/worker/uv.lock` 뒤 `pnpm worker:sync`. `uv lock --check`가 통과해야 한다.
- [ ] **Step 4: 번들 핀.** `desktop/scripts/mlx-pin.txt`의 세 줄을 인계 문서 §4의 값으로 바꾼다. 넣기 전에 `https://pypi.org/pypi/mlx/0.32.5/json`과 `…/mlx-metal/0.32.5/json`에서 `macosx_15_0_arm64` 휠의 URL·sha256을 대조한다(개인 정보 없이, 익명 요청).
- [ ] **Step 5: 테스트.** `cd be/worker && uv run pytest -q` → 전부 통과. `uv run ruff check .` → 통과.
- [ ] **Step 6: 버전업 후 실행.** Step 2와 같은 명령을 `…__mlx0325.json`으로. 결과 문서용으로 CER·전사 시간을 전후로 적는다. **CER이 1%p 넘게 오르거나 전사 시간이 20% 넘게 늘면 멈추고 사용자에게 알린다.**
- [ ] **Step 7: 실제 모델 스모크.** `be/worker/SMOKE.md` 절차대로 `uv run python scripts/smoke_process_meeting.py $B/audio/rec2.wav`(전사·화자 분리·화자 식별), 요약·렌즈(`mlx_lm.server`), 임베딩(`pnpm embed` 기동 뒤 `/embed` 한 번)이 오류 없이 끝나는지 본다. 스모크는 일회용 DB를 쓰는지 먼저 확인하고, dev DB를 쓰는 스크립트면 `bench_cohere_fullpath.py`(스크래치 사본, `--whisper-model large-v3-turbo`)로 대신한다.
- [ ] **Step 8: 번들 빌드 검사.** `cd desktop && bash scripts/build-python.sh`가 핀 검사를 통과하는지 본다. 고아 `desktop:dev`나 `out/` 잔여물이 있으면 멈추고 사용자에게 묻는다(프로세스를 죽이지 않는다).
- [ ] **Step 9: 커밋.** `chore(worker): mlx 0.32.5 · mlx-audio 0.6.12로 올린다 (#186)`. 문서는 별도 커밋 `docs: Cohere Transcribe 2 도입 테스트 기록과 설계 (#186)`.
- [ ] **Step 10: 사용자 확인 뒤 푸시·PR**(`dev` 대상, 본문에 전후 수치).

---

## PR 2 — `feat/issue-186-cohere-worker` (PR 1 브랜치에서 딴다)

### Task 2: 어댑터·배선·벤치 스크립트 가져오기

**Files:**
- Create(스파이크에서): `be/worker/damwha_worker/models/cohere_mlx.py`, `be/worker/tests/test_cohere_mlx.py`, `be/worker/scripts/bench_cohere_*.py`(9개)
- Modify(스파이크에서): `be/worker/damwha_worker/models/registry.py`, `models/specs.py`, `contracts.py`, `be/worker/pyproject.toml`(ruff 예외만)

**Interfaces:**
- Produces: `CohereMlx(model: str, *, max_chunk_s=35.0, split_long=True, retry=True, memory_limit_bytes=None)`, `registry._build_transcriber(m)`, `registry.COHERE_STT_MODEL = "cohere-transcribe-2"`, `contracts.SttModel`, `specs.COHERE_STT_REPO`, `specs.COHERE_STT_REVISION`.

- [ ] **Step 1:** `git checkout spike/cohere-transcribe2-adoption-test -- <위 파일>`. `registry.py`·`specs.py`·`contracts.py`는 `dev`와의 차이가 Cohere 관련 줄뿐인지 `git diff origin/dev --`로 확인한다.
- [ ] **Step 2:** `pyproject.toml`의 `[tool.ruff.lint.per-file-ignores]`에 `"scripts/bench_cohere_*.py" = ["E501"]`를 넣는다(측정 스크립트의 긴 줄).
- [ ] **Step 3:** `uv run pytest tests/test_cohere_mlx.py` → 52 통과. `uv run pytest -q`, `uv run ruff check .` → 통과.
- [ ] **Step 4: 커밋** `feat(worker): Cohere Transcribe 2 어댑터와 배선을 넣는다 (#186)`.

### Task 3: 받기 명세와 명세를 따르는 적재

**Files:**
- Modify: `be/worker/damwha_worker/models/specs.py`, `models/cohere_mlx.py`
- Test: `be/worker/tests/test_model_specs.py`, `tests/test_cohere_mlx.py`

**Interfaces:**
- Produces: `specs.COHERE_STT_ALLOW: tuple[str, ...]`, `specs.spec_for("stt", "cohere-transcribe-2", "mlx") -> ModelSpec`. Task 7이 `specs.STT_MODEL_BACKENDS`를 더한다.

- [ ] **Step 1: 실패하는 테스트**

```python
# tests/test_model_specs.py
def test_cohere_stt_spec_is_mlx_only_and_pinned():
    s = specs.spec_for("stt", "cohere-transcribe-2", "mlx")
    assert s.repo_id == "CohereLabs/cohere-transcribe-2.0"
    assert s.revision == "e7a14c47621a0b2f905fe22e42f601ac0e218201"
    assert "alignment_tokenizer/tokenizer.json" in s.allow_patterns
    assert not any(p.startswith("tests") or p.startswith("*") for p in s.allow_patterns)
    assert set(s.required) == {
        "config.json", "model.safetensors", "tokenizer.json", "alignment_tokenizer/tokenizer.json",
    }
    assert 4_200_000_000 < s.approx_bytes < 4_400_000_000
    assert specs.spec_for("stt", "cohere-transcribe-2", "faster") is None

# tests/test_cohere_mlx.py
def test_snapshot_uses_the_spec_revision_and_patterns(monkeypatch):
    seen = {}
    monkeypatch.setattr("huggingface_hub.snapshot_download", lambda **kw: seen.update(kw) or "/x")
    CohereMlx("cohere-transcribe-2")._snapshot(local_files_only=True)
    spec = specs.spec_for("stt", "cohere-transcribe-2", "mlx")
    assert seen["revision"] == spec.revision
    assert tuple(seen["allow_patterns"]) == spec.allow_patterns
    assert seen["local_files_only"] is True
```

  (`huggingface_hub`가 테스트 venv에 없으면 `sys.modules`에 가짜 모듈을 넣는 기존 방식(`test_structure.py`의 `fake`)을 따른다.)
- [ ] **Step 2:** 두 테스트가 실패하는지 확인한다(`spec_for`가 `None`, `allow_patterns` 없음).
- [ ] **Step 3: 구현.** `specs.py`에 아래 상수를 두고 `_stt_specs()`의 반복문 **밖**에서 한 행을 더한다. `fnmatch`의 `*`는 `/`도 넘으므로 와일드카드를 쓰지 않고 파일을 적는다(`*.json`은 `tests/samples.json`까지 받는다).

```python
COHERE_STT_ALLOW: tuple[str, ...] = (
    "config.json", "generation_config.json", "processor_config.json", "chat_template.jinja",
    "special_tokens_map.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors",
    "alignment_tokenizer/tokenizer.json", "alignment_tokenizer/tokenizer_config.json",
)
```

  `approx_bytes=4_300_000_000`. `cohere_mlx.py`의 `MODELS` 표와 `_snapshot`은 `specs.spec_for`에서 저장소·리비전·패턴을 읽는다.
- [ ] **Step 4:** 테스트 통과. `uv run pytest tests/test_model_specs.py tests/test_cohere_mlx.py tests/test_inventory*.py`.
- [ ] **Step 5: 받은 것으로 오프라인 적재(완료 기준 5의 워커 쪽).** 빈 `HF_HOME`(스크래치)에 명세 패턴으로 받고(`env -u HF_TOKEN`), `HF_HUB_OFFLINE=1`로 `bench_cohere_adapter_smoke.py`의 짧은 실행이 끝나는지 본다. 빠진 파일이 있으면 `COHERE_STT_ALLOW`를 고치고 Step 1의 테스트도 맞춘다.
- [ ] **Step 6: 커밋** `feat(worker): Cohere 전사 모델의 받기 명세를 넣는다 (#186)`.

### Task 4: CPU 조합을 PERMANENT로 닫는다

**Files:**
- Modify: `be/worker/damwha_worker/models/registry.py`
- Test: `be/worker/tests/test_structure.py`

- [ ] **Step 1: 실패하는 테스트.** `test_structure.py`의 배선 테스트(가짜 어댑터로 `build_models`·`build_live_models`를 부르는 것)에 `fake("cohere_mlx", "CohereMlx")`를 더하고 두 경우를 추가한다. 두 빌더 모두에 대해:
  - `whisper_model="cohere-transcribe-2"`, `stt="gpu"` → `models.transcriber.backend == "cohere_mlx"`, `whisper_mlx`·`whisper_faster`는 만들어지지 않는다.
  - `stt="cpu"` → `pytest.raises(errors.WorkerError)`이고 `exc.code == errors.INVALID_PAYLOAD`, `exc.kind is errors.ErrorKind.PERMANENT`, 어떤 어댑터도 만들어지지 않는다.
- [ ] **Step 2:** 두 번째가 `ValueError`로 실패하는지 확인.
- [ ] **Step 3:** `_build_transcriber`의 `ValueError`를 `errors.WorkerError(errors.INVALID_PAYLOAD, <같은 메시지>, errors.ErrorKind.PERMANENT)`로 바꾼다.
- [ ] **Step 4:** 통과 확인 → **커밋** `fix(worker): Cohere + CPU 조합을 재시도 없이 닫는다 (#186)`.

### Task 5: 전 시도 예외의 재발생, 언어 검증, 재시도 로그

**Files:**
- Modify: `be/worker/damwha_worker/models/cohere_mlx.py`
- Test: `be/worker/tests/test_cohere_mlx.py`

**Interfaces:**
- `PieceResult`에 `exc: BaseException | None = None`을 더한다(`error: str`는 유지).

- [ ] **Step 1: 실패하는 테스트**(기존 `_run` 헬퍼와 가짜 `run_piece`를 쓴다)

```python
def test_a_piece_whose_every_attempt_raises_reraises_the_last_exception():
    boom = RuntimeError("metal: out of memory")
    with pytest.raises(RuntimeError) as e:
        _run(run_piece=lambda a, b: (_ for _ in ()).throw(boom), spans=[(0, 20_000)])
    assert e.value is boom

def test_an_exception_followed_by_a_good_retry_is_recovered():
    # 첫 호출만 예외, 이후는 정상 단어 → 예외 없이 단어가 나오고 n_retried_calls == 1, n_lost_calls == 0

def test_exceptions_mixed_with_empty_output_stay_on_the_lost_path():
    # 시도 중 하나라도 출력을 냈다면(빈 출력 포함) 다시 던지지 않고 lost로 센다

def test_unsupported_language_fails_permanently_before_any_call():
    calls = []
    with pytest.raises(errors.WorkerError) as e:
        CohereMlx("cohere-transcribe-2").transcribe("x.wav", "한국어", spans=[Span(0, 1000)])
    assert e.value.code == errors.INVALID_PAYLOAD and e.value.kind is errors.ErrorKind.PERMANENT
    # 모델 적재·호출이 일어나지 않았음을 가짜 _ensure_model로 확인

def test_recovered_retries_are_logged_without_transcript_text(caplog):
    # 반복 루프 뒤 복구되는 가짜 → WARNING 한 줄에 "12000-47000 ms", 사유("loop"), 시도 수가 있고
    # 가짜가 낸 단어 문자열은 caplog.text에 없다
```

- [ ] **Step 2:** 다섯 개 모두 기대한 이유로 실패하는지 확인.
- [ ] **Step 3: 구현.**
  - `_guarded`가 `PieceResult(error=repr(exc), exc=exc)`를 돌려준다. 조각의 시도 목록 `tried`가 전부 `exc is not None`이면 `raise tried[-1][0].exc`.
  - `CohereMlx.transcribe` 머리에서 언어가 `("auto", "ko", "en", "ja", "zh")` 밖이면 `WorkerError(INVALID_PAYLOAD, …, PERMANENT)`. 허용 목록은 `models/base.py`의 `AUTO_LANGUAGE` 옆에 상수로 두지 말고 어댑터 안에 둔다(Whisper 경로의 동작을 바꾸지 않는다).
  - 조각이 재시도로 복구되면 `log.warning("cohere stt call %d-%d ms recovered after %d attempt(s) (%s)", …)`. 대체 배정(`n_fallback_words > 0`)도 호출 단위로 한 줄. `lost` 로그는 지금 것을 유지한다.
- [ ] **Step 4:** `uv run pytest tests/test_cohere_mlx.py` 전부 통과. 테스트를 변이로 확인한다: `raise` 줄을 지우면 첫 테스트만, 언어 검사를 지우면 넷째만 실패해야 한다.
- [ ] **Step 5: 커밋** `fix(worker): Cohere 호출이 전부 예외로 끝나면 job을 실패시킨다 (#186)`.

### Task 6: 명세 없는 전사 모델 job 거절

**Files:**
- Modify: `be/worker/damwha_worker/pipeline/model_jobs.py`
- Test: `be/worker/tests/test_model_jobs.py`

- [ ] **Step 1: 실패하는 테스트.** 받기와 삭제 각각: payload `{role:"stt", name:"cohere-transcribe-2", backend:"faster"}` → `WorkerError`, `code == errors.INVALID_PAYLOAD`, `PERMANENT`, `snapshot_download`와 `shutil.rmtree`가 불리지 않는다. 그리고 기존 폴백이 살아 있음을 고정한다: `role="diarization"`, 표 밖 이름 → 지금처럼 `repo_id=payload.name`.
- [ ] **Step 2:** 실패 확인(지금은 `repo_id="cohere-transcribe-2"`로 받으러 간다).
- [ ] **Step 3:** `_download_kwargs`와 삭제 경로의 `spec is None` 분기에서 `payload.role == "stt"`면 위 오류를 던진다.
- [ ] **Step 4:** 통과 확인 → **커밋** `fix(worker): 명세 없는 전사 모델의 받기·삭제를 거절한다 (#186)`.

### Task 6b: PR 2 검증

- [ ] `uv run pytest -q`, `uv run ruff check . && uv run ruff format --check .` 통과.
- [ ] 실제 모델: `bench_cohere_adoption.py run --engine cohere-split`으로 rec2를 돌려 단어열이 `~/.cache/damwha-bench/cohere-adoption/out/postfix/rec2__cohere-split.json`과 같은지 비교한다(시각 포함. 다르면 Task 5의 변경이 정상 경로를 건드린 것이다).
- [ ] `graphify update .`
- [ ] 사용자 확인 뒤 푸시·PR(`dev` 대상, PR 1 병합 뒤).

---

## PR 3 — `feat/issue-186-cohere-option` (PR 2 브랜치에서 딴다)

### Task 7: 카탈로그 값과 지원 백엔드 표 (contracts + 워커 사본)

**Files:**
- Modify: `packages/contracts/src/index.ts`, `be/worker/damwha_worker/models/specs.py`, `be/worker/damwha_worker/contracts.py`
- Test: `packages/contracts/test/stt-backend.test.cjs`, `be/worker/tests/test_model_specs.py`

**Interfaces (Produces):**

```ts
// WHISPER_MODELS 끝에 'cohere-transcribe-2' 추가
export const STT_MODEL_BACKENDS: Record<WhisperModel, readonly SttBackend[]>;
//   Whisper 여섯은 ['mlx', 'faster'], 'cohere-transcribe-2'는 ['mlx']
export function sttModelSupportsDevice(model: WhisperModel, device: Device): boolean;
//   = STT_MODEL_BACKENDS[model].includes(sttBackendFor(device))
```

```python
# specs.py — WHISPER_MODELS(Whisper 여섯, Whisper 전용 표를 도는 목록)는 그대로
STT_MODELS: tuple[str, ...] = (*WHISPER_MODELS, "cohere-transcribe-2")   # TS 카탈로그와 같은 목록
STT_MODEL_BACKENDS: dict[str, tuple[str, ...]]                          # TS 표와 같은 내용
```

- [ ] **Step 1: 실패하는 테스트**
  - contracts: `WHISPER_MODELS.includes('cohere-transcribe-2')`; `sttModelSupportsDevice('cohere-transcribe-2','gpu') === true`, `…'cpu') === false`; Whisper 여섯은 두 장치 모두 `true`; `STT_MODEL_BACKENDS`의 키가 `WHISPER_MODELS`와 같다.
  - 워커 `test_whisper_and_summary_lists_match_contracts`: `specs.STT_MODELS == _ts_list("WHISPER_MODELS")`, `specs.STT_MODELS == typing.get_args(contracts.SttModel)`을 펼친 값, `specs.WHISPER_MODELS == typing.get_args(contracts.WhisperModel)`.
  - 워커 `test_table_covers_every_catalog_entry`: `for name in specs.STT_MODELS: for backend in specs.STT_MODEL_BACKENDS[name]: assert ("stt", name, backend) in keys`, 그리고 전사 행 수가 표의 합과 같다(지원하지 않는 조합의 행이 없다).
  - 새 테스트 `test_stt_model_backends_match_contracts`: TS 소스에서 `STT_MODEL_BACKENDS` 리터럴을 정규식으로 읽어 파이썬 표와 비교한다. TS 쪽을 한 줄에 한 모델씩 `'name': ['mlx', 'faster'],` 꼴로 써서 읽기 쉽게 한다.
- [ ] **Step 2:** 실패 확인. TS 값만 먼저 넣어 워커의 기존 대조 테스트가 깨지는 것도 본다(이 대조가 살아 있다는 증거).
- [ ] **Step 3: 구현.** `contracts.py`의 `SttModel` 주석("TS 카탈로그에는 아직 없어…")을 지금 사실로 고친다. `_stt_specs()`는 계속 `WHISPER_MODELS`만 돈다.
- [ ] **Step 4:** `pnpm --filter @damwha/contracts test`, `pnpm --filter @damwha/contracts build`, `cd be/worker && uv run pytest tests/test_model_specs.py tests/test_contracts.py` 통과.
- [ ] **Step 5: 커밋** `feat(contracts): 전사 모델에 cohere-transcribe-2와 지원 백엔드 표를 넣는다 (#186)`.

### Task 8: be 설정 검증

**Files:**
- Modify: `be/src/settings/resolve-processing.ts`, `be/src/settings/settings.controller.ts`
- Create: `be/test/fixtures/job-payloads/process_meeting.v6.cohere.valid.json`
- Test: `be/test/resolve-processing.spec.ts`, `be/test/settings.e2e-spec.ts`, `be/test/job-payload.spec.ts`, `be/worker/tests/test_contracts.py`

**Interfaces:**
- Consumes: `sttModelSupportsDevice` (Task 7).
- Produces: `assertSttModelDevice(cfg: Pick<ProcessingConfig, 'whisper_model' | 'devices'>): void` in `resolve-processing.ts`. 어긋나면 `BadRequestException("whisper_model 'cohere-transcribe-2' requires devices.stt='gpu' (got 'cpu')")`.

- [ ] **Step 1: 실패하는 테스트**
  - `resolve-processing.spec.ts`: (a) 전역 `stt=cpu` + 오버라이드 `{whisper_model:'cohere-transcribe-2'}` → 400, 메시지에 `cohere-transcribe-2`와 `gpu`. (b) `{preset:'light', whisper_model:'cohere-transcribe-2'}` → 400. (c) `{whisper_model:'cohere-transcribe-2', devices:{stt:'gpu'}}`, `gpuEligible=true` → `whisper_model`·`devices.stt`가 그대로 나온다. (d) 전역이 2B + gpu이고 `gpuEligible=false` → 기존 "gpu is not available" 400(Review Focus 3). (e) 전역이 2B + gpu, 오버라이드 `{preset:'light'}` → `whisper_model === 'small'`, 400 아님.
  - `settings.e2e-spec.ts`: `PUT /settings/processing` custom + 2B + `stt:'cpu'` → 400; `stt:'gpu'` → 200, `GET`이 같은 값을 돌려준다.
  - 픽스처 `process_meeting.v6.cohere.valid.json`(기존 v6 valid에서 `whisper_model`만 바꾼 것)이 zod(`job-payload.spec.ts`)와 pydantic(`test_contracts.py`) 양쪽에서 통과한다. 두 테스트가 픽스처 디렉터리를 자동으로 훑는지 확인하고, 목록을 손으로 적는 쪽이면 추가한다.
- [ ] **Step 2:** 실패 확인.
- [ ] **Step 3: 구현.** `resolveProcessingConfig`는 해석을 끝낸 `cfg`에 `assertSttModelDevice`를 부른 뒤 기존 GPU 적격 검사를 한다(업로드·재처리·라이브 세 호출처가 모두 이 함수를 쓴다). `settings.controller.ts`의 PUT은 `resolveStoredValue(v)` 뒤에 같은 함수를 부른다.
- [ ] **Step 4:** `pnpm --filter damwha-be exec jest test/resolve-processing.spec.ts test/settings.e2e-spec.ts test/job-payload.spec.ts test/processing-config.spec.ts test/structure.spec.ts`, 워커 `uv run pytest tests/test_contracts.py` 통과.
- [ ] **Step 5: 커밋** `feat(be): cohere-transcribe-2 + CPU 조합을 400으로 거절한다 (#186)`.

### Task 9: be 모델 목록·다운로드

**Files:**
- Modify: `be/src/models/models-view.ts`, `be/src/models/model-jobs.ts`
- Test: `be/test/models-view.spec.ts`, `be/test/model-job-refs.spec.ts`, `parseModelKey`를 다루는 기존 spec(없으면 `be/test/model-jobs.spec.ts` 생성)

- [ ] **Step 1: 실패하는 테스트**
  - `models-view.spec.ts`: 설정 `stt=gpu` → 2B 행이 `backend:'mlx'`로 하나. 설정 `stt=cpu` → 2B 행이 여전히 `backend:'mlx'`로 하나이고 `faster` 행은 없다(Review Focus 4). inventory에 2B가 `complete`면 `installed:'yes'`. 설정의 `whisper_model`이 2B면 `inUseFor:['stt']`, 아니면 `deletable:true`.
  - `parseModelKey({role:'stt', name:'cohere-transcribe-2', backend:'faster'})` → 400 `invalid_model`, 메시지에 지원 백엔드 `mlx`. `backend:'mlx'` → 통과.
  - `model-job-refs.spec.ts`: 2B + gpu인 `process_meeting` queued job과 `live_session` running job 각각에 대해 `model_job_refs('stt','cohere-transcribe-2','mlx', …)`가 그 job을 돌려준다(Review Focus 5. SQL은 고치지 않는다, 고정만 한다).
- [ ] **Step 2:** 실패 확인(마지막 것은 이미 통과할 수 있다. 통과하면 그대로 둔다).
- [ ] **Step 3: 구현.** `buildModelsView`의 전사 행: 모델마다 `current`가 `STT_MODEL_BACKENDS[name]`에 있으면 `current`, 없으면 그 모델의 첫 지원 백엔드로 행을 만든다. "다른 백엔드" 반복은 지원하는 백엔드만 돈다. `parseModelKey`는 이름 검사 뒤 `STT_MODEL_BACKENDS[name].includes(backend)`를 검사한다.
- [ ] **Step 4:** `pnpm --filter damwha-be exec jest test/models-view.spec.ts test/model-job-refs.spec.ts test/model-jobs.spec.ts` 통과 → **커밋** `feat(be): 모델 목록과 받기 요청이 전사 모델의 지원 백엔드를 따른다 (#186)`.

### Task 10: fe 설정 화면과 모델 카드

**Files:**
- Modify: `fe/src/features/settings/lib/presets.ts`, `fe/src/features/settings/ui/processing-settings-form.tsx`, `fe/src/features/models/lib/rows.ts`, `fe/src/features/models/lib/preset-need.ts`, i18n 리소스(폼이 `useTranslation("settings")`을 쓰는 문구가 있으면 ko·en 둘 다)
- Test: 각 파일 옆의 `*.test.ts(x)`

- [ ] **Step 1: 실패하는 테스트**
  - `presets.test.ts`: `WHISPER_MODEL_OPTIONS`에 `cohere-transcribe-2`가 있고 라벨이 `"Cohere Transcribe 2 — 한국어에서 검증, GPU 전용"`. `modelShortLabel('stt','cohere-transcribe-2') === 'Cohere Transcribe 2'`.
  - `processing-settings-form.test.tsx`: (a) 전사 GPU가 꺼진 custom 상태에서 전사 모델을 2B로 바꾸면 "전사 GPU 사용" 스위치가 켜지고 비활성이 되며, 저장 요청 본문이 `whisper_model:'cohere-transcribe-2'`, `devices.stt:'gpu'`다(Review Focus 2). (b) 2B에서 `large-v3-turbo`로 바꾸면 스위치가 다시 활성이고 값은 `gpu` 그대로다. (c) `gpu_eligible=false`면 2B 항목이 `aria-disabled`다.
  - `rows.test.ts`·`preset-need.test.ts`: 설정이 2B + gpu일 때 필요한 전사 모델 행이 `(stt, cohere-transcribe-2, mlx)`다. 서버가 준 2B 행(`backend:'mlx'`)이 장치가 cpu인 설정에서도 목록에 한 번 나온다.
- [ ] **Step 2:** 실패 확인.
- [ ] **Step 3: 구현.** `WHISPER_MODEL_LABELS`에 항목 추가(Record라서 빠뜨리면 타입 오류가 난다). 폼의 `setKnob({whisper_model})`에서 `!sttModelSupportsDevice(v, form.devices.stt)`면 `devices.stt`를 `'gpu'`로 함께 넣는다. 전사 GPU 스위치의 `disabled`에 `!sttModelSupportsDevice(form.whisper_model, 'cpu')`를 더하고, 그때의 `title`은 "이 모델은 GPU에서만 돌아요". 2B `SelectItem`은 `!gpuEligible`일 때 `disabled`. `override-section.tsx`는 고치지 않는다.
- [ ] **Step 4:** `pnpm --filter damwha-fe exec vitest run src/features/settings src/features/models`, `pnpm --filter damwha-fe exec tsc --noEmit` 통과 → **커밋** `feat(fe): 전사 모델에 Cohere Transcribe 2를 넣는다 (#186)`.

### Task 11: CLI·문서

**Files:**
- Modify: `cli/` 안에서 Whisper 모델 이름을 문자열로 나열한 도움말·도구 설명(있을 때만), `be/docs/MODELS.md`, `be/CLAUDE.md`

- [ ] **Step 1:** `grep -rn "large-v3-turbo\|whisper-model" cli/src cli/README.md`로 손으로 나열한 곳을 찾는다. 카탈로그에서 파생하는 곳은 그대로 둔다. CLI 테스트에 `--whisper-model cohere-transcribe-2 --preset light`가 **CLI에서는 통과하고**(검증은 API 몫) 본문에 그대로 실리는지 한 건 추가한다.
- [ ] **Step 2:** `be/docs/MODELS.md` 모델 표에 2B(저장소, 리비전, 크기 약 4.3 GB, GPU 전용, 한국어에서 검증)를 넣는다. `be/CLAUDE.md`의 "STT backend is derived from the payload" 항목에 `cohere-transcribe-2` → `CohereMlx`(gpu 전용, cpu는 PERMANENT `invalid_payload`, API가 먼저 400)를 영어로 한 문장 더한다.
- [ ] **Step 3:** `pnpm cli test`, `pnpm lint` 통과 → **커밋** `docs: Cohere Transcribe 2 전사 모델을 문서에 넣는다 (#186)`.

### Task 12: 끝까지 확인과 결과 문서

**Files:**
- Create: `docs/superpowers/reports/2026-12-22-cohere-transcribe2-stt-option-results.md`

- [ ] **Step 1: 전체 테스트.** `pnpm build && pnpm test && pnpm lint`(루트), `cd be/worker && uv run pytest -q && uv run ruff check .`.
- [ ] **Step 2: dev 환경에서 완료 기준 2·4·6.** `pnpm db:up`, `pnpm be:migrate`, `pnpm dev`, `pnpm worker`. 설정 화면에서 2B 선택 → 모델 카드에 다운로드 표시 → rec2 업로드 → `done`, 요약·렌즈 생성. `curl`로 2B + cpu PUT·업로드 오버라이드·재처리가 400인지, 모델 목록에 faster 행이 없는지, 사용 중 삭제가 409인지 본다. dev DB의 기존 데이터는 지우지 않는다.
- [ ] **Step 3: 완료 기준 5.** 앱의 다운로드로 받은 캐시로 워커를 `HF_HUB_OFFLINE=1`에서 띄워 한 건을 더 처리한다.
- [ ] **Step 4: 완료 기준 3(라이브 10분)과 7(패키징한 앱).** 마이크와 패키징이 필요하므로 **사용자와 함께 한다.** 패키징 전에 `FORCE_COLOR`를 빼고, `desktop/out/`에 옛 산출물이나 떠 있는 앱이 없는지 확인한다. 워커 메모리와 `live clip failed` 로그 수를 적는다.
- [ ] **Step 5: 결과 문서.** 스펙 §5의 여덟 항목별 판정, 확인 명령과 출력 요약, PR 1의 전후 수치, 되돌릴 때의 주의(스펙 §4.5), 못 한 것. 모델 카드의 라이선스(Apache-2.0)를 다시 읽고 적는다.
- [ ] **Step 6:** `graphify update .` → **커밋** → 사용자 확인 뒤 푸시·PR. `lost` 구간의 화면 전달을 별도 이슈로 등록할지 사용자에게 묻는다.
