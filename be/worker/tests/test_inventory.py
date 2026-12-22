"""`app_setting.model_inventory` — 세 번째 공유 행 (모델 다운로드 관리 스펙 §4.2)."""

import threading

import pytest

from damwha_worker import db, inventory
from tests.test_cache_scan import make_repo

KEY = db.MODEL_INVENTORY_KEY


@pytest.fixture(autouse=True)
def _clean_rows(conn, monkeypatch):
    monkeypatch.delenv("DAMWHA_SHARED_STATE", raising=False)
    conn.execute("DELETE FROM app_setting WHERE key=%s", (KEY,))
    yield
    conn.execute("DELETE FROM app_setting WHERE key=%s", (KEY,))


def _row(conn):
    r = conn.execute("SELECT value FROM app_setting WHERE key=%s", (KEY,)).fetchone()
    return None if r is None else r["value"]


def test_write_overwrites_whole_row(conn):
    db.write_model_inventory(
        conn, {"scanned_at": "t1", "repos": {"a/b": {"size_bytes": 1, "complete": True}}}
    )
    db.write_model_inventory(conn, {"scanned_at": "t2", "repos": {}})
    assert _row(conn) == {"scanned_at": "t2", "repos": {}}


def test_write_is_skipped_when_shared_state_off(conn, monkeypatch):
    monkeypatch.setenv("DAMWHA_SHARED_STATE", "off")
    db.write_model_inventory(conn, {"scanned_at": "t", "repos": {}})
    assert _row(conn) is None


def test_build_inventory_shape(tmp_path):
    make_repo(tmp_path, "mlx-community/whisper-large-v3-turbo",
              {"config.json": b"{}", "weights.safetensors": b"123"})
    make_repo(tmp_path, "someone/else", {"a.bin": b"1"})
    value = inventory.build_inventory(
        str(tmp_path), lens_model="L", summary_fallback="S"
    )
    assert value["repos"]["mlx-community/whisper-large-v3-turbo"] == {
        "size_bytes": 5, "complete": True
    }
    assert value["repos"]["someone/else"]["complete"] is True
    assert {"role": "stt", "name": "small", "backend": "mlx",
            "repo_id": "mlx-community/whisper-small-mlx"} in value["resolved"]
    assert {"role": "stt", "name": "cohere-transcribe-2", "backend": "mlx",
            "repo_id": "CohereLabs/cohere-transcribe-2.0"} in value["resolved"]
    assert len(value["resolved"]) == 13  # Whisper 6 크기 × 2 백엔드 + Cohere(mlx만)
    assert all(r["role"] == "stt" for r in value["resolved"])
    assert value["approx"]["BAAI/bge-m3"] == 2_293_250_249
    assert value["worker_llm"] == {"lens_model": "L", "summary_fallback": "S"}
    assert isinstance(value["scanned_at"], str) and value["scanned_at"].endswith("Z")


_DIAR = "pyannote/speaker-diarization-community-1"


def test_bundle_overrides_cache_entry(tmp_path):
    from tests.test_bundle import make_bundle

    cache = tmp_path / "hub"
    make_repo(cache, _DIAR, {"config.yaml": b"x"})  # 옛 캐시 사본(불완전)
    bundle_dir = make_bundle(tmp_path / "bundle")
    value = inventory.build_inventory(
        str(cache), lens_model=None, summary_fallback=None, diarization_model_dir=str(bundle_dir)
    )
    assert value["repos"][_DIAR] == {"size_bytes": 15, "complete": True}


def test_broken_bundle_keeps_cache_entry(tmp_path):
    from tests.test_bundle import make_bundle

    cache = tmp_path / "hub"
    make_repo(cache, _DIAR, {"config.yaml": b"x"})
    bundle_dir = make_bundle(tmp_path / "bundle", skip=("plda/plda.npz",))
    value = inventory.build_inventory(
        str(cache), lens_model=None, summary_fallback=None, diarization_model_dir=str(bundle_dir)
    )
    assert value["repos"][_DIAR]["complete"] is False


class _Settings:
    database_url = "unused"
    poll_interval_seconds = 0.01
    lens_llm_model = "L"
    summary_llm_model = "S"
    diarization_model_dir = None
    worker_id = "w"


class _StopAfter:
    """루프의 `shutdown.wait`를 n번째에 참으로 만든다 — 실제로 기다리지 않는다."""

    def __init__(self, n):
        self.n = n
        self.calls = 0

    def is_set(self):
        return self.calls >= self.n

    def wait(self, _timeout):
        self.calls += 1
        return self.calls >= self.n


