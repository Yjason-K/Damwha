import threading
from types import SimpleNamespace

from damwha_worker import db, llm_server
from damwha_worker.__main__ import _reconnect, dispatch_claimed_job, handle_job, run_once
from damwha_worker.contracts import LensCandidate
from damwha_worker.errors import ErrorKind, WorkerError
from damwha_worker.models.base import DiarSegment, SpeechSpan, Word
from damwha_worker.pipeline.ffmpeg import ProbeResult
from damwha_worker.pipeline.process_meeting import Models
from damwha_worker.storage import Storage
from tests.conftest import seed_job, seed_meeting, seed_speaker
from tests.fakes import FakeDiarizer, FakeEmbedder, FakeTranscriber, FakeVAD


def _models():
    return Models(
        FakeVAD([]),
        FakeDiarizer([DiarSegment("S0", 0, 1000)]),
        FakeEmbedder([[0.1] * 192]),
        FakeTranscriber([Word("hi", 0, 500, 0.9)]),
    )


def _enqueue_pm(conn, pv=0):
    mid = seed_meeting(
        conn, status="uploaded", processing_version=pv, audio_key="meetings/m/original.m4a"
    )
    payload = {
        "schema_version": 1,
        "meeting_id": str(mid),
        "audio_key": "meetings/m/original.m4a",
        "processing_version": pv,
        "reprocess": False,
        "models": {
            "whisper_model": "large-v3-turbo",
            "device": "cpu",
            "language": "ko",
            "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
            "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
        },
        "identify": {"threshold": 0.7},
    }
    jid = seed_job(conn, meeting_id=mid, payload=payload)
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    return mid, jid


def test_run_once_processes_to_done(conn, tmp_path, monkeypatch):
    import damwha_worker.pipeline.process_meeting as pm

    monkeypatch.setattr(pm.ffmpeg, "normalize", lambda s, d: None)
    monkeypatch.setattr(pm.ffmpeg, "probe", lambda p: ProbeResult(1000))
    mid, jid = _enqueue_pm(conn)
    out = run_once(conn, "w1", Storage(str(tmp_path)), build_models=_models)
    assert out == "committed"
    assert conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "done"


def test_run_once_empty_returns_none(conn, tmp_path):
    assert run_once(conn, "w1", Storage(str(tmp_path)), build_models=_models) is None


def _stub_ffmpeg(monkeypatch):
    import damwha_worker.pipeline.process_meeting as pm

    monkeypatch.setattr(pm.ffmpeg, "normalize", lambda s, d: None)
    monkeypatch.setattr(pm.ffmpeg, "probe", lambda p: ProbeResult(1000))


def test_transient_error_requeues_when_attempts_left(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)  # 진짜 ffmpeg가 diarizer 전에 실패하지 않도록
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")  # attempts=1, max=3
    boom = _models()
    boom.diarizer = _RaisingDiarizer(WorkerError("io_error", "x", ErrorKind.TRANSIENT))
    out = handle_job(conn, job, Storage(str(tmp_path)), "w1", build_models=lambda: boom)
    assert out == "requeued"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "queued"
    )
    err = conn.execute("SELECT error FROM job WHERE id=%s", (jid,)).fetchone()["error"]
    assert err["code"] == "io_error" and err["kind"] == "TRANSIENT"


def test_transient_error_requeues_when_only_interruptions_used_the_budget(
    conn, tmp_path, monkeypatch
):
    """attempts=max여도 그중 중단이 있으면 재시도 예산이 남는다 (스펙 §4.3, 변이 M7)."""
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)
    conn.execute("UPDATE job SET attempts=2, max_attempts=3, interruptions=1 WHERE id=%s", (jid,))
    job = db.claim(conn, "w1")  # attempts 3, interruptions 1 → failures 2 < 3
    boom = _models()
    boom.diarizer = _RaisingDiarizer(WorkerError("io_error", "x", ErrorKind.TRANSIENT))
    out = handle_job(conn, job, Storage(str(tmp_path)), "w1", build_models=lambda: boom)
    assert out == "requeued"
    row = conn.execute(
        "SELECT attempts - interruptions AS failures, interruptions, error FROM job WHERE id=%s",
        (jid,),
    ).fetchone()
    assert row["failures"] == 2 and row["interruptions"] == 1 and row["error"]["code"] == "io_error"


