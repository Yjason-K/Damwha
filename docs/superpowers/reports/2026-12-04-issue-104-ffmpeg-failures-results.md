# ffmpeg 실패 분류·타임아웃·메시지 정리 — 결과

- 스펙: [2026-12-04-issue-104-ffmpeg-failures-design.md](../specs/2026-12-04-issue-104-ffmpeg-failures-design.md)
- 계획: [2026-12-04-issue-104-ffmpeg-failures.md](../plans/2026-12-04-issue-104-ffmpeg-failures.md)
- 브랜치: `fix/issue-104-ffmpeg-failures` (base `dev` `933a78cb`)

## 검증

| 명령 | 결과 |
|---|---|
| `uv run --directory be/worker pytest -q` | 1046 passed |
| `uv run --directory be/worker ruff check .` | All checks passed |
| 번들 ffmpeg(`desktop/build/ffmpeg/bin/ffmpeg`, 9.0.1)로 오디오 없는 영상·없는 파일·손상 파일 stderr 확인 | Homebrew 9.0.1과 같은 문구 |

TDD: runner 시그니처 변경으로 기존 테스트를 포함한 `test_ffmpeg.py` 27건이 구현 전에 실패했다. 리뷰 대응 2건도 각각
실패하는 테스트를 먼저 넣었다.

## 스펙과 달라진 점 (Codex 브랜치 리뷰)

- P2: 끝 세 줄이 상한을 넘으면 앞에서 잘라 마지막 진단 줄을 잃었다 → 끝을 기준으로 자른다.
- P2: 헤더 복구와 임시 파일 생성을 한 try로 묶어, 대상 디렉터리가 사라진 `FileNotFoundError`도 `source_missing`이 됐다
  → 원본 작업에만 그 분류를 쓰고, 대상 쪽은 `ENOSPC`만 `DISK_FULL`로 가른다.

## 완료 기준

| 기준 | 판정 | 근거 |
|---|---|---|
| C1 경우별 코드·종류 | 충족 | `test_normalize_classifies_ffmpeg_failures_by_stderr`, `..._missing_source_...`, `..._source_removed_while_running_...`, `test_missing_or_unrunnable_binary_...`, `test_timeouts_are_bounded_and_transient`, `test_disk_full_around_the_subprocess_is_disk_full` |
| C2 실제 ffmpeg | 충족 | `test_real_ffmpeg_failures_are_classified` (PATH의 ffmpeg) |
| C3 기본 runner kill | 충족 | `test_default_runner_kills_a_hung_process` |
| C4 메시지 repr 아님·500자 | 충족 | `test_normalize_message_is_...`, `test_long_stderr_keeps_its_final_line`, `test_probe_failure_message_is_trimmed` |
| C5 임시 파일 정리·기존 결과 보존 | 충족 | ENOSPC·바이너리 실행 불가 테스트, `test_cleanup_failure_does_not_mask_the_original_error` |
| C6 전체 테스트·ruff | 충족 | 위 표 |
