# worker 자식 크래시의 원인 기록·백오프와 백오프 중 헛 spawn 제거

- 작성일: 2026-12-04
- 선행 branch/commit: `dev` / `8eca56b8b343c476b59a7d52a32c02c958d10322`
- 작업 브랜치: `fix/issue-104-child-exit-cause`
- 근거: GitHub 이슈 #104의 WK-1(높음), WK-10(낮음). WK-9(ffmpeg 실패 분류)는 별도 PR이다.
  설계 리뷰는 Codex로 받았고, 필수 지적 셋(원인 귀속, 회수 실패 경로, 테스트 범위)을 반영했다(§5).
- 대체 범위: 자식이 nonzero로 끝났을 때의 회수 경로와 supervisor의 peek 조건. API의 두 회수
  (`reclaimOrphaned`, `reapStale`)와 worker의 `reap_stale`·`reap_own_orphans`는 바꾸지 않는다.

## 1. 문제

- 자식이 OOM·SIGKILL 등으로 죽으면 `_reap_own_orphans`가 job을 `next_attempt_at=NULL`로 되돌린다. supervisor의
  짧은 백오프(poll·2ⁿ, 최대 60초)만 지나면 같은 job이 처음부터 다시 돌고, `max_interruptions`(3)회 뒤
  `stale_worker`/"processing worker lost"로 닫힌다. 종료 코드·시그널은 로그에만 남는다.
- 화면은 이 실패를 일반 문구("다시 업로드하거나 잠시 후 시도해 주세요")로 보여 준다.
- supervisor의 `peek_queued`가 `next_attempt_at`을 보지 않아, 백오프 중인 job만 있어도 poll마다 `--once`
  자식이 통째로 떴다가 exit 3으로 끝난다(WK-10).

## 2. 목표

1. 크래시한 자식이 claim한 job에 원인(`worker_crashed`, 종료 코드, 시그널, stage)을 남긴다.
2. 그 job의 재queue를 미룬다: `least(30·2^interruptions, 900)`초(증가 전 중단 횟수, 지수는 10으로 묶음).
3. 소진돼 실패하면 같은 원인이 meeting·speaker·요약·렌즈 행에 간다(기존 current_job_id 가드, live_session 예외 유지).
4. 화면은 `worker_crashed` 실패에 "처리 중 작업이 중단됐어요 / 메모리가 부족했을 수 있어요. 더 가벼운 프리셋으로
   재처리해 보세요."를 보인다. SIGKILL만으로 OOM을 단정하지 않으므로 가능성으로만 말한다.
5. peek가 claim과 같은 `next_attempt_at` 조건을 건다.

## 3. 설계

- `db.reap_crashed_child(conn, worker_id, since, crash)` — 기존 `_REAP_SQL`에 조각을 끼워 쓴다. 기본 조각은
  예전 SQL과 같은 결과를 내고(격자 그대로 통과), 크래시 조각만 원인·백오프를 더한다. 선택자는
  `status='running' AND locked_by=worker AND locked_at >= since`.
- `since`는 supervisor가 peek 직후·spawn 직전에 읽은 DB `now()`(`db.db_now`). claim이 `locked_at=now()`를 찍고
  heartbeat는 뒤로만 밀므로, 그 뒤에 잠긴 행이 이번 자식의 job이다. 그 전부터 있던 고아(앞선 회수 실패)나
  claim 전 크래시에는 원인을 붙이지 않고, 이어서 `reap_own_orphans`로 기본 회수한다.
- `describe_exit(code)` — 음수 returncode는 시그널 이름(모르는 번호는 `signal N`, `signal: null`), 양수는 종료 코드.
- 부팅·재접속 회수는 원인을 모르므로 기본 회수 그대로다.

## 4. 범위 밖

- 크래시 회수가 DB 오류로 실패하면 재접속 뒤 기본 회수가 원인 없이 되돌린다(로그에만 남음). DB가 죽어 자식이
  함께 죽은 경우가 대부분이라 이번에는 다루지 않는다.
- WK-9(ffmpeg 실패 분류·타임아웃·stderr 정리)는 다음 PR.
- 실제 메모리 압박으로 자식이 SIGKILL되는지의 재현·측정.

## 5. 설계 리뷰 대응 (Codex)

1. 원인 귀속 — 같은 worker id의 모든 고아에 붙이지 말 것 → `since` 선택자로 그 자식이 claim한 행에만.
2. 회수 실패·재접속 경로 → 범위 밖으로 명시(§4).
3. 테스트 확대 → 격자 전체 재생, live_session, current_job_id 가드, 딸린 행, 남의 worker 행, 백오프 상한,
   supervisor 경로(claim 뒤 크래시, claim 전 크래시 + 기존 고아).
4. WK-10을 이 PR에 포함(권고) — 크래시 백오프가 헛 spawn을 늘리지 않게.

## 6. 완료 기준

- C1. claim 뒤 SIGKILL로 죽은 자식의 job이 `worker_crashed`(exit_code -9, signal SIGKILL, stage)와 30초 백오프로 재queue된다.
- C2. 크래시 회수가 기본 회수 격자의 모든 상태 전이를 그대로 지키고, 실패 시 딸린 행에 원인을 남긴다.
- C3. spawn 전부터 있던 고아와 남의 worker 행에는 원인이 붙지 않는다.
- C4. 백오프 중인 job만 있으면 peek가 false다.
- C5. fe가 `worker_crashed` 실패에 전용 문구를 보인다.
- C6. 기존 worker·fe 테스트가 모두 통과한다.
