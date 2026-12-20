# #187 be/worker 주석 정리 — 결과

- 작성일: 2026-12-17
- 스펙: [`specs/2026-12-16-issue-187-worker-comment-cleanup-design.md`](../specs/2026-12-16-issue-187-worker-comment-cleanup-design.md)
- 계획: [`plans/2026-12-16-issue-187-worker-comment-cleanup.md`](../plans/2026-12-16-issue-187-worker-comment-cleanup.md)
- 점검 기록: [`reports/2026-12-16-issue-187-worker-audit/`](2026-12-16-issue-187-worker-audit/) (기준 커밋 `f05ae9a8`)
- 이슈: #187. 함께 연 이슈와 항목은 다음과 같다.
  - #230: worker C 이슈. 중·대 C와 죽은 코드를 모았다.
  - #219: 라이브 `MicSource`를 기존 항목에 더했다.
  - #226: 늦게 잡은 라이브 세션의 첫 프레임 문제.
  - #227·#228: 점검 중 찾은 결함.
  - #234: 정리 중 찾은 라이브 클립 화자 오귀속.

## 1. PR

| PR | 범위 | 병합 커밋 |
|---|---|---|
| #229 | 주석에만 있던 규칙을 테스트와 ruff `BLE001`·`RUF100`으로 옮기고, 그 규칙 문장을 지운다. 구조·대조 테스트는 `tests/test_structure.py`, 헬퍼는 `tests/source_helpers.py`에 있다 | `6d85b3b5` |
| #231 | 작은 C를 고친다: `ffmpeg_bin`·`ffprobe_bin`·`stt_chunk_minutes` 제거, faster-whisper CUDA 분기 제거, `bge_embed` import 위치, `__main__` `__all__`, 서명 주석을 타입 별칭으로 | `a059a7ab` |
| #232 | 정리 1/2(w1·w2·w3): 루트 모듈, `db/`, `audio/` | `ed030c7f` |
| #233 | 정리 2/2(w4·w5): `models/`, `evaluation/`, `pipeline/` | `c35ab3e6` |

넷 다 `dev`로 나갔다. 앞 PR이 병합된 뒤에 다음 PR을 시작했다(스펙 §5). 넷 다 CI 4개 잡이 green일 때 병합했다.

## 2. 주석 비율 (스펙 §6: `#` 줄 + AST docstring 줄, `be/worker/damwha_worker/`의 `.py`)

| 시점 | 파일 | `#` 줄 | docstring 줄 | 주석 / 전체 | 비율 |
|---|---|---|---|---|---|
| 적용 전 `f05ae9a8` | 75 | 777 | 1,603 | 2,380 / 11,381 | 20.9% |
| #229 뒤 `6d85b3b5` | 75 | 774 | 1,601 | 2,375 / 11,376 | 20.9% |
| #231 뒤 `a059a7ab` | 75 | 774 | 1,598 | 2,372 / 11,371 | 20.9% |
| #232 뒤 `ed030c7f` | 75 | 733 | 1,404 | 2,137 / 11,094 | 19.3% |
| #233 뒤 `c35ab3e6` | 75 | 692 | 1,317 | 2,009 / 10,961 | 18.3% |

- 주석이 371줄 줄었다.
- #229에서 지운 죽은 `noqa` 23곳은 꼬리 주석이라 `#` 줄 수에 잡히지 않는다.
- 스펙에는 비율 목표가 없다. 남은 주석은 대부분 D다(사고 이력, 외부 제약, 실측, 다른 런타임과의 계약). 규칙과 이유가 한 문장에 섞인 B✓ 행도 D로 남겼다(§3).

측정 스크립트(적용 전 값이 점검 보고서의 2,380 / 11,381과 같게 나오는 것을 확인했다):