def test_permanent_error_fails(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    boom = _models()
    boom.diarizer = _RaisingDiarizer(WorkerError("corrupt_audio", "x", ErrorKind.PERMANENT))
    out = handle_job(conn, job, Storage(str(tmp_path)), "w1", build_models=lambda: boom)
    assert out == "failed"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "failed"
    )
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "failed"
    )


class _RaisingDiarizer:
    def __init__(self, exc):
        self._exc = exc

    def diarize(self, wav_path, min_speakers=None, max_speakers=None):
        raise self._exc


# --- NEW: build-failure tests ---


def _enqueue_index(conn, pv=0):
    mid = seed_meeting(conn, status="done", processing_version=pv)
    payload = {
        "schema_version": 1,
        "meeting_id": str(mid),
        "processing_version": pv,
        "search_embedding": {"model": "BAAI/bge-m3", "dimension": 1024},
    }
    jid = seed_job(conn, type="index_meeting", meeting_id=mid, payload=payload)
    return mid, jid


def _boom(exc):
    def _raise():
        raise exc

    return _raise


def test_index_build_failure_marks_job_only(conn, tmp_path):
    mid, jid = _enqueue_index(conn)
    job = db.claim(conn, "w1")
    out = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_text_embedder=_boom(ModuleNotFoundError("no sentence_transformers")),
    )
    assert out == "failed"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "failed"
    )
    # 핵심: 색인 실패는 meeting을 건드리지 않는다
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "done"
    )


def test_process_build_failure_fails_meeting(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    out = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_models=_boom(ImportError("torch missing")),
    )
    assert out == "failed"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "failed"
    )
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "failed"
    )


def test_process_build_transient_requeues_when_attempts_left(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")  # attempts=1, max=3
    out = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_models=_boom(WorkerError("io_error", "x", ErrorKind.TRANSIENT)),
    )
    assert out == "requeued"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "queued"
    )


def test_enroll_build_failure_fails_speaker(conn, tmp_path):
    # 라우팅 목적지(enroll 빌드 실패 → speaker failed)를 고정한다. enroll은 전용
    # 빌더(build_embedder)로 라우팅되며, 그 빌드가 PERMANENT 예외면 즉시-fail 한다.
    sid = seed_speaker(conn, enrollment_status="pending")
    payload = {
        "schema_version": 1,
        "speaker_id": str(sid),
        "audio_key": "speakers/s/original.m4a",
        "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
    }
    jid = seed_job(conn, type="enroll_speaker", meeting_id=None, payload=payload)
    conn.execute("UPDATE speaker SET current_job_id=%s WHERE id=%s", (jid, sid))
    job = db.claim(conn, "w1")
    out = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_embedder=_boom(ModuleNotFoundError("speechbrain missing")),
    )
    assert out == "failed"
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "failed"
    )
    assert (
        conn.execute("SELECT enrollment_status FROM speaker WHERE id=%s", (sid,)).fetchone()[
            "enrollment_status"
        ]
        == "failed"
    )


# --- NEW: enroll routing tests (enroll 전용 빌더) ---


def _stub_enroll_ffmpeg(monkeypatch):
    import damwha_worker.pipeline.enroll_speaker as es

    monkeypatch.setattr(es.ffmpeg, "normalize", lambda s, d: None)
    monkeypatch.setattr(es.ffmpeg, "probe", lambda p: ProbeResult(3000))


def _enqueue_enroll(conn):
    sid = seed_speaker(conn, enrollment_status="pending")
    payload = {
        "schema_version": 1,
        "speaker_id": str(sid),
        "audio_key": "speakers/s/original.m4a",
        "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
    }
    jid = seed_job(conn, type="enroll_speaker", meeting_id=None, payload=payload)
    conn.execute("UPDATE speaker SET current_job_id=%s WHERE id=%s", (jid, sid))
    return sid, jid


