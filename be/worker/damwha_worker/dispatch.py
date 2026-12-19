import logging
import threading

from . import db
from .contracts import UnsupportedPayloadVersion, parse_payload
from .errors import INVALID_PAYLOAD, ErrorKind, ShutdownRequested, WorkerError, classify
from .jobs import JobContext, handler_for, no_llm_server
from .storage import Storage

log = logging.getLogger("damwha_worker")


def failures(job: dict) -> int:
    """재시도 예산 소비량 = attempts − interruptions (Phase 6b-3 스펙 §4.1).

    "스스로 낸 실패 수"가 아니다 — 실행 중이면 지금 실행을, 성공했으면 그 실행을 포함한다.
    회수(크래시·heartbeat 부재)로 끝난 실행만 빠진다.
    """
    return job["attempts"] - job["interruptions"]


def _parse(job: dict):
    """같은 payload는 다시 해석해도 같은 이유로 실패하므로 PERMANENT다. `classify`가 아니라
    여기서 가르는 이유: handler 실행 중의 ValueError까지 재시도를 잃으면 안 된다."""
    try:
        return parse_payload(job["type"], job["payload"])
    except UnsupportedPayloadVersion:
        raise
    except ValueError as exc:  # pydantic.ValidationError 포함
        raise WorkerError(INVALID_PAYLOAD, str(exc), ErrorKind.PERMANENT) from exc


def run_job(conn, job: dict, ctx: JobContext) -> str:
    """job 1건 처리. 성공/실패/반납 어느 쪽이든 outcome 문자열로 끝난다 — handler 실행 중의
    예외는 밖으로 나가지 않는다. `on_failure`·`on_shutdown`이 던지는 예외(그 순간의 DB 오류 등)는
    그대로 올라가 자식이 nonzero로 끝나고, 부모의 크래시 회수가 그 행을 거둔다. 부모가 종료
    중이면 크래시 회수 없이 끝나고, 행은 다음 기동의 고아 회수나 stale reaper가 거둔다.
    호출자(run_single_job)는 반환값을 로그로만 쓴다."""
    handler = handler_for(job["type"])
    try:
        if ctx.shutdown_event is not None and ctx.shutdown_event.is_set():
            raise ShutdownRequested("shutdown requested before dispatch")
        payload = _parse(job)
        return handler.run(conn, job, payload, ctx)
    except ShutdownRequested:
        return handler.on_shutdown(conn, job, ctx)
    except Exception as exc:  # noqa: BLE001 — 분류해서 requeue/fail
        werr = classify(exc)
        error_json = werr.to_json(stage=job.get("stage"))
        spent = failures(job)
        log.warning(
            "job %s type=%s failed: code=%s kind=%s attempt=%s/%s interruptions=%s",
            job["id"],
            job["type"],
            werr.code,
            werr.kind.value,
            spent,
            job["max_attempts"],
            job["interruptions"],
        )
        retry = werr.kind is ErrorKind.TRANSIENT and spent < job["max_attempts"]
        return handler.on_failure(conn, job, ctx, error_json, retry=retry)


def handle_job(
    conn,
    job: dict,
    storage: Storage,
    worker_id: str,
    *,
    build_models=None,
    build_embedder=None,
    build_text_embedder=None,
    build_lens_client=None,
    build_summary_client=None,
    search_embedding=None,
    default_speaker_prefix="Speaker",
    lens_llm_model=None,
    summary_llm_model=None,
    meeting_timezone="Asia/Seoul",
    llm_server=None,
    shutdown_event=None,
    register_abort=None,
    build_live_models=None,
    build_live_source=None,
    live_max_minutes=240.0,
) -> str:
    ctx = JobContext(
        storage=storage,
        worker_id=worker_id,
        build_models=build_models,
        build_embedder=build_embedder,
        build_text_embedder=build_text_embedder,
        build_lens_client=build_lens_client,
        build_summary_client=build_summary_client,
        build_live_models=build_live_models,
        build_live_source=build_live_source,
        llm_server=llm_server or no_llm_server,
        search_embedding=search_embedding or (None, None),
        default_speaker_prefix=default_speaker_prefix,
        lens_llm_model=lens_llm_model,
        summary_llm_model=summary_llm_model,
        meeting_timezone=meeting_timezone,
        live_max_minutes=live_max_minutes,
        shutdown_event=shutdown_event,
        register_abort=register_abort,
    )
    return run_job(conn, job, ctx)