def _run(conn, root, *, ticks, clock, writes, fp_seq=None, monkeypatch=None):
    def connect(_url):
        class _C:
            def execute(self, *a, **k):
                # write_model_inventory는 (key, Jsonb(value)) 두 인자를 넘긴다 — inventory 스캔
                # 값만 `writes`에 담는다. read_model_readiness의 SELECT는 인자가 하나뿐이라
                # 그냥 실제 conn에 그대로 흘려보낸다(진짜 읽기).
                params = a[1] if len(a) > 1 else ()
                if len(params) > 1:
                    value = params[1]
                    writes.append(value.obj if hasattr(value, "obj") else value)
                return conn.execute(*a, **k)

            def close(self):
                pass

        return _C()

    if fp_seq is not None:
        it = iter(fp_seq)
        monkeypatch.setattr(inventory.cache_scan, "fingerprint", lambda _r: next(it))
    inventory.run_inventory_loop(
        "unused", _Settings(), _StopAfter(ticks), root=str(root), interval=0,
        clock=clock, connect=connect,
    )


def test_loop_passes_bundle_dir(conn, tmp_path, monkeypatch):
    seen = []
    real = inventory.build_inventory
    monkeypatch.setattr(
        inventory, "build_inventory",
        lambda *a, **kw: seen.append(kw.get("diarization_model_dir")) or real(*a, **kw),
    )
    settings = _Settings()
    settings.diarization_model_dir = "/b/models/p"

    def connect(_url):
        class _C:
            def execute(self, *a, **k):
                return conn.execute(*a, **k)

            def close(self):
                pass

        return _C()

    inventory.run_inventory_loop(
        "unused", settings, _StopAfter(1), root=str(tmp_path), interval=0,
        clock=lambda: 0.0, connect=connect,
    )
    assert seen == ["/b/models/p"]


def test_loop_writes_at_start_then_only_on_change_or_timeout(conn, tmp_path, monkeypatch):
    writes = []
    times = iter([0.0, 10.0, 20.0, 400.0])
    _run(conn, tmp_path, ticks=4, clock=lambda: next(times), writes=writes,
         fp_seq=[("a",), ("a",), ("b",), ("b",)], monkeypatch=monkeypatch)
    # t=0 시작(무조건), t=10 불변(건너뜀), t=20 지문 변화(씀), t=400 5분 경과(씀)
    assert len(writes) == 3


def test_loop_does_not_write_when_scan_raises(conn, tmp_path, monkeypatch):
    writes = []

    def boom(*_a, **_k):
        raise PermissionError("denied")

    monkeypatch.setattr(inventory, "build_inventory", boom)
    _run(conn, tmp_path, ticks=2, clock=lambda: 0.0, writes=writes)
    assert writes == []
    assert _row(conn) is None


def test_loop_writes_real_row(conn, tmp_path):
    make_repo(tmp_path, "BAAI/bge-m3", {"config.json": b"{}"},
              commit="9a0624b896d81da7492a910ffa53731274b6cf3d", ref=None)
    _run(conn, tmp_path, ticks=1, clock=lambda: 0.0, writes=[])
    row = _row(conn)
    assert row["repos"]["BAAI/bge-m3"] == {"size_bytes": 2, "complete": False}
    assert row["worker_llm"]["lens_model"] == "L"


def test_loop_writes_when_readiness_updated_at_changes_between_ticks(conn, tmp_path, monkeypatch):
    """스펙 §5.1의 pending 두 번째 조건 — 캐시 지문·5분 무관하게 model_readiness의 최상위
    updated_at이 바뀌면(받기가 끝났다는 신호) 다시 스캔해 쓴다."""
    writes = []
    stamps = iter(["r1", "r2"])

    def _readiness(_c):
        return {"updated_at": next(stamps), "entries": {}}

    monkeypatch.setattr(db, "read_model_readiness", _readiness)
    _run(conn, tmp_path, ticks=2, clock=lambda: 0.0, writes=writes,
         fp_seq=[("a",), ("a",)], monkeypatch=monkeypatch)
    assert len(writes) == 2  # t=0 시작(무조건), 다음 틱은 readiness 갱신으로 씀


def test_loop_skips_write_when_readiness_updated_at_unchanged(conn, tmp_path, monkeypatch):
    writes = []
    monkeypatch.setattr(
        db, "read_model_readiness", lambda _c: {"updated_at": "same", "entries": {}}
    )
    _run(conn, tmp_path, ticks=2, clock=lambda: 0.0, writes=writes,
         fp_seq=[("a",), ("a",)], monkeypatch=monkeypatch)
    assert len(writes) == 1  # t=0 시작만 — 지문·시계·readiness 모두 불변


def test_loop_returns_immediately_when_shared_state_off(monkeypatch, tmp_path):
    monkeypatch.setenv("DAMWHA_SHARED_STATE", "off")
    monkeypatch.setattr(
        inventory, "build_inventory",
        lambda *a, **k: pytest.fail("shared state off인데 스캔이 돌았다"),
    )

    def _refuse_connect(_url):
        pytest.fail("shared state off인데 DB에 연결했다")

    inventory.run_inventory_loop(
        "unused", _Settings(), _StopAfter(1), root=str(tmp_path), interval=0,
        clock=lambda: 0.0, connect=_refuse_connect,
    )


