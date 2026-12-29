import select
import sys
import threading
from collections.abc import Iterator
from types import SimpleNamespace
from uuid import uuid4

import pytest
from psycopg import Connection

from damwha_worker import capabilities, db, startup
from damwha_worker.__main__ import run_supervisor
from damwha_worker.startup import Startup
from tests.conftest import seed_job, seed_meeting


def test_prepared_upload_cannot_claim_a_higher_priority_live_job(conn: Connection) -> None:
    mid = seed_meeting(conn)
    seed_job(conn, meeting_id=mid)
    live = seed_job(conn, type="live_session", meeting_id=mid, max_attempts=1)

    assert db.claim(conn, "prepared", expected_type="process_meeting") is None
    job = db.claim(conn, "normal")
    assert job is not None and job["id"] == live and job["attempts"] == 1


@pytest.mark.parametrize("notify", [True, False])
def test_supervisor_picks_up_commit_after_empty_peek_with_or_without_notify(
    conn: Connection, pg_url: str, monkeypatch: pytest.MonkeyPatch, notify: bool
) -> None:
    shutdown = threading.Event()
    real_peek = db.peek_queued
    seen = []

    def enqueue_after_empty(c: Connection) -> bool:
        present = real_peek(c)
        if not present:
            seed_job(conn, meeting_id=seed_meeting(conn))
            if notify:
                conn.execute("NOTIFY damwha_start, 'job'")
        return present

    def spawn():
        seen.append(db.claim(conn, "worker")["type"])
        shutdown.set()
        return SimpleNamespace(wait=lambda timeout: 0)

    monkeypatch.setattr(db, "peek_queued", enqueue_after_empty)
    settings = SimpleNamespace(
        worker_id="worker", poll_interval_seconds=60 if notify else 0.01, hf_stall_seconds=90
    )
    timer = threading.Timer(5, shutdown.set)
    timer.start()
    try:
        run_supervisor(
            settings,
            shutdown,
            connect_fn=lambda: db.connect(pg_url),
            spawn_fn=spawn,
            child_holder={"proc": None, "count": 0},
            startup=Startup([]),
        )
    finally:
        timer.cancel()
    assert seen == ["process_meeting"]


@pytest.mark.parametrize(
    ("gib", "pressure", "allowed"),
    [(8, "1", False), (16, "1", True), (32, "2", False), (32, None, False), (None, "1", False)],
)
def test_preparation_requires_known_memory_headroom(
    monkeypatch: pytest.MonkeyPatch, gib: int | None, pressure: str | None, allowed: bool
) -> None:
    monkeypatch.setattr(capabilities.sys, "platform", "darwin")
    output = f"{gib * 1024**3}\n{pressure}" if gib and pressure else None
    monkeypatch.setattr(capabilities, "_sysctl", lambda *names, **kwargs: output)
    assert capabilities.can_prepare_worker() is allowed


# CI에는 모델이 없다. 실제 부모·자식 소켓과 승인 경로를 쓰고 무거운 import만 대체한다.
_CHILD = """
import sys
from damwha_worker import startup
from unittest.mock import patch
with patch.object(startup.importlib, "import_module", return_value=None):
    job = startup.prepare_child(sys.argv[-2], int(sys.argv[-1]))
sys.exit({"process_meeting": 10, "live_session": 11, None: 3}[job])
"""


@pytest.fixture
def idle(conn: Connection, monkeypatch: pytest.MonkeyPatch) -> Iterator[Startup]:
    monkeypatch.setattr(capabilities, "can_prepare_worker", lambda: True)
    manager = Startup([sys.executable, "-c", _CHILD])
    manager.listen(conn)
    try:
        yield manager
    finally:
        manager.close()


def hint(manager: Startup, conn: Connection, message: str) -> None:
    conn.execute("SELECT pg_notify('damwha_start', %s)", (message,))
    stop = threading.Event()
    manager.wait(conn, stop, 1)
    manager.wait(conn, stop, 0)


def test_new_dialog_replaces_old_child_and_ignores_late_cancel(
    idle: Startup, conn: Connection
) -> None:
    first = uuid4()
    hint(idle, conn, f"upload:{first}")
    old = idle._standby
    assert old is not None
    hint(idle, conn, f"live:{uuid4()}")
    assert old.proc.returncode is not None
    hint(idle, conn, f"cancel:{first}")
    current = idle._standby
    assert current is not None and select.select([current.control], [], [], 5)[0]
    proc = idle.take()
    assert proc is not None
    idle.close()
    assert proc.wait(timeout=5) == 11


@pytest.mark.parametrize("reason", ["cancel", "expired", "pressure", "reconnect", "shutdown"])
def test_unused_child_is_reaped(
    idle: Startup, conn: Connection, monkeypatch: pytest.MonkeyPatch, reason: str
) -> None:
    token = uuid4()
    if reason == "expired":
        monkeypatch.setattr(startup, "TTL", 0)
    hint(idle, conn, f"upload:{token}")
    slot = idle._standby
    assert slot is not None
    if reason == "cancel":
        hint(idle, conn, f"cancel:{token}")
    elif reason == "reconnect":
        idle.listen(conn)
    elif reason == "shutdown":
        idle.close()
    else:
        if reason == "pressure":
            monkeypatch.setattr(capabilities, "can_prepare_worker", lambda: False)
        idle.wait(conn, threading.Event(), 0)
    assert slot.proc.returncode is not None and slot.control.fileno() == -1
    assert idle.take() is None