def run_once(
    conn,
    worker_id: str,
    storage: Storage,
    *,
    build_models=None,
    build_embedder=None,
    build_text_embedder=None,
    build_lens_client=None,
    build_summary_client=None,
    search_embedding=None,
    default_speaker_prefix="Speaker",
    lens_llm_model=None,
    summary_llm_model=None,
    meeting_timezone="Asia/Seoul",
    llm_server=None,
    shutdown_event=None,
) -> str | None:
    """큐가 비어 있으면 None."""
    job = db.claim(conn, worker_id)
    if job is None:
        return None
    return handle_job(
        conn,
        job,
        storage,
        worker_id,
        build_models=build_models,
        build_embedder=build_embedder,
        build_text_embedder=build_text_embedder,
        build_lens_client=build_lens_client,
        build_summary_client=build_summary_client,
        search_embedding=search_embedding,
        default_speaker_prefix=default_speaker_prefix,
        lens_llm_model=lens_llm_model,
        summary_llm_model=summary_llm_model,
        meeting_timezone=meeting_timezone,
        llm_server=llm_server,
        shutdown_event=shutdown_event,
    )


def context_from_settings(
    job: dict,
    storage: Storage,
    settings,
    *,
    build_models_fn,
    build_embedder_fn,
    build_text_embedder_fn,
    build_lens_client_fn=None,
    build_summary_client_fn=None,
    llm_server_fn=None,
    build_live_models_fn=None,
    build_live_source_fn=None,
    shutdown_event: threading.Event | None = None,
    register_abort=None,
) -> JobContext:
    payload = job["payload"]
    return JobContext(
        storage=storage,
        worker_id=settings.worker_id,
        build_models=lambda: build_models_fn(payload, settings),
        build_embedder=lambda: build_embedder_fn(payload, settings),
        build_text_embedder=lambda: build_text_embedder_fn(settings),
        build_lens_client=(
            (lambda: build_lens_client_fn(settings)) if build_lens_client_fn else None
        ),
        build_summary_client=(
            (lambda: build_summary_client_fn(settings)) if build_summary_client_fn else None
        ),
        build_live_models=(
            (lambda: build_live_models_fn(payload, settings)) if build_live_models_fn else None
        ),
        build_live_source=build_live_source_fn,
        llm_server=llm_server_fn or no_llm_server,
        search_embedding=(settings.search_embedding_model, settings.search_embedding_dim),
        default_speaker_prefix=settings.default_speaker_prefix,
        lens_llm_model=settings.lens_llm_model,
        summary_llm_model=settings.summary_llm_model,
        hf_token=settings.hf_token,
        diarization_model_dir=settings.diarization_model_dir,
        meeting_timezone=settings.meeting_timezone,
        live_max_minutes=settings.live_max_minutes,
        shutdown_event=shutdown_event,
        register_abort=register_abort,
    )


def dispatch_claimed_job(
    conn,
    job: dict,
    storage: Storage,
    settings,
    *,
    build_models_fn,
    build_embedder_fn,
    build_text_embedder_fn,
    heartbeat_cm,
    build_lens_client_fn=None,
    build_summary_client_fn=None,
    llm_server_fn=None,
    shutdown_event=None,
    build_live_models_fn=None,
    build_live_source_fn=None,
) -> str:
    ctx = context_from_settings(
        job,
        storage,
        settings,
        build_models_fn=build_models_fn,
        build_embedder_fn=build_embedder_fn,
        build_text_embedder_fn=build_text_embedder_fn,
        build_lens_client_fn=build_lens_client_fn,
        build_summary_client_fn=build_summary_client_fn,
        llm_server_fn=llm_server_fn,
        build_live_models_fn=build_live_models_fn,
        build_live_source_fn=build_live_source_fn,
        shutdown_event=shutdown_event,
        register_abort=getattr(heartbeat_cm, "set_on_lost", None),
    )
    with heartbeat_cm:
        return run_job(conn, job, ctx)
