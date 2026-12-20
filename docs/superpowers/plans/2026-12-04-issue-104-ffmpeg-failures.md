# ffmpeg 실패 분류 구현 계획

**Spec:** [2026-12-04-issue-104-ffmpeg-failures-design.md](../specs/2026-12-04-issue-104-ffmpeg-failures-design.md)

1. 실패하는 테스트부터: `be/worker/tests/test_ffmpeg.py` — runner 시그니처 `(cmd, timeout)`로 기존 가짜 runner 갱신,
   원본을 실제 임시 파일로. 새 테스트: stderr별 분류, 메시지 정리, 원본 없음(전·중), 바이너리 실행 불가(둘 다),
   타임아웃 값·TRANSIENT, 기본 runner kill, probe 메시지, 주변 ENOSPC, 정리 실패, 실제 ffmpeg.
2. `errors.py`: `SOURCE_MISSING`·`NO_AUDIO_TRACK`·`FFMPEG_MISSING`·`FFMPEG_TIMEOUT`.
3. `pipeline/ffmpeg.py`: `_run(cmd, timeout)`, `_invoke`, `_message`, `_normalize_failure`, `_disk_full`, 상한 상수,
   `-hide_banner -loglevel error`.
4. 문서: `be/CLAUDE.md` 실패 분류 항목.
5. 검증: `uv run pytest -q`, `uv run ruff check .`.
