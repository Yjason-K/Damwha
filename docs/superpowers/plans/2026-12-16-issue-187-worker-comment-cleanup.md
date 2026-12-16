# #187 be/worker 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** be/worker 주석을 분류에 따라 처리한다.
- 규칙(B)은 pytest·ruff·구조 테스트로 옮긴다.
- 작은 우회(C)는 고치고, 큰 것은 worker C 이슈·#219·#226~#228을 가리키게 한다.
- 코드 반복(A)과 이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:** pytest로 검사한다.
- 새 `be/worker/tests/test_structure.py`는 worker 소스를 읽어 호출처·import·SQL 위치를 단언한다. 그리고 be·contracts·fe 파일을 읽어 리터럴을 대조한다.
- ruff에는 `BLE001`·`RUF100`을 켠다.
- 나머지 B는 기존 테스트 파일 옆에 케이스로 더한다.
- PR 넷을 순서대로 머지한다: 테스트·lint → 작은 C → 정리(루트·db·audio) → 정리(models·evaluation·pipeline).

**Tech Stack:** Python 3.12, uv, pytest + testcontainers(실제 Postgres), ruff 0.15.18, pydantic v2, psycopg3.

**Spec:** `docs/superpowers/specs/2026-12-16-issue-187-worker-comment-cleanup-design.md`
- 분류표는 `docs/superpowers/reports/2026-12-16-issue-187-worker-audit/`이다.
- `w1.md`~`w5.md`와 `codex-worker.md`의 합집합을 쓴다. 어느 묶음이 어떤 범위인지는 README에 있다.

## Global Constraints

- PR 1은 `damwha_worker/` 동작을 바꾸지 않는다(spec §5 PR 1).
  - 바꾸는 것은 테스트, `pyproject.toml`의 ruff `select`, 죽은 `noqa` 토큰, 그리고 검사가 대신하는 주석 문장뿐이다.
  - `__main__.py:360`에 붙이는 `noqa`는 주석이다.
- PR 2의 코드 변경은 레포 안 설정 기준으로 동작이 같아야 한다(spec §4.3).
  - 변경 전 코드에서도 통과하는 테스트를 먼저 쓰고, 변경 뒤에도 통과시킨다.
  - 알려진 차이는 하나다. 숫자가 아닌 `STT_CHUNK_MINUTES`가 이제 무시된다. PR 본문에 적는다.