```python
import ast, subprocess, sys

def measure(rev):
    files = subprocess.run(
        ["git", "ls-tree", "-r", "--name-only", rev, "be/worker/damwha_worker/"],
        capture_output=True, text=True, check=True,
    ).stdout.split()
    files = [f for f in files if f.endswith(".py")]
    total = hashes = docs = 0
    for f in files:
        src = subprocess.run(["git", "show", f"{rev}:{f}"], capture_output=True, text=True, check=True).stdout
        lines = src.splitlines()
        total += len(lines)
        hashes += sum(1 for l in lines if l.lstrip().startswith("#"))
        for node in ast.walk(ast.parse(src)):
            body = getattr(node, "body", None)
            if (isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
                    and body and isinstance(body[0], ast.Expr)
                    and isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str)):
                docs += body[0].end_lineno - body[0].lineno + 1
    return len(files), total, hashes, docs

for rev in sys.argv[1:]:
    n, total, hashes, docs = measure(rev)
    c = hashes + docs
    print(f"{rev}\t{n} files\t# {hashes}\tdoc {docs}\t{c:,} / {total:,}\t{c / total:.1%}")
```

실행: 레포 루트에서 `python3 worker_ratio.py f05ae9a8 6d85b3b5 a059a7ab ed030c7f c35ab3e6`.

## 3. 분류별 처리