def test_enroll_routes_to_build_embedder(conn, tmp_path, monkeypatch):
    # enroll은 build_models가 아닌 enroll 전용 빌더(build_embedder)로 라우팅된다.
    _stub_enroll_ffmpeg(monkeypatch)
    sid, jid = _enqueue_enroll(conn)
    job = db.claim(conn, "w1")
    emb_calls = []

    def _build_embedder():
        emb_calls.append("emb")
        return FakeEmbedder([[0.3] * 192])

    out = handle_job(conn, job, Storage(str(tmp_path)), "w1", build_embedder=_build_embedder)
    assert out == "committed"
    assert emb_calls == ["emb"]  # enroll 빌더가 콜백 경유로 정확히 1회
    assert (
        conn.execute("SELECT enrollment_status FROM speaker WHERE id=%s", (sid,)).fetchone()[
            "enrollment_status"
        ]
        == "ready"
    )


def test_extract_routes_to_lens_client_only(conn, tmp_path):
    mid = seed_meeting(conn, status="done", processing_version=0)
    utt = conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'extract this','ok',0,0) RETURNING id""",
        (mid,),
    ).fetchone()["id"]
    run_id = conn.execute(
        """INSERT INTO lens_extraction_run(meeting_id,processing_version,status,model)
           VALUES (%s,0,'queued','model') RETURNING id""",
        (mid,),
    ).fetchone()["id"]
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "extraction_run_id": run_id,
        "model": "model",
    }
    jid = seed_job(conn, type="extract_lenses", meeting_id=mid, payload=payload)
    conn.execute("UPDATE lens_extraction_run SET job_id=%s WHERE id=%s", (jid, run_id))
    job = db.claim(conn, "w1")
    calls = []

    class Client:
        def extract(self, *, model, utterances, meeting_date=None, output_language="transcript"):
            calls.append(utterances)
            return [
                LensCandidate(
                    kind="action",
                    text="do it",
                    assignee_speaker_id=None,
                    due_at=None,
                    primary_utterance_id=utt,
                    supporting_utterance_ids=[],
                )
            ]

    assert (
        handle_job(
            conn,
            job,
            Storage(str(tmp_path)),
            "w1",
            build_lens_client=lambda: Client(),
            build_models=lambda: (_ for _ in ()).throw(AssertionError("must not build models")),
        )
        == "committed"
    )
    assert [row["id"] for row in calls[0]] == [utt]


def test_extract_terminal_llm_failure_after_version_advance_is_discarded(conn, tmp_path):
    mid = seed_meeting(conn, status="done", processing_version=0)
    conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'extract this','ok',0,0)""",
        (mid,),
    )
    run_id = conn.execute(
        """INSERT INTO lens_extraction_run(meeting_id,processing_version,status,model)
           VALUES (%s,0,'queued','model') RETURNING id""",
        (mid,),
    ).fetchone()["id"]
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "extraction_run_id": run_id,
        "model": "model",
    }
    jid = seed_job(conn, type="extract_lenses", meeting_id=mid, payload=payload, max_attempts=1)
    conn.execute("UPDATE lens_extraction_run SET job_id=%s WHERE id=%s", (jid, run_id))
    job = db.claim(conn, "w1")

    class Client:
        def extract(self, *, model, utterances, meeting_date=None, output_language="transcript"):
            conn.execute("UPDATE meeting SET processing_version=1 WHERE id=%s", (mid,))
            raise WorkerError("llm_invalid_response", "invalid", ErrorKind.PERMANENT)

    assert (
        handle_job(conn, job, Storage(str(tmp_path)), "w1", build_lens_client=lambda: Client())
        == "discarded"
    )
    job_row = conn.execute("SELECT status, error FROM job WHERE id=%s", (jid,)).fetchone()
    run_row = conn.execute(
        "SELECT status, error FROM lens_extraction_run WHERE id=%s", (run_id,)
    ).fetchone()
    assert job_row["status"] == run_row["status"] == "done"
    assert job_row["error"]["code"] == run_row["error"]["code"] == "discarded_by_stale_guard"


# --- NEW: dispatch_claimed_job wiring tests ---


class _SpyCM:
    def __init__(self):
        self.entered = False
        self.exited = False

    def __enter__(self):
        self.entered = True
        return self

    def __exit__(self, *exc):
        self.exited = True
        return False


def _settings_stub():
    return SimpleNamespace(
        worker_id="w1",
        search_embedding_model="BAAI/bge-m3",
        search_embedding_dim=1024,
        default_speaker_prefix="Speaker",
        lens_llm_model="qwen2.5:14b-instruct",
        summary_llm_model="qwen2.5:14b-instruct",
        hf_token=None,
        diarization_model_dir=None,
        meeting_timezone="Asia/Seoul",
        live_max_minutes=240.0,
    )