- PR 3·4는 주석과 docstring만 바꾼다. 새 B를 찾았고 테스트만으로 지킬 수 있으면, 테스트를 별도 커밋으로 더한다(spec §4.4).
- 결함 이슈 자리(#226 `live_session.py` 첫 프레임, #227 `contracts.py` PERMANENT 주장, #228 `downloads.py`의 "연결을 열지 않는다")의 주석은 고치지 않는다. 이슈 번호만 단다(spec §2·§3).
- 검사를 더할 때마다 일부러 위반을 넣어 실패를 본 뒤 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다(spec §4.2).
- 대조 테스트는 상대 리터럴을 못 찾거나 두 개 이상 찾으면 실패해야 한다. worker 값은 import해서 쓴다.
- 동작 결함을 찾으면 고치지 않는다. 호출처(be·desktop·fe)와 원 설계를 확인한 뒤 이슈로 올린다. 죽은 코드는 지우지 않고 worker C 이슈에 더한다.
- 명령:
  - 파일 하나: `uv run --directory be/worker pytest <path>` (`pnpm worker:test -- <path>`는 인자가 넘어가지 않는다)
  - 전체: `uv run --directory be/worker pytest -q` (Docker 필요). 통과 수가 0이 아닌지 본다.
  - lint: `uv run --directory be/worker ruff check .`
  - 상대 대조: `pnpm --filter damwha-desktop exec vitest run tests/contracts/worker.test.ts`, `pnpm --filter damwha-be exec jest test/structure.spec.ts`
- 커밋 메시지는 한국어로 쓰고, 끝에 `Refs #187`과 세션 줄을 단다.
- PR 본문은 `Refs #187`로 쓰고 `Closes`는 쓰지 않는다. base는 `dev`다. 머지는 사용자 지시로만 한다.
- 브랜치 이름은 `refactor/issue-187-worker-<주제>`다. PR 2부터는 앞 PR이 머지된 `dev`에서 판다.
- 분류표 줄 번호는 `f05ae9a8` 기준이라 밀린다. 내용으로 찾는다.

## Review Focus

1. **주석·docstring 속 글자에 걸리는 구조 테스트.**
   - 문제: `write_model_inventory(`가 docstring에만 있어도 호출로 센다. 또는 코드에서 지웠는데 주석 때문에 남은 것으로 본다.
   - 대응: Task 3의 `strip_py_comments` 테스트. SQL은 문자열이므로 지우지 않는다.
2. **TS 쪽 리터럴이 여러 줄·주석 안에 있음.**
   - 문제: `be/src`의 상수가 주석에도 같은 글자로 있으면 두 번 잡힌다.
   - 대응: Task 3의 `strip_ts_comments`와 `extract_one`(두 개 이상이면 실패).
3. **선언만 세는 버전 대조.**
   - 문제: union에서 v6을 빼도 `schema_version: z.literal(6)` 선언이 남아 있어 통과한다.
   - 대응: Task 4가 union이 참조하는 schema 이름을 따라간다. 위반 확인도 "union에서 하나 빼기"로 한다.
4. **로그 개인정보 테스트가 공허함.**
   - 문제: 로그가 아예 안 나와도 "텍스트 없음"으로 통과한다.
   - 대응: Task 6에서 그 로그가 나왔는지를 먼저 단언한다.
5. **B✓ 블록에서 "왜"까지 지움.**
   - 문제: worker 주석은 규칙·근거·사고 이력이 한 블록에 섞여 있다.
   - 대응: Task 13·14의 codex 프롬프트("지운 주석 중 D였던 것")와 B✓ 변이 표본.

---

## PR 1 — 검사·lint (브랜치 `refactor/issue-187-worker-tests`)

### Task 1: 기록 커밋

- [ ] `dev`에서 분기한다. `docs/issue-187-worker-audit`의 분류표 커밋(`6406b06e`)을 cherry-pick한다.
- [ ] spec과 이 plan을 커밋한다: `docs(worker): #187 worker 주석 정리 spec·plan`.

### Task 2: ruff `BLE001`·`RUF100`

**Files:** Modify `be/worker/pyproject.toml`(ruff `select`), `damwha_worker/__main__.py:360`, 죽은 지시문이 있는 23곳(spec §4.1 목록 + `tests/` 5 + `scripts/` 8)

- [ ] **Step 1:** `select`에 `"BLE001"`, `"RUF100"`을 더한다. `ruff check .`가 FAIL해야 한다(BLE001 1건, RUF100 23건).
- [ ] **Step 2:** 죽은 지시문 23곳에서 `# noqa: XXX` 토큰만 지운다.
  - 지시문 뒤에 붙은 이유 문장(`— …`)이 있으면 일반 주석 `# …`으로 남긴다.
  - `__main__.py:360`에 `# noqa: BLE001`을 붙이고, 같은 줄이나 위 줄 주석에 넓게 잡는 이유를 적는다(호스트 보고 실패가 워커를 멈추지 않는다).
- [ ] **Step 3:** `ruff check .` → PASS.
- [ ] **Step 4:** 위반을 둘 넣어 각각 FAIL을 보고 되돌린다.
  - `damwha_worker/reaper.py`에 지시문 없는 `try: pass\nexcept Exception: pass`를 넣는다 → BLE001.
  - 아무 줄에 `# noqa: E501`을 붙인다 → RUF100.
- [ ] **Step 5:** 커밋: `chore(worker): ruff BLE001·RUF100을 켜고 죽은 noqa를 지운다`.

### Task 3: 소스 읽기 헬퍼

**Files:** Create `be/worker/tests/source_helpers.py`, Test `be/worker/tests/test_source_helpers.py`

**Interfaces — Produces:**
- `REPO: Path` — 레포 루트(`Path(__file__).resolve().parents[3]`).
- `WORKER_PKG: Path` — `be/worker/damwha_worker`.
- `py_files() -> list[Path]` — `WORKER_PKG` 아래 `*.py`, 정렬된 목록.
- `read(rel: str) -> str` — `REPO` 기준 상대 경로를 읽는다.
- `strip_py_comments(src: str) -> str`
  - `tokenize`로 `COMMENT` 토큰을 지운다.
  - `ast`로 모듈·클래스·함수 docstring 노드를 지운다(같은 줄 범위를 공백으로 바꾼다).
  - 그 밖의 문자열은 보존한다.
- `strip_ts_comments(src: str) -> str` — `//`·`/* */`를 지운다. 문자열·템플릿 리터럴 내용은 보존한다(be `test/support/source.ts`의 `stripComments`와 같은 규칙).
- `extract_one(text: str, pattern: str) -> str` — 첫 캡처 그룹을 돌려준다. 일치가 0개이거나 2개 이상이면 `AssertionError`이고, 메시지에 패턴을 넣는다.

- [ ] **Step 1:** 테스트를 쓴다.
  - `strip_py_comments('"""doc write_x("""\nq = "SELECT 1 -- k"  # write_x(\nf()\n')`의 결과에 `SELECT 1 -- k`와 `f()`가 있고 `write_x(`는 없다.
  - `strip_ts_comments('const a = "//x"; // B\n/* C */ b();')`의 결과에 `"//x"`와 `b()`가 있고 `B`·`C`는 없다.
  - `extract_one('a=1 a=2', r'a=(\d)')`와 `extract_one('', r'a=(\d)')`는 둘 다 raise한다.
- [ ] **Step 2:** `uv run --directory be/worker pytest tests/test_source_helpers.py` → FAIL(모듈 없음).
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** 같은 명령 → PASS.
- [ ] **Step 5:** 커밋: `test(worker): 구조 테스트용 소스 읽기 헬퍼`.

### Task 4: 구조·대조 테스트

**Files:** Create `be/worker/tests/test_structure.py`. **Consumes:** Task 3.

케이스마다 `def test_…` 하나를 두고, 출처 행을 docstring 없이 테스트 이름과 대응표(Task 7)에 적는다.

- **job 버전**
  - 매핑 `{process_meeting, live_session, extract_lenses, summarize_meeting, enroll_speaker, index_meeting, download_model, delete_model} → TS schema 이름`을 테스트에 상수로 둔다.
  - 각 type의 TS 버전 집합을 구한다. union이면 union이 참조하는 schema 이름을 따라가 각 schema의 `schema_version: z.literal(N)`을 모은다.
  - 그 집합이 `contracts.SUPPORTED_SCHEMA_VERSIONS[type]`과 같아야 한다.
- **어휘**
  - `get_args(SummaryLanguage)`, `ModelRole`, `Device`, `AUTO_LANGUAGE`, `_DELETABLE` ↔ `packages/contracts/src/index.ts`의 대응 상수.
  - 대응 상수 이름은 구현 때 index.ts에서 확인한다. 상대가 없으면 그 B 행을 D로 재분류한다.
- **capabilities**
  - `set(detect(...)의 키) ⊇` `be/src/system/capabilities.ts` `WorkerCapabilitiesSchema`의 키.
  - `detect`는 프로브 없이 부를 수 있는 기존 테스트 fixture 방식을 따른다.
- **claim 순서:** `db/queue.py` claim SQL의 `ORDER BY …` 절 ↔ `be/src/jobs/jobs.repository.ts`의 claim `ORDER BY` 절. 공백을 정규화해 같아야 한다.
- **WAV 상수**
  - `tail_source.HEADER_LEN == wav_writer.HEADER_LEN`, `STREAMING_SIZE`도 같다. 둘 다 be `storage/live-audio.service.ts`의 값과 같아야 한다.
  - `BYTES_PER_MS`의 worker 두 사본 == be `live/live.service.ts:24`.
- **app_setting 키**
  - worker `db/core.py`의 세 키 == be `system/capabilities.ts`(worker_capabilities), `system/model-readiness.ts`의 `MODEL_READINESS_KEY`, `models/model-inventory.ts`.
- **heartbeat**
  - `Settings` heartbeat 기본값(초) × 3 × 1000 == `fe/src/features/meeting/ui/live-banner.tsx`의 `STALE_MS`.
- **호출처 하나**
  - 주석을 걷어낸 소스에서 `write_model_inventory(` 호출은 `inventory.py`에만 있다.
  - `reap_own_orphans(` 호출은 `__main__.py`에만 있다.
  - `committed_bytes`를 담은 SQL 문자열은 `db/live.py`에만 있다.
- **import 규칙**
  - `wiring.py`의 모듈 최상위(ast `Module.body`)에 `import`·`from` 문이 없다(`__future__` 제외).
  - `audio/*.py`에 `numpy`·`soundfile` import가 없다.
- **live 오류:** `pipeline/live_session.py`의 `WorkerError(` 호출마다 인자에 `ErrorKind.PERMANENT`가 있다(ast).

- [ ] **Step 1:** 테스트를 쓴다 → PASS(현재 코드가 규칙을 지킨다).
  - 상대가 없어 쓸 수 없는 케이스는 `$SCRATCH/pr1-reclass.md`에 적고 뺀다.
- [ ] **Step 2:** 케이스마다 위반을 넣어 FAIL을 보고 되돌린다. 기록은 `$SCRATCH/pr1-violations.md`에 남긴다.
  - 버전: be union에서 v6 하나를 지운다.
  - 어휘: `_DELETABLE`에 값 하나를 더한다.
  - claim: `ORDER BY`의 두 항 순서를 바꾼다.
  - 호출처: `db/meetings.py`에 `write_model_inventory(` 호출 한 줄을 넣는다.
  - import: `wiring.py` 맨 위에 `import numpy`.
  - live: 한 `WorkerError`를 TRANSIENT로.
- [ ] **Step 3:** 커밋: `test(worker): 주석으로만 적힌 구조·대조 규칙을 테스트로 옮긴다`.

### Task 5: 부모 import 경량

**Files:** Modify `be/worker/tests/test_model_specs.py:90`

- [ ] `test_importing_specs_stays_light`를 모듈별 `pytest.mark.parametrize`로 넓힌다.
  - 대상: `models.specs`, `models.bundle`, `models.cache_scan`, `models.disk`, `inventory`, `capabilities`, `browser_guard`, `wiring`.
  - 금지 목록: 기존 튜플 + `numpy`.
  - 지금 실패하는 모듈은 docstring 주장이 틀린 것이다. 그 모듈은 D⚠로 기록하고 대상에서 뺀다(PR 3에서 문구를 고친다).
- [ ] 위반: `models/disk.py` 맨 위에 `import numpy` → FAIL을 보고 되돌린다.
- [ ] 커밋: `test(worker): 부모 import 경량 규칙을 모듈 목록으로 넓힌다`.

### Task 6: 단위 테스트

기존 파일 옆에 케이스를 더한다. 각 케이스마다 위반을 넣어 FAIL을 보고 되돌린다. 주제별로 커밋한다.

- `tests/test_align.py`
  - 이웃 간격이 같으면 앞 화자를 쓴다.
  - 앞뒤가 같은 화자면 그 화자를 쓴다.
  - 위반: 비교를 `<`에서 `<=`로.
- `tests/test_identify.py`
  - 모든 결과에서 `speaker_id`와 `suggested_speaker_id`가 동시에 있지 않다.
  - `similarity is not None` ⇔ 둘 중 하나가 있다. 미식별(둘 다 None)도 허용한다.
- `tests/test_process_meeting.py`(또는 stt_spans 테스트): align의 `failed_spans`가 패딩 전 원본 span이다. 위반: 패딩 span을 넘긴다.
- `tests/test_model_jobs.py`(다운로드 핸들러): `on_failure`는 취소와 최종 실패에서만 readiness key를 지운다. 재시도가 남은 TRANSIENT에서는 남긴다.
- `shared_state_enabled`를 이미 다루는 테스트 파일(`grep -l SHARED_STATE tests/`): `DAMWHA_SHARED_STATE`가 `"0"`·`"false"`여도 `shared_state_enabled()`는 참이다. `"off"`만 끈다. 현재 동작을 고정하는 것이다.
- `tests/test_config.py`
  - `2*HF_DOWNLOAD_TIMEOUT_SECONDS + 1 < HF_STALL_SECONDS`.
  - `hf_limits()` 폴백.
- `tests/test_supervisor.py`
  - `connect_fn`이 던지면 `run_single_job`이 예외를 전파한다.
  - shutdown 중 자식이 nonzero로 끝나도 크래시 reap·backoff가 없다(`_StubProc(1)` + spawn 중 `shutdown.set`).
- `tests/test_capabilities.py`
  - `detect`나 connect가 던져도 `report_host_capabilities`는 던지지 않는다.
  - arch 별칭 `x86_64→x64`, `aarch64→arm64`, `AMD64→x64`.
- `tests/test_contracts.py`: 등록 안 된 type이면 `parse_payload`가 `ValueError`.
- `tests/test_process_meeting.py`(로그 개인정보)
  - 발화 텍스트 `"민감한발화XYZ"`와 절대 경로가 든 회의를 fake 모델로 돌린다.
  - caplog에 진행·단계 로그가 1개 이상 있음을 단언한다.
  - 그리고 그 문자열이 어느 레코드에도 없음을 단언한다.
  - 위반: 단계 detail에 텍스트를 넣는다.

### Task 7: 주석 삭제와 PR

- [ ] Task 4~6의 검사가 대신하는 주석 **문장**만 지운다. 같은 블록의 다른 문장은 PR 3·4 몫이다.
  - 커밋: `docs(worker): 검사로 옮긴 규칙 주석을 지운다`.
- [ ] 대응표를 만든다: 분류표 B 37행 + 섞인 분류(`B·D⚠`, `w2.md:113` 등) → 테스트 이름 / D 재분류(이유) / 이슈.
  - `embed_service` 행(`w2.md:169,175,176,178`)은 D로 재분류한다(spec §5: CI에 FastAPI가 없다).
  - 타입으로만 닫을 수 있는 행(`w1.md:113`, `w3.md:78`)은 PR 2 A 처리로 둔다.
- [ ] ruff, worker 전체 테스트, desktop·be 상대 대조 테스트를 돌린다.
- [ ] codex 리뷰("검사에 구멍이 있는가 / 공허한 테스트")를 받는다.
- [ ] PR을 만든다. 본문: 위반 확인 표, 대응표, `Refs #187`.

---

## PR 2 — 작은 C (브랜치 `refactor/issue-187-worker-code`, PR 1 머지 후)

### Task 8: 이슈

- [ ] worker C 이슈를 등록한다. 항목은 spec §4.3의 "worker C 이슈" 행 전부와 죽은 코드다. `Refs #187`.
- [ ] #219 본문 라이브 `source: 'mic'` 항목에 `be/worker/damwha_worker/jobs.py` `MicSource` 위치를 더한다.

### Task 9: 안 쓰는 Settings 필드

**Files:** `damwha_worker/config.py`, `models/whisper_mlx.py:5-8`, `be/worker/.env.example`, `be/docs/worker-architecture.md:554`, Test `tests/test_config.py`

- [ ] **Step 1:** 테스트를 쓴다. `monkeypatch.setenv`로 `FFMPEG_BIN`·`FFPROBE_BIN`·`STT_CHUNK_MINUTES=25`를 주고 `Settings(...)`가 만들어진다. 지금 코드에서 PASS인지 확인한다.
- [ ] **Step 2:** `ffmpeg_bin`·`ffprobe_bin`·`stt_chunk_minutes` 필드를 지우고, 문서 두 곳을 고친다. 레포 안에서 읽는 곳이 0건인지 grep한다(`desktop/ deploy/ be/worker/scripts be/worker/tests`).
- [ ] **Step 3:** Step 1 테스트와 `tests/test_ffmpeg.py` → PASS.
- [ ] **Step 4:** 커밋: `refactor(worker): 아무도 읽지 않는 Settings 필드를 지운다`.

### Task 10: import·재수출·CUDA

- [ ] `models/bge_embed.py`: 파일 끝 import를 위로 올리고 `noqa: E402`를 지운다. 스펙 줄 번호 인용은 심볼 이름으로 바꾼다.
- [ ] `__main__.py:19`: 재수출을 `__all__`로 명시하고 `noqa: F401`을 지운다. 재수출 이름을 import하는 기존 테스트가 PASS해야 한다.
- [ ] `models/whisper_faster.py`: CUDA 분기(`:61,70` 부근)를 지운다. device는 `cpu`만 받는다는 단언 테스트를 먼저 둔다(`registry.py:32,72` 호출 모양).
- [ ] 항목마다 지키는 테스트를 확인하고 커밋한다.

### Task 11: 타입 별칭 (A 처리)

- [ ] `jobs.py:68` `build_live_source`의 서명을 `Callable[[LiveJobPayload, Storage, dict], object]`로 바꾼다.
- [ ] `align.py`의 `arbitrate`·`resolve_fragment` 인자는 `speaker_arbiter`의 별칭을 재사용한다.
- [ ] 서명을 되풀이하던 주석을 지운다. 대응표에는 "A(타입 검사기 없음)"로 적는다.

### Task 12: PR 2

- [ ] ruff, worker 전체 테스트, 상대 대조 테스트를 돌린다.
- [ ] codex 리뷰("동작이 바뀌었는가")를 받는다.
- [ ] PR 본문: 항목별 지키는 테스트, 레포 안 읽는 곳 0건 grep 결과, 알려진 차이(`STT_CHUNK_MINUTES` 검증), `Refs #187`.

---

## PR 3 — 정리 w1·w2·w3 (브랜치 `refactor/issue-187-worker-cleanup-1`, PR 2 머지 후)

### Task 13

- [ ] 범위: 루트 모듈(`__main__`·dispatch·jobs·errors·config·heartbeat·console·reaper·runtime_report·wiring·browser_guard·storage·output_language·contracts·lens/summary client·llm_*·embed_service·capabilities·inventory), `db/`, `audio/`.
- [ ] 커밋을 셋으로 나눈다.
  - 커밋 1 `A 삭제`: 서명을 되풀이하는 docstring은 지운다. 공개 함수의 반환·예외 계약은 남긴다.
  - 커밋 2 `B✓ 규칙 문장 삭제`.
  - 커밋 3 `낡은 D 수정`: `w1`·`w2`·`w3`의 D⚠와 `codex-worker.md`의 루트·db·audio 행을 합친다. 개수·버전(handler 여덟, v1~v6, 120초), 책임 서술(queue·live·lenses·dispatch·heartbeat·downloads 머리말 중 #228 자리 제외), 다른 런타임 관계(runtime_report·embed·registry import 위치)를 고친다.
- [ ] 끊어진 참조를 grep으로 찾는다: `Task [0-9]`, `Phase [0-9]`, `R-[0-9]`, `P[0-9]-C[0-9]`, `fix round`, `Minor [0-9]`, `task-[0-9]+-report`, `브리프`, `\.py:[0-9]{3,}`(외부 라이브러리 줄 번호). 스펙 절 참조(§)는 남긴다.
- [ ] 이슈 번호를 단다: worker C 이슈(spawn SIGTERM, downloads 추정·계수, llm_server 별도 연결, stop·seal 대기, ffmpeg 6시간), #219(`MicSource`), #227(`contracts.py:323`), #228(`downloads.py:37`·`db/core.py:31`).
- [ ] `heartbeat.py:55` "psycopg 연결은 스레드 간 공유 불가"는 psycopg3 문서로 확인한 뒤 판정한다(context7).
- [ ] B✓ 변이 표본: 파일마다 하나, 20개 이상. 표를 PR 본문에 싣는다.
- [ ] ruff, worker 전체 테스트, 상대 대조 테스트를 돌린다.
- [ ] codex 리뷰("지운 주석 중 D였던 것")를 받는다. PR을 만든다.

## PR 4 — 정리 w4·w5 (브랜치 `refactor/issue-187-worker-cleanup-2`, PR 3 머지 후)

### Task 14

- [ ] 범위: `models/`, `evaluation/`, `pipeline/`. 커밋 셋은 Task 13과 같다.
  - D⚠ 예: `registry.py:23` v1-v3, `pipeline/stage.py:1` "세 파이프라인", `registry.py:1-4` import 위치, 라이브러리 줄 번호 인용.
- [ ] 이슈 번호: #226(`live_session.py:255`), worker C 이슈(`live_session.py` 대기·폴링, `ffmpeg.py:25`).
- [ ] B✓ 변이 표본, ruff, worker 전체 테스트, 상대 대조 테스트, codex 리뷰를 거쳐 PR을 만든다.

### Task 15: 결과 보고서

- [ ] 루트 `pnpm build`·`pnpm test`·`pnpm lint`와 `pnpm worker:test`를 돌린다.
- [ ] 적용 전(`f05ae9a8`)과 후의 비율을 잰다.
  - 측정 스크립트는 `#` 줄 수와 AST docstring 줄 수를 합한다. 대상은 `damwha_worker/` 전체다.
  - 스크립트를 보고서에 싣는다. 기준값은 2,380/11,381이다.
- [ ] 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-worker-comment-cleanup-results.md`를 쓴다.
  - spec·plan 링크와 PR 넷
  - 검증 명령과 그 결과
  - B 행별 처리
  - C 처리 표
  - 완료 조건(spec §7) 판정
  - 남은 일: fe/src와 소형 패키지