| 분류 | 처리 | 어디서 |
|---|---|---|
| A 삭제 | 서명·이름·본문을 되풀이하는 docstring과 주석을 지웠다. 공개 함수의 반환·예외 계약은 남겼다(`run_single_job`의 exit code, `whisper_language`, `load_mono`, `merge_clusters`, `speaker_arbiter`의 반환 등). 리뷰에서 계약으로 판정된 A는 되살렸다(`run_supervisor` exit code 정책, `timed_stage`의 `tick_seconds=None`) | #232, #233 |
| B → 검사 | 분류표의 B 행 전부를 처리했다(§4 표) | #229, #231 |
| B✓ 삭제 | 테스트가 이미 지키는 규칙 문장만 지웠다. 규칙과 이유가 한 문장에 섞인 행은 D로 남겼다. 실측 수치와 사고 이력은 그대로 둔다(align 턴당 21개, 두 단어 이하 25% → 13.5% 등). 변이 표본은 아래 표에 있다 | #232, #233 |
| C 수정 | 스펙 §4.3의 PR 2 행 다섯 개 전부. 레포 안 설정 기준으로 동작이 같다는 것을 테스트로 보였다(`test_config.py`의 남은 env 기동 테스트, `test_offline_load.py`의 int8·cpu 테스트) | #231 |
| C → 이슈 | §4.3의 이슈 행 전부. 코드 주석이 이슈 번호를 가리킨다. #230: spawn 직후 SIGTERM 창, downloads 접두사 추정과 디스크 계수 1.2, llm_server 별도 연결, stop·seal 대기, 입력 상태 폴링, ffmpeg 6시간, 죽은 코드 넷. #219: `MicSource`. #226: 첫 프레임 오프셋 | #229~#233 |
| D⚠ 수정 | 지금 코드와 어긋난 개수·버전·책임 서술·다른 런타임과의 관계를 고쳤다. 예: handler 여덟, process_meeting v1~v6, heartbeat의 psycopg 연결 이유, registry import 위치, 무진행 120초, live stop·seal은 API가 한 UPDATE로 쓴다. 끊어진 참조(`Task N`, `fix round`, `Minor N`, `R-9c-*`, 외부 라이브러리 줄 번호)는 지우거나 심볼 이름으로 바꿨다 | #232, #233 |
| 주석이 맞고 코드가 틀린 것 | 주석은 그대로 두고 번호를 달았다. `DAMWHA_SHARED_STATE=off` 읽기(#228)는 주석이 틀린 약속을 하고 있어서 "그래야 하지만 지금은 아니다"로 고쳤다 | #232, #233 |

**B✓ 변이 표본**(스펙 §4.5: 파일마다 하나 이상, PR당 20건 이상)

| PR | 표본 | FAIL | PASS → 되살림 | 기타 |
|---|---|---|---|---|
| #232 | 77 + codex 후속 4 | 69 + 0 | 7 + 4 | 판정 불가 1건: 무한 루프라 다른 변이로 다시 돌려 FAIL. 후속 4건: 태그 상한 1, `run_supervisor` exit code 3 |
| #233 | 47 | 45 | 2 | 서브에이전트 41건 + 독립 재현 6건 |

PASS가 난 규칙은 테스트가 지키지 않는 규칙이므로, 주석을 되살려 D로 남겼다. 목록은 각 PR 본문의 변이 표에 있다. 예: `errors.py`의 401·403 규칙은 지키는 테스트가 `huggingface_hub` 없으면 skip된다. `cluster_merge`의 연쇄 병합은 centroid 재계산을 빼도 통과한다.

**codex 리뷰**: 정리 PR마다 두 번 돌렸다(1차, 그리고 반영 뒤 전체 diff로 2차).

| PR | 1차 | 2차 |
|---|---|---|
| #232 | 10건 중 9건 반영 | 5건 중 3건 반영 |
| #233 | 10건 중 8건 반영 | 7건 중 6건 반영 |

받지 않은 지적과 그 이유는 PR 본문에 있다.

## 4. B 행별 처리

분류표의 B 행과 그 처리는 #229 본문의 "분류표 B 대응" 표가 원본이다. 요약하면 다음과 같다.

| 분류표 행 | 규칙 | 처리 |
|---|---|---|
| w1.md:20 | 자식은 재접속하지 않고 connect 실패를 전파한다 | `test_supervisor.py::test_run_single_job_propagates_a_connect_failure` |
| w1.md:48 | shutdown 중 자식 종료는 크래시가 아니다 | `test_supervisor.py::test_supervisor_does_not_treat_a_child_exit_during_shutdown_as_a_crash` |
| w1.md:54 | HF 훅은 모델 스택 전에 걸고, supervisor에는 걸지 않는다 | `test_structure.py::test_hf_progress_hook_is_installed_before_the_model_stack_and_only_in_the_child` |
| w1.md:60 | 호스트 보고 실패가 워커를 막지 않는다 | `test_capabilities.py::test_report_host_capabilities_never_raises` |
| w1.md:91 | 등록되지 않은 type은 ValueError | `test_contracts.py::test_unregistered_job_type_is_rejected` |
| w1.md:113 | 라이브 오디오 소스 빌더 서명 | 타입 별칭(#231) |
| w1.md:143 | 최종 실패·취소 시 readiness key를 지운다 | B✓. 기존 `test_model_jobs.py` final_failure·retry·cancel |
| w1.md:145 | DeleteModelHandler는 TRANSIENT를 재시도한다 | `test_model_jobs.py::test_delete_handler_retries_a_transient_failure` |
| w1.md:193 | 앱은 HF 상한 env를 넘기지 않는다 | `test_structure.py::test_the_app_does_not_pass_hf_limits_as_env` |
| w1.md:195 | 2×download+1 < stall | `test_config.py::test_hf_download_timeout_resumes_once_inside_the_stall_window` |
| w1.md:205 | STALE_MS = heartbeat × 3 | `test_structure.py` STALE_MS 대조 |
| w1.md:263 | 다섯 프로세스가 runtime_facts를 남긴다 | `test_structure.py::test_every_worker_process_logs_its_runtime_facts` |
| w1.md:273 | wiring에 최상위 import가 없다 | `test_structure.py` wiring 검사 |
| w1.md:283 | browser_guard는 가볍다 | `test_model_specs.py::test_importing_specs_stays_light[browser_guard]` |
| w2.md:14 | SummaryLanguage ↔ contracts | `test_structure.py` 어휘 대조 |
| w2.md:105 | 진행 보고 연결 상한이 다운로드 훅과 같다 | `test_structure.py::test_llm_progress_connection_bounds_match_the_download_hook` |
| w2.md:113 | stderr 감시를 준비 대기보다 먼저 시작한다 | `test_structure.py::test_llm_stderr_relay_starts_before_waiting_for_readiness` |
| w2.md:169·175·176·178 | embed_service | D로 재분류. CI venv에 FastAPI가 없어 import할 수 없다(스펙 §5) |
| w2.md:187 | capabilities 키 ↔ zod | `test_structure.py` 대조 |
| w2.md:188 | arch는 Node 어휘다 | `test_capabilities.py::test_detect_reports_arch_in_node_vocabulary` |
| w2.md:202·210, w4.md:33·198 | 부모가 import하는 모듈은 가볍다 | `test_model_specs.py::test_importing_specs_stays_light` 모듈 목록 |
| w3.md:50 | model_inventory writer는 하나다 | `test_structure.py` 호출처 검사 |
| w3.md:78 | signal 어휘는 셋이다 | Literal 타입(#231) |
| w3.md:84 | committed_bytes NULL → 0 | B✓. 기존 `test_db_live.py::test_get_live_input_state_reports_none_stop_or_lost`(변이 FAIL) |
| w3.md:139 | reap_own_orphans 호출처는 하나다 | `test_structure.py` 호출처 검사 |
| w3.md:186 | position_ms 계약 | `test_structure.py::test_every_live_audio_source_exposes_position_ms` |
| w5.md:29 | 동점이면 앞 화자 | `test_align.py::test_undecidable_fragment_equidistant_from_both_neighbors_goes_to_the_earlier_one` |
| w5.md:96 | ClusterMatch의 id는 최대 하나, similarity ⇔ id | `test_identify.py::test_every_match_sets_at_most_one_id_and_similarity_iff_an_id` |
| w5.md:136 | live_session 오류는 전부 PERMANENT | `test_structure.py` WorkerError 검사 |
| w5.md:201·280 | 로그에 발화 텍스트·절대경로가 없다 | `test_process_meeting.py::test_stage_logs_carry_no_utterance_text_or_absolute_path` |
| w5.md:242 | 실패 분류에 원본 span | B✓. 기존 `test_partial_stt_failure_marks_transcribe_failed_per_segment` |

- 이슈로 뗀 B는 없다.
- 분류표 밖에서 찾아 더한 검사가 둘 있다: `DAMWHA_SHARED_STATE` 어휘(0·false 케이스), `hf_limits` 설정 실패 폴백(#229).

## 5. 완료 조건 (스펙 §7)

| 조건 | 판정 | 근거 |
|---|---|---|
| PR 1~4가 `dev`에 머지됐다 | 충족 | §1 |
| 분류표의 B 행마다 검사가 있거나, 없는 이유가 결과 보고서에 있다 | 충족 | §4. embed_service 네 행은 D 재분류 이유가 있다 |
| 추가한 검사마다 위반 확인 기록이 PR 본문에 있다 | 충족 | #229 "위반 확인", #231 "항목과 지키는 테스트"(먼저 RED, 변이 FAIL) |
| §4.3의 C가 고쳐졌거나 해당 주석이 이슈 번호를 가리킨다 | 충족 | §3. `rg "#230\|#226\|#219\|#228" be/worker/damwha_worker`로 각 위치를 확인했다 |
| ruff `BLE001`·`RUF100`이 켜졌다. 남은 `noqa`는 모두 무언가를 억제한다. 지시문 없는 넓은 `except`는 lint에 걸린다 | 충족 | #229. `uv run ruff check .` 통과 |
| A·B✓·D⚠ 처리 후 worker ruff·pytest, 루트 build·test·lint, desktop·be의 worker 대조 테스트가 통과한다 | 충족 | §6 |
| 결과 보고서에 적용 전후 비율과 분류별 처리 결과가 있다 | 충족 | §2·§3·§4 |

## 6. 검증 (`dev` `c35ab3e6`, 2026-12-17)

| 명령 | 결과 |
|---|---|
| `uv run --directory be/worker ruff check .` | All checks passed (PR마다) |
| `uv run --directory be/worker pytest -q` | 1114 passed (models extra가 있는 venv). §7 수정 뒤 1115 |
| `pnpm worker:test` | 1114 passed |
| desktop `tests/contracts/worker.test.ts`, be `test/structure.spec.ts` | 7 passed, 12 passed (PR마다) |
| 루트 `pnpm build` | 통과 |
| 루트 `pnpm lint` | 통과. fe 경고 1건(`react-hooks/exhaustive-deps`)은 이 작업 범위 밖이다 |
| 루트 `pnpm test` | be 90 suites 1217, desktop 1922, fe 1072, cli 124, share 84+10, site 30, share-view 11, 전부 통과 |

루트 `pnpm test`의 첫 실행에서는 be e2e 2건이 `socket hang up`으로 실패했다(`lenses`, `saved-utterances`). 두 suite만 다시 돌리니 71 passed였고, 루트 전체를 다시 돌린 위 표도 전부 통과했다. 이 작업은 `be/src`를 바꾸지 않았다. 로컬 e2e 포트 충돌(#222)과 같은 양상이다.

## 7. 최종 리뷰

`f05ae9a8..c35ab3e6` 전체를 처음 보는 리뷰어(Opus)가 읽었다. Critical은 없었다.

리뷰어가 변이로 확인한 것:
- 변이는 별도 worktree에서 돌렸다. CI와 같은 models 없는 venv다.
- #229 테스트 일곱 곳을 변이했고 모두 FAIL했다. 상투구 필터, `FractionProgress` 최대값, STT 마지막 unit, 생존 라벨, requeue 백오프 지수, 라이브 `on_shutdown` 등이다.
- #231이 본문에 적은 것보다 동작을 더 바꾼 곳은 없었다.
- #232·#233의 다른 런타임 사실 대조(공유 행 세 키, 120초, 0.8, 봉인 UPDATE, job type 8개 등)는 모두 맞았다.

Important 1건과 Minor 4건 중 4건을 이 PR에서 고쳤다(`7358e9f8`).

- **Important** — `contracts.py` `SearchEmbedding`: 차원이 틀린 색인 job을 "PERMANENT로 거절한다"는 문장에 `#227`만 붙어 있었다. 그런데 #227이 바로 그 문장이 거짓이라는 이슈다. `classify`에 해당 분기가 없어 지금은 TRANSIENT로 재시도된다고 고쳤다.
- **Minor** — `ecapa_embed.py` 경로 캐시 주석: 결함을 사실처럼 적고 있었다. #234를 달았다.
- **Minor** — `test_offline_load.py::test_faster_whisper_runs_int8_on_cpu`: #231이 CUDA 분기 제거의 근거로 든 테스트다. 그런데 모듈 머리의 `importorskip("huggingface_hub")` 때문에 CI에서는 skip됐다. CI에서도 도는 `test_whisper_adapters.py`로 옮겼다. `compute_type="float16"` 변이에서 FAIL한다.
- **Minor** — 라이브 `on_failure`가 `retry`를 무시하는 규칙: 지키는 worker 테스트가 없었다. 기존 테스트는 `max_attempts=1`이라 `retry`가 참인 경우가 없었다. `test_dispatch_live.py::test_live_failure_ignores_retry_budget_left_on_the_row`를 더했다. `if retry: requeue` 변이에서 `'requeued' == 'failed'`로 FAIL한다.

남긴 1건(Minor, deferred): `test_config.py::test_leftover_env_for_removed_fields_does_not_block_startup[shell]`은 아무것도 지키지 않는다. pydantic-settings는 셸 env의 모르는 키를 원래 보지 않는다. 규칙은 dotenv 케이스가 지키고, shell 케이스는 해롭지 않아 그대로 둔다.

리뷰어가 판단하지 않은 것: `repair_streaming_header`는 `fmt`를 보지 않고 2바이트 단위로 내림한다. 그래서 스테레오나 24비트 업로드 WAV의 끝 1바이트를 잘라낼 수 있어 보인다. 이 작업 전부터 있던 동작이라 범위 밖으로 둔다.

수정 뒤 `uv run pytest -q` 1115 passed(옮긴 테스트 1, 더한 테스트 1), ruff 통과.

## 8. 남은 일

- #230: worker C의 근본 수정과 죽은 코드.
- #219: 라이브 `MicSource`.
- #226: 라이브 첫 프레임 오프셋.
- #227·#228: 점검 중 찾은 결함.
- #234: 라이브 클립 화자 오귀속.
- #187의 나머지 범위: fe/src와 소형 패키지.