def test_dispatch_process_builds_models_only_within_heartbeat(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    cm = _SpyCM()
    pm_calls, te_calls = [], []

    def fake_build_models_fn(payload, settings):
        assert cm.entered and not cm.exited  # heartbeat 진입 후, 종료 전
        pm_calls.append(payload["meeting_id"])
        return _models()

    def fake_build_text_embedder_fn(settings):
        te_calls.append("te")
        return None

    out = dispatch_claimed_job(
        conn,
        job,
        Storage(str(tmp_path)),
        _settings_stub(),
        build_models_fn=fake_build_models_fn,
        build_embedder_fn=lambda payload, s: None,
        build_text_embedder_fn=fake_build_text_embedder_fn,
        heartbeat_cm=cm,
    )
    assert out == "committed"
    assert pm_calls == [str(mid)]  # 모델 빌더가 콜백 경유로 정확히 1회
    assert te_calls == []  # process 경로에선 text embedder 빌드 안 함
    assert cm.entered and cm.exited


def test_dispatch_index_builds_text_embedder_only_within_heartbeat(conn, tmp_path):
    mid, jid = _enqueue_index(conn)
    job = db.claim(conn, "w1")
    cm = _SpyCM()
    pm_calls, te_calls = [], []

    def fake_build_models_fn(payload, settings):
        pm_calls.append("pm")
        return _models()

    def fake_build_text_embedder_fn(settings):
        assert cm.entered and not cm.exited
        te_calls.append("te")
        raise ModuleNotFoundError("no sentence_transformers")

    out = dispatch_claimed_job(
        conn,
        job,
        Storage(str(tmp_path)),
        _settings_stub(),
        build_models_fn=fake_build_models_fn,
        build_embedder_fn=lambda payload, s: None,
        build_text_embedder_fn=fake_build_text_embedder_fn,
        heartbeat_cm=cm,
    )
    assert out == "failed"
    assert te_calls == ["te"]  # 실패 경로의 text embedder 빌더 1회
    assert pm_calls == []  # index 경로에선 모델 빌드 안 함
    assert cm.entered and cm.exited
    assert (
        conn.execute("SELECT status FROM job WHERE id=%s", (jid,)).fetchone()["status"] == "failed"
    )
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "done"
    )


