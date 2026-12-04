# worker 자식 크래시 원인 기록·백오프 — 결과

- 스펙: [2026-12-04-issue-104-child-crash-cause-design.md](../specs/2026-12-04-issue-104-child-crash-cause-design.md)
- 계획: [2026-12-04-issue-104-child-crash-cause.md](../plans/2026-12-04-issue-104-child-crash-cause.md)
- 브랜치: `fix/issue-104-child-exit-cause` (base `dev` `8eca56b8`)

## 검증

| 명령 | 결과 |
|---|---|
| `uv run --directory be/worker pytest -q` | 1027 passed (P2 수정 전 전체), 수정 뒤 관련 3개 파일 114 passed |
| `uv run --directory be/worker ruff check .` | All checks passed |
| `pnpm fe test` | 1051 passed |
| `pnpm fe exec tsc -b` / `pnpm fe lint` | 통과 / 기존 경고 1건(`saved-utterance-dashboard.tsx`) |

TDD: worker 새 테스트 17건, fe 1건이 구현 전에 실패했다. claim 전 크래시 테스트는 기존 동작을 고정하는 테스트라 처음부터 통과했다.

## 스펙과 달라진 점

- §4는 "크래시 회수가 DB 오류로 실패하면 재접속 뒤 기본 회수가 되돌린다"였다. Codex 브랜치 리뷰(P2)에서
  연결이 살아 있는 일시 오류면 재접속이 일어나지 않아 job이 30분 reaper까지 `running`에 남는다는 지적이 나왔다.
  그래서 크래시 회수가 실패해도 이어서 기본 회수(`reap_own_orphans`)를 시도하도록 바꿨다(`e22aa4d8`).

## 완료 기준

| 기준 | 판정 | 근거 |
|---|---|---|
| C1 claim 뒤 SIGKILL → worker_crashed + 30초 백오프로 재queue | 충족 | `test_supervisor_records_the_crash_on_the_job_its_child_claimed`, 격자 queued 케이스의 백오프 값 |
| C2 격자의 상태 전이 유지 + 딸린 행에 원인 | 충족 | `test_reap_crashed_child_grid` 11 케이스 |
| C3 기존 고아·남의 worker 행에는 원인 없음 | 충족 | `test_reap_crashed_child_touches_only_rows_claimed_after_spawn`, `..._crash_before_claim_leaves_older_orphans_without_a_cause` |
| C4 백오프 중 job만 있으면 peek false | 충족 | `test_peek_queued_ignores_jobs_waiting_out_a_backoff` |
| C5 fe 전용 문구 | 충족 | `meeting.test.tsx` "작업 프로세스가 죽어 실패했으면…" |
| C6 기존 테스트 통과 | 충족 | 위 표 |

실제 메모리 압박으로 자식이 SIGKILL되는 재현은 하지 않았다(스펙 §4 범위 밖).