def test_supervisor_main_starts_inventory_thread(monkeypatch):
    """배선 — 부모가 inventory 스레드를 띄운다."""
    from damwha_worker import __main__ as main_mod

    started = []
    real_thread = threading.Thread

    def spy(*args, target=None, **kwargs):
        started.append(target)
        return real_thread(target=lambda *a, **k: None)

    # run_supervisor_main은 SIGINT/SIGTERM 핸들러를 설치한다 —
    # 테스트 프로세스의 핸들러를 바꾸지 않게.
    monkeypatch.setattr(main_mod.signal, "signal", lambda *a, **k: None)
    monkeypatch.setattr(main_mod.threading, "Thread", spy)
    monkeypatch.setattr(main_mod, "run_supervisor", lambda *a, **k: None)
    monkeypatch.setattr(main_mod, "log_lens_llm_health", lambda *a, **k: None)

    class S(_Settings):
        worker_id = "w"
        reaper_stale_minutes = 30
        reaper_interval_seconds = 60
        lens_llm_base_url = "http://127.0.0.1:1/v1"
        lens_llm_managed = False

    main_mod.run_supervisor_main(S(), threading.Event(), run_id=None)
    assert inventory.run_inventory_loop in started


def test_build_inventory_reports_free_bytes(tmp_path, monkeypatch):
    from damwha_worker.models import disk

    monkeypatch.setattr(disk, "free_bytes", lambda _p: 123_456)
    value = inventory.build_inventory(str(tmp_path), lens_model=None, summary_fallback=None)
    assert value["free_bytes"] == 123_456


# ── M1: 0.4.x가 남긴 화자 분리 readiness `failed`를 번들이 온전할 때 치운다 ──

_READINESS = db.MODEL_READINESS_KEY


@pytest.fixture
def _clean_readiness(conn):
    conn.execute("DELETE FROM app_setting WHERE key=%s", (_READINESS,))
    yield
    conn.execute("DELETE FROM app_setting WHERE key=%s", (_READINESS,))


def _run_with_bundle(conn, tmp_path, bundle_dir, *, ticks=1):
    settings = _Settings()
    settings.worker_id = "w-test"
    settings.diarization_model_dir = bundle_dir

    def connect(_url):
        class _C:
            def execute(self, *a, **k):
                return conn.execute(*a, **k)

            def close(self):
                pass

        return _C()

    inventory.run_inventory_loop(
        "unused", settings, _StopAfter(ticks), root=str(tmp_path / "hub"), interval=0,
        clock=lambda: 0.0, connect=connect,
    )


def test_complete_bundle_clears_stale_diarization_failure(conn, tmp_path, _clean_readiness):
    from tests.test_bundle import make_bundle

    db.merge_model_readiness(
        conn, _DIAR, {"state": "failed", "error": "hf_token_invalid"}, "old-worker"
    )
    bundle_dir = make_bundle(tmp_path / "bundle")
    _run_with_bundle(conn, tmp_path, str(bundle_dir))
    entry = db.read_model_readiness(conn)["entries"][_DIAR]
    assert entry["state"] == "ready"
    assert entry["writer"] == "w-test"
    assert entry["error"] is None


def test_complete_bundle_marks_ready_only_once(conn, tmp_path, _clean_readiness, monkeypatch):
    from tests.test_bundle import make_bundle

    db.merge_model_readiness(conn, _DIAR, {"state": "failed"}, "old-worker")
    calls = []
    real = db.merge_model_readiness
    monkeypatch.setattr(
        inventory.db, "merge_model_readiness", lambda *a, **k: calls.append(a[1]) or real(*a, **k)
    )
    _run_with_bundle(conn, tmp_path, str(make_bundle(tmp_path / "bundle")), ticks=3)
    assert calls == [_DIAR]


def test_incomplete_bundle_leaves_diarization_failure(conn, tmp_path, _clean_readiness):
    from tests.test_bundle import make_bundle

    db.merge_model_readiness(conn, _DIAR, {"state": "failed"}, "old-worker")
    bundle_dir = make_bundle(tmp_path / "bundle", skip=("plda/plda.npz",))
    _run_with_bundle(conn, tmp_path, str(bundle_dir))
    assert db.read_model_readiness(conn)["entries"][_DIAR]["state"] == "failed"


def test_complete_bundle_without_entry_writes_nothing(conn, tmp_path, _clean_readiness):
    from tests.test_bundle import make_bundle

    _run_with_bundle(conn, tmp_path, str(make_bundle(tmp_path / "bundle")))
    assert _DIAR not in db.read_model_readiness(conn)["entries"]