def test_dispatch_passes_prefix_through_to_persist(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    mid, jid = _enqueue_pm(conn)  # no seeded voiceprint → S0 unidentified → provisional
    job = db.claim(conn, "w1")
    settings = SimpleNamespace(
        worker_id="w1",
        search_embedding_model="BAAI/bge-m3",
        search_embedding_dim=1024,
        default_speaker_prefix="Zz",
        lens_llm_model="qwen-dispatch",
        summary_llm_model="qwen-dispatch",
        hf_token=None,
        diarization_model_dir=None,
        meeting_timezone="Asia/Seoul",
        live_max_minutes=240.0,
    )
    out = dispatch_claimed_job(
        conn,
        job,
        Storage(str(tmp_path)),
        settings,
        # 화자는 'ok' 발화가 있는 라벨에만 생긴다(#175 RC4) — 발화가 전사되도록 speech 구간을 준다.
        build_models_fn=lambda payload, s: Models(
            FakeVAD([SpeechSpan(0, 1000)]),
            FakeDiarizer([DiarSegment("S0", 0, 1000)]),
            FakeEmbedder([[0.1] * 192]),
            FakeTranscriber([Word("hi", 0, 500, 0.9)]),
        ),
        build_embedder_fn=lambda payload, s: None,
        build_text_embedder_fn=lambda s: None,
        heartbeat_cm=_SpyCM(),
    )
    assert out == "committed"
    names = [r["name"] for r in conn.execute("SELECT name FROM speaker", ()).fetchall()]
    assert names and all(n.startswith("Zz_") for n in names)
    run = conn.execute(
        "SELECT model, job_id FROM lens_extraction_run WHERE meeting_id=%s", (mid,)
    ).fetchone()
    assert run["model"] == "qwen-dispatch"
    assert run["job_id"] is not None


def test_dispatch_enroll_builds_embedder_not_models(conn, tmp_path, monkeypatch):
    # 회귀 방지: enroll은 build_models(payload["models"]) 경로를 절대 타지 않는다.
    # 과거엔 enroll이 build_models로 라우팅돼 payload에 없는 'models' 키를 읽어
    # KeyError → uncategorized → TRANSIENT → 재큐가 반복됐다(worker-bug.md 참조).
    _stub_enroll_ffmpeg(monkeypatch)
    sid, jid = _enqueue_enroll(conn)
    job = db.claim(conn, "w1")
    pm_calls, emb_calls = [], []

    def real_like_build_models_fn(payload, settings):
        pm_calls.append("pm")
        payload["models"]  # 실제 registry.build_models와 동일 — enroll payload엔 없음
        return _models()

    def build_embedder_fn(payload, settings):
        emb_calls.append(payload["embedding"]["model"])
        return FakeEmbedder([[0.3] * 192])

    out = dispatch_claimed_job(
        conn,
        job,
        Storage(str(tmp_path)),
        _settings_stub(),
        build_models_fn=real_like_build_models_fn,
        build_text_embedder_fn=lambda s: None,
        build_embedder_fn=build_embedder_fn,
        heartbeat_cm=_SpyCM(),
    )
    assert out == "committed"
    assert pm_calls == []  # KeyError를 유발하던 모델 빌더는 호출되지 않는다
    assert emb_calls == ["speechbrain/spkrec-ecapa-voxceleb"]  # enroll 빌더가 1회
    assert (
        conn.execute("SELECT enrollment_status FROM speaker WHERE id=%s", (sid,)).fetchone()[
            "enrollment_status"
        ]
        == "ready"
    )


def test_shutdown_requeues_without_consuming_attempts(conn, tmp_path):
    # dispatch 직전 시그널: 모델 빌드조차 하지 않고 attempts 소모 없이 반납
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")  # attempts 0→1
    ev = threading.Event()
    ev.set()

    def _boom_models():
        raise AssertionError("must not build models during shutdown")

    out = handle_job(
        conn, job, Storage(str(tmp_path)), "w1", build_models=_boom_models, shutdown_event=ev
    )
    assert out == "requeued_shutdown"
    row = conn.execute("SELECT status, attempts, locked_by FROM job WHERE id=%s", (jid,)).fetchone()
    assert row["status"] == "queued"
    assert row["attempts"] == 0  # 미소모
    assert row["locked_by"] is None
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "uploaded"  # 아무 것도 건드리지 않음
    )


def test_shutdown_with_lost_ownership_returns_lost(conn, tmp_path):
    # shutdown 반납 시점에 이미 소유권을 잃었으면(reaper 회수 등) "lost"
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    conn.execute("UPDATE job SET locked_by='other' WHERE id=%s", (jid,))  # 소유권 상실 시뮬레이션
    ev = threading.Event()
    ev.set()
    out = handle_job(
        conn, job, Storage(str(tmp_path)), "w1", build_models=_models, shutdown_event=ev
    )
    assert out == "lost"


def test_reconnect_returns_connection_on_success():
    shutdown = threading.Event()
    sentinel = object()
    assert _reconnect(lambda: sentinel, shutdown) is sentinel


def test_reconnect_backoff_doubles_and_stops_on_shutdown(monkeypatch):
    shutdown = threading.Event()
    waits = []

    def rec_wait(t):
        waits.append(t)
        if len(waits) == 4:
            shutdown.set()
            return True
        return False

    monkeypatch.setattr(shutdown, "wait", rec_wait)

    def failing():
        raise OSError("down")

    assert _reconnect(failing, shutdown, initial_delay=1.0, max_delay=30.0) is None
    assert waits == [1.0, 2.0, 4.0, 8.0]


def test_supervisor_connects_through_reconnect():
    import inspect

    from damwha_worker import __main__ as m

    src = inspect.getsource(m.run_supervisor)
    assert "_reconnect(connect_fn" in src
    src2 = inspect.getsource(m.run_supervisor_main)
    assert "connect_fn=lambda: db.connect" in src2


# --- LLM 서버 수명 배선 테스트 ---


class _SpyLlmServer:
    """llm_server(model) 팩토리 대역 — 어떤 모델로 몇 번 진입했는지 기록."""

    def __init__(self):
        self.models = []
        self.entered = 0
        self.exited = 0

    def __call__(self, model):
        self.models.append(model)
        return self

    def __enter__(self):
        self.entered += 1
        return None

    def __exit__(self, *exc):
        self.exited += 1
        return False


