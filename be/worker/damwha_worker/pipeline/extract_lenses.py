import threading
from collections.abc import Callable
from zoneinfo import ZoneInfo

from .. import db
from ..contracts import ExtractLensesPayload, LensCandidate
from .stage import enter_stage
from .timing import timed_stage


def run_extract_lenses(
    conn,
    job: dict,
    payload: ExtractLensesPayload,
    extract: Callable[..., list[LensCandidate]],
    *,
    worker_id: str,
    shutdown_event: threading.Event | None = None,
    meeting_timezone: str = "Asia/Seoul",
) -> str:
    outcome = db.mark_lens_run_running(
        conn,
        job_id=job["id"],
        worker_id=worker_id,
        meeting_id=payload.meeting_id,
        processing_version=payload.processing_version,
        run_id=payload.extraction_run_id,
    )
    if outcome != "running":
        return outcome
    enter_stage(conn, job["id"], worker_id, "extract_lenses", 30, shutdown_event)
    rows = conn.execute(
        """SELECT u.id, u.speaker_id, s.name AS speaker_name, u.text, u.start_ms, u.end_ms
           FROM utterance u
           LEFT JOIN speaker s ON s.id = u.speaker_id
           WHERE u.meeting_id=%s AND u.processing_version=%s
             AND u.status='ok' AND u.text IS NOT NULL
           ORDER BY u.order_index, u.id""",
        (payload.meeting_id, payload.processing_version),
    ).fetchall()
    candidates = []
    if rows:
        # payload가 아니라 DB에서 읽는다 — recorded_at은 enqueue 시점의 결정이 아니라
        # 사실이고, 사용자가 PATCH로 고친 뒤 재추출하면 고친 값이 반영돼야 한다.
        row = conn.execute(
            "SELECT recorded_at FROM meeting WHERE id=%s", (payload.meeting_id,)
        ).fetchone()
        if row is None:
            # 가드와 이 읽기 사이에 회의가 삭제됐다 (job.meeting_id는 ON DELETE CASCADE).
            # 결과를 쓸 곳이 사라졌으니 조용히 반납한다 — TypeError로 터지면 설정 오류처럼
            # 보이는 uncategorized TRANSIENT 경고가 로그에 남는다.
            return "lost"
        meeting_date = row["recorded_at"].astimezone(ZoneInfo(meeting_timezone)).date()
        # 서버 시작도 이 콜백 안에서 한다. 빈 전사에는 모델을 준비할 필요가 없다.
        with timed_stage("extract_lenses", f"job={job['id']} meeting={payload.meeting_id}") as t:
            candidates = extract(
                model=payload.model,
                utterances=[dict(row) for row in rows],
                meeting_date=meeting_date,
                output_language=payload.output_language,
            )
            t["detail"] = f"utterances={len(rows)} candidates={len(candidates)}"
    enter_stage(conn, job["id"], worker_id, "persist_lenses", 80, shutdown_event)
    return db.persist_lens_extraction(
        conn,
        job_id=job["id"],
        worker_id=worker_id,
        meeting_id=payload.meeting_id,
        processing_version=payload.processing_version,
        run_id=payload.extraction_run_id,
        candidates=candidates,
    )
