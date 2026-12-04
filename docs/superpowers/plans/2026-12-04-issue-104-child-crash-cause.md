# worker 자식 크래시 원인 기록·백오프 구현 계획

**Spec:** [2026-12-04-issue-104-child-crash-cause-design.md](../specs/2026-12-04-issue-104-child-crash-cause-design.md)

1. 실패하는 테스트부터 (worker, testcontainers)
   - `tests/test_reap_grid.py`: `test_reap_crashed_child_grid`(기본 격자 재생 + 원인·백오프·딸린 행), 백오프 상한,
     spawn 이후 행만, current_job_id 가드.
   - `tests/test_db_lifecycle.py`: 백오프 중 job은 peek false.
   - `tests/test_supervisor.py`: `describe_exit`, claim 뒤 크래시가 원인을 남김, claim 전 크래시 + 기존 고아.
2. `db/queue.py`: `_REAP_SQL` 조각화, `reap_crashed_child`, `db_now`, peek 조건. `db/__init__.py` export.
3. `__main__.py`: `describe_exit`, `_reap_crashed_child`, peek 직후 `db_now`, 크래시 분기 교체.
4. fe `pages/meeting.tsx` 실패 배너 문구 + `meeting.test.tsx`.
5. 문서: `be/CLAUDE.md`(회수 경로·백오프 예외·peek), `be/docs/worker-architecture.md`.
6. 검증: worker `uv run pytest -q`, `uv run ruff check .`; fe `pnpm test`, `pnpm exec tsc -b`, `pnpm lint`.