def test_extract_lenses_runs_inside_llm_server_for_the_payload_model(conn, tmp_path):
    mid = seed_meeting(conn, status="done", processing_version=0)
    conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'extract this','ok',0,0)""",
        (mid,),
    )
    run_id = conn.execute(
        """INSERT INTO lens_extraction_run(meeting_id,processing_version,status,model)
           VALUES (%s,0,'queued','repo/lens-a') RETURNING id""",
        (mid,),
    ).fetchone()["id"]
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "extraction_run_id": run_id,
        "model": "repo/lens-a",
    }
    jid = seed_job(conn, type="extract_lenses", meeting_id=mid, payload=payload)
    conn.execute("UPDATE lens_extraction_run SET job_id=%s WHERE id=%s", (jid, run_id))
    job = db.claim(conn, "w1")
    spy = _SpyLlmServer()

    class Client:
        def extract(self, *, model, utterances, meeting_date=None, output_language="transcript"):
            assert spy.entered == 1 and spy.exited == 0  # LLM 호출 시점엔 서버가 살아 있다
            return []

    outcome = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_lens_client=lambda: Client(),
        llm_server=spy,
    )
    assert outcome == "committed"
    assert spy.models == ["repo/lens-a"]
    assert spy.entered == spy.exited == 1


def test_summarize_meeting_runs_inside_llm_server_for_the_payload_model(conn, tmp_path):
    from damwha_worker.contracts import SummaryResponse

    mid = seed_meeting(conn, status="done", processing_version=0)
    conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'summarize this','ok',0,0)""",
        (mid,),
    )
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "model": "repo/summary-b",
    }
    jid = seed_job(conn, type="summarize_meeting", meeting_id=mid, payload=payload)
    conn.execute(
        """INSERT INTO meeting_summary(meeting_id, processing_version, job_id, model, status)
           VALUES (%s, 0, %s, 'repo/summary-b', 'queued')""",
        (mid, jid),
    )
    job = db.claim(conn, "w1")
    spy = _SpyLlmServer()

    class Client:
        def summarize(
            self, *, model, utterances, output_language="transcript", tag_candidates=None
        ):
            assert spy.entered == 1 and spy.exited == 0
            return SummaryResponse()

    handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_summary_client=lambda: Client(),
        llm_server=spy,
    )
    assert spy.models == ["repo/summary-b"]
    assert spy.entered == spy.exited == 1


class _StderrProc:
    """워커가 띄운 LLM 서버 대역 — `terminate()`와 감시 대상 `.stderr`만 흉내 낸다.

    실제 `managed_llm_server`가 `popen()` 직후 하는 일(Ruling R18)을 그대로 재현한다 —
    생성 즉시 `_start_stderr_relay`를 붙여, `run_guarding_disk_full`이 감시할 래치가
    이미 서 있게 한다.
    """

    def __init__(self, lines):
        self.stderr = iter(lines)
        self.terminated = False
        llm_server._start_stderr_relay(self)

    def terminate(self):
        self.terminated = True


def test_summarize_meeting_fails_fast_on_disk_full_swallowed_in_the_request_thread(conn, tmp_path):
    """Ruling R16 회귀 (task-10 정정, 2026-09-21).

    `mlx_lm.server`가 요청 스레드 안에서 삼킨 DISK_FULL도 `lens_llm_timeout_seconds`(5분)를
    기다리지 않고 그 자리에서 DISK_FULL로 실패해야 한다 — 이 테스트가 고치기 전에는
    `Client.summarize`가 응답 없이 계속 기다리는 동안 `handle_job`도 똑같이 멈춰 있었다.
    """
    import time as _time

    from damwha_worker.contracts import SummaryResponse

    _seed_summary_job(conn)
    job = db.claim(conn, "w1")
    disk_full_line = (
        "damwha_worker.errors.WorkerError: DISK_FULL: "
        "디스크 공간이 부족해요 — 남은 용량 8.0 MB, 필요한 용량 6.2 GB.\n"
    )
    proc = _StderrProc([disk_full_line])
    spy = _SpyLlmServerWithProc(proc)
    never = threading.Event()

    class Client:
        def summarize(
            self, *, model, utterances, validate=None, output_language="transcript",
            tag_candidates=None,
        ):
            never.wait(20)  # 삼켜진 요청 스레드처럼 응답 없이 계속 기다린다
            return SummaryResponse()

    start = _time.monotonic()
    outcome = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_summary_client=lambda: Client(),
        llm_server=spy,
    )
    elapsed = _time.monotonic() - start

    assert outcome == "failed"
    assert elapsed < 5.0  # 20초 대기 중 즉시 — 5분 타임아웃을 기다리지 않는다
    row = conn.execute("SELECT error FROM job WHERE id=%s", (job["id"],)).fetchone()
    assert row["error"]["code"] == "DISK_FULL"
    assert "디스크 공간이 부족해요" in row["error"]["message"]


def test_extract_lenses_fails_fast_on_disk_full_swallowed_in_the_request_thread(conn, tmp_path):
    """Ruling R16 회귀, extract_lenses 쪽 (task-10 정정, 2026-09-21).

    extract_lenses도 summarize_meeting과 같은 `managed_llm_server`/`mlx_lm.server`를 거치고
    같은 요청 스레드 안 지연 로드를 겪는다 — 완전성 확인: `jobs.py`의 두 LLM 호출 지점
    (`ExtractLensesHandler`·`SummarizeMeetingHandler`) 중 하나만 고치면 이 job type은 여전히
    5분을 기다린다.
    """
    import time as _time

    mid = seed_meeting(conn, status="done", processing_version=0)
    conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'extract this','ok',0,0)""",
        (mid,),
    )
    run_id = conn.execute(
        """INSERT INTO lens_extraction_run(meeting_id,processing_version,status,model)
           VALUES (%s,0,'queued','repo/lens-a') RETURNING id""",
        (mid,),
    ).fetchone()["id"]
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "extraction_run_id": run_id,
        "model": "repo/lens-a",
    }
    jid = seed_job(conn, type="extract_lenses", meeting_id=mid, payload=payload)
    conn.execute("UPDATE lens_extraction_run SET job_id=%s WHERE id=%s", (jid, run_id))
    job = db.claim(conn, "w1")
    disk_full_line = (
        "damwha_worker.errors.WorkerError: DISK_FULL: "
        "디스크 공간이 부족해요 — 남은 용량 8.0 MB, 필요한 용량 40.4 MB.\n"
    )
    proc = _StderrProc([disk_full_line])
    spy = _SpyLlmServerWithProc(proc)
    never = threading.Event()

    class Client:
        def extract(self, *, model, utterances, meeting_date=None, output_language="transcript"):
            never.wait(20)  # 삼켜진 요청 스레드처럼 응답 없이 계속 기다린다
            return []

    start = _time.monotonic()
    outcome = handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_lens_client=lambda: Client(),
        llm_server=spy,
    )
    elapsed = _time.monotonic() - start

    assert outcome == "failed"
    assert elapsed < 5.0  # 20초 대기 중 즉시 — 5분 타임아웃을 기다리지 않는다
    row = conn.execute("SELECT error FROM job WHERE id=%s", (job["id"],)).fetchone()
    assert row["error"]["code"] == "DISK_FULL"
    assert "디스크 공간이 부족해요" in row["error"]["message"]


def test_process_meeting_never_starts_the_llm_server(conn, tmp_path, monkeypatch):
    _stub_ffmpeg(monkeypatch)
    _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    spy = _SpyLlmServer()

    handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_models=lambda: _models(),
        llm_server=spy,
    )
    assert spy.models == []


class _FakeProc:
    def __init__(self):
        self.terminated = False

    def terminate(self):
        self.terminated = True


class _SpyLlmServerWithProc(_SpyLlmServer):
    """워커가 직접 띄운 서버처럼 proc을 yield한다."""

    def __init__(self, proc):
        super().__init__()
        self.proc = proc

    def __enter__(self):
        super().__enter__()
        return self.proc


def _seed_summary_job(conn):
    mid = seed_meeting(conn, status="done", processing_version=0)
    conn.execute(
        """INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,
                                  order_index,processing_version)
           VALUES (%s,'S0',0,1000,'summarize this','ok',0,0)""",
        (mid,),
    )
    payload = {"schema_version": 1, "meeting_id": mid, "processing_version": 0, "model": "repo/s"}
    jid = seed_job(conn, type="summarize_meeting", meeting_id=mid, payload=payload)
    conn.execute(
        """INSERT INTO meeting_summary(meeting_id, processing_version, job_id, model, status)
           VALUES (%s, 0, %s, 'repo/s', 'queued')""",
        (mid, jid),
    )
    return mid, jid


def test_summarize_meeting_arms_llm_abort_hook_while_the_server_runs(conn, tmp_path):
    from damwha_worker.contracts import SummaryResponse

    _seed_summary_job(conn)
    job = db.claim(conn, "w1")
    proc = _FakeProc()
    spy = _SpyLlmServerWithProc(proc)
    hooks = []

    class Client:
        def summarize(
            self, *, model, utterances, validate=None, output_language="transcript",
            tag_candidates=None,
        ):
            # LLM 호출 중엔 abort 훅이 걸려 있고, 부르면 워커가 띄운 서버를 내린다
            assert hooks and hooks[-1] is not None
            hooks[-1]()
            assert proc.terminated
            return SummaryResponse()

    handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_summary_client=lambda: Client(),
        llm_server=spy,
        register_abort=hooks.append,
    )
    assert hooks[-1] is None  # 파이프라인이 끝나면 훅을 해제한다


def test_no_abort_hook_when_llm_server_is_not_worker_managed(conn, tmp_path):
    # 외부 서버 재사용(proc None)이면 죽일 게 없다 — 훅을 걸지 않는다
    from damwha_worker.contracts import SummaryResponse

    _seed_summary_job(conn)
    job = db.claim(conn, "w1")
    hooks = []

    class Client:
        def summarize(
            self, *, model, utterances, validate=None, output_language="transcript",
            tag_candidates=None,
        ):
            return SummaryResponse()

    handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_summary_client=lambda: Client(),
        llm_server=_SpyLlmServer(),
        register_abort=hooks.append,
    )
    assert hooks == []


def test_dispatch_wires_heartbeat_on_lost_to_llm_abort(conn, tmp_path):
    from damwha_worker.contracts import SummaryResponse

    _seed_summary_job(conn)
    job = db.claim(conn, "w1")
    proc = _FakeProc()

    class HeartbeatSpy(_SpyCM):
        def __init__(self):
            super().__init__()
            self.hooks = []

        def set_on_lost(self, cb):
            self.hooks.append(cb)

    cm = HeartbeatSpy()

    class Client:
        def summarize(
            self, *, model, utterances, validate=None, output_language="transcript",
            tag_candidates=None,
        ):
            assert cm.hooks and cm.hooks[-1] is not None
            return SummaryResponse()

    out = dispatch_claimed_job(
        conn,
        job,
        Storage(str(tmp_path)),
        _settings_stub(),
        build_models_fn=lambda p, s: _models(),
        build_embedder_fn=lambda p, s: None,
        build_text_embedder_fn=lambda s: None,
        build_summary_client_fn=lambda s: Client(),
        llm_server_fn=_SpyLlmServerWithProc(proc),
        heartbeat_cm=cm,
    )
    assert out == "committed"
    assert cm.hooks[-1] is None


def test_process_meeting_wires_lost_ownership_to_shutdown_event(conn, tmp_path, monkeypatch):
    # 운영자 취소(BE가 job을 failed로) → heartbeat on_lost → shutdown_event.set →
    # 파이프라인이 다음 stage 경계(enter_stage) 또는 STT clip에서 멈춘다.
    import damwha_worker.pipeline.process_meeting as pm

    monkeypatch.setattr(pm.ffmpeg, "normalize", lambda s, d: None)
    monkeypatch.setattr(pm.ffmpeg, "probe", lambda p: ProbeResult(1000))
    mid, jid = _enqueue_pm(conn)
    job = db.claim(conn, "w1")
    ev = threading.Event()
    hooks = []
    handle_job(
        conn,
        job,
        Storage(str(tmp_path)),
        "w1",
        build_models=_models,
        shutdown_event=ev,
        register_abort=hooks.append,
    )
    assert hooks and hooks[-1] is None  # 끝나면 해제
    assert not ev.is_set()
    hooks[0]()
    assert ev.is_set()
