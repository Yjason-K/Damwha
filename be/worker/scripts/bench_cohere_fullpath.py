"""Cohere Transcribe 2 도입 테스트(#186) — 앱 전체 경로 벤치.

오디오 1건을 일회용 Postgres(testcontainers)에 회의·process_meeting job(v6, API가 넣는 모양)으로
시드하고, **job마다 새 자식 프로세스**(앱의 `--once` 격리와 같은 모양)에서 워커의 `run_once`를
돌린다: process_meeting → (persist가 큐잉한) summarize_meeting · extract_lenses. 요약·렌즈 자식은
워커의 `managed_llm_server`로 LLM 서버를 job 동안만 띄운다(앱과 같다, 빈 포트를 골라 앱과 충돌
없음). index_meeting은 큐잉하지 않는다 — 그 job은 실행 중인 앱의 embed 서비스(:8100)를 부른다.

부모는 자식 프로세스 트리(LLM 서버 포함) 전체의 phys_footprint·RSS를 0.5초 간격으로 표본 채집하고,
자식이 남긴 stage 로그(`timed_stage`)로 단계별 피크를 낸다.

    uv run --with psutil python -I scripts/bench_cohere_fullpath.py run \
        --audio <wav> --whisper-model large-v3-turbo --out <dir>
    # Cohere, 16 GB 맥의 어댑터 상한(8 GiB)으로:
    uv run --with psutil python -I scripts/bench_cohere_fullpath.py run \
        --audio <wav> --whisper-model cohere-transcribe-2 --mem-limit-gib 8 --out <dir>

측정용 스크립트다 — 출시 코드가 아니다. 워커 코드는 고치지 않고 감싸기만 한다.
"""

import argparse
import ctypes
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve()
WORKER_ROOT = HERE.parents[1]
MIGRATIONS = WORKER_ROOT.parent / "src" / "database" / "migrations"
COHERE = "cohere-transcribe-2"
NANO = ("CohereLabs/cohere-transcribe-2.0-nano", "d99838e261282b5198596c33d7a106ca66230ff0")


# ── 메모리 표본 ───────────────────────────────────────────────────────────────
class _RusageInfoV2(ctypes.Structure):
    _fields_ = [("ri_uuid", ctypes.c_uint8 * 16)] + [
        (n, ctypes.c_uint64)
        for n in (
            "ri_user_time",
            "ri_system_time",
            "ri_pkg_idle_wkups",
            "ri_interrupt_wkups",
            "ri_pageins",
            "ri_wired_size",
            "ri_resident_size",
            "ri_phys_footprint",
            "ri_proc_start_abstime",
            "ri_proc_exit_abstime",
            "ri_child_user_time",
            "ri_child_system_time",
            "ri_child_pkg_idle_wkups",
            "ri_child_interrupt_wkups",
            "ri_child_pageins",
            "ri_child_elapsed_abstime",
            "ri_diskio_bytesread",
            "ri_diskio_byteswritten",
        )
    ]


_libproc = ctypes.CDLL("/usr/lib/libproc.dylib")


def phys_footprint(pid: int) -> int | None:
    """Activity Monitor의 '메모리' 열과 같은 값. MLX(Metal) 할당도 여기에 잡힌다."""
    info = _RusageInfoV2()
    if _libproc.proc_pid_rusage(pid, 2, ctypes.byref(info)) != 0:
        return None
    return int(info.ri_phys_footprint)


class TreeSampler:
    def __init__(self, path: Path, interval: float = 0.5):
        self.path = path
        self.interval = interval
        self.root_pid: int | None = None
        self.role = ""
        self._stop = threading.Event()
        self._fh = open(path, "a")
        self._t = threading.Thread(target=self._loop, daemon=True)

    def start(self):
        self._t.start()

    def stop(self):
        self._stop.set()
        self._t.join()
        self._fh.close()

    def _loop(self):
        import psutil

        while not self._stop.wait(self.interval):
            pid = self.root_pid
            if pid is None:
                continue
            try:
                root = psutil.Process(pid)
                procs = [root, *root.children(recursive=True)]
            except psutil.Error:
                continue
            per = []
            for p in procs:
                try:
                    rss = p.memory_info().rss
                    name = " ".join(p.cmdline()[1:4])[-80:]
                except psutil.Error:
                    continue
                per.append({"pid": p.pid, "fp": phys_footprint(p.pid), "rss": rss, "cmd": name})
            rec = {
                "t": time.time(),
                "role": self.role,
                "fp": sum(x["fp"] or 0 for x in per),
                "rss": sum(x["rss"] for x in per),
                "procs": per,
            }
            self._fh.write(json.dumps(rec) + "\n")
            self._fh.flush()


# ── 공통 ─────────────────────────────────────────────────────────────────────
def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def payload_v6(
    meeting_id: str,
    audio_key: str,
    whisper_model: str,
    summary_model: str,
    stt_device: str = "gpu",
    preset: str = "standard",
) -> dict:
    """be/src/contracts/job-payload.schema.ts::buildProcessMeetingPayload의 v6 모양.
    thresholds는 be/.env 기본값(0.80/0.60), followups는 둘 다 켬(앱 기본)."""
    return {
        "schema_version": 6,
        "meeting_id": meeting_id,
        "audio_key": audio_key,
        "processing_version": 0,
        "reprocess": False,
        "models": {
            "whisper_model": whisper_model,
            "language": "ko",
            "devices": {"diarization": "gpu", "stt": stt_device},
            "preset": preset,
            "preset_revision": None,
            "summary_model": summary_model,
            "summary_language": "transcript",
            "diarization": {
                "model": "pyannote/speaker-diarization-community-1",
                "min_speakers": None,
                "max_speakers": None,
            },
            "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
        },
        "identify": {"threshold": 0.8, "suggest_threshold": 0.6},
        "followups": {"lens": True, "summary": True},
    }


class _EventLog(logging.Handler):
    """damwha_worker 로그를 (벽시계 시각, 메시지)로 남긴다 — stage 구간 복원용."""

    def __init__(self, path: Path):
        super().__init__(logging.INFO)
        self.fh = open(path, "a")

    def emit(self, record):
        try:
            msg = record.getMessage()
        except Exception:  # noqa: BLE001
            return
        self.fh.write(json.dumps({"t": record.created, "lvl": record.levelname, "msg": msg}) + "\n")
        self.fh.flush()


def _setup_child_logging(events: Path):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("damwha_worker").addHandler(_EventLog(events))


def _mark(events: Path, name: str, **kw):
    with open(events, "a") as fh:
        fh.write(json.dumps({"t": time.time(), "lvl": "MARK", "msg": name, **kw}) + "\n")


# ── 자식: process_meeting ────────────────────────────────────────────────────
def mem_snapshot() -> dict:
    """이 프로세스 footprint와 그 안의 알려진 할당자 두 개. 아직 import 안 된 쪽은 None."""
    snap = {"t": time.time(), "fp": phys_footprint(os.getpid())}
    mx = sys.modules.get("mlx.core")
    if mx is not None:
        snap["mlx_active"] = int(mx.get_active_memory())
        snap["mlx_cache"] = int(mx.get_cache_memory())
    torch = sys.modules.get("torch")
    if torch is not None and torch.backends.mps.is_available():
        snap["mps_current"] = int(torch.mps.current_allocated_memory())
        snap["mps_driver"] = int(torch.mps.driver_allocated_memory())
    return snap


def start_self_sampler(path: Path, interval: float = 1.0) -> threading.Event:
    stop = threading.Event()

    def loop():
        with open(path, "a") as fh:
            while not stop.wait(interval):
                try:
                    fh.write(json.dumps(mem_snapshot()) + "\n")
                    fh.flush()
                except Exception:  # noqa: BLE001 — 측정이 job을 깨지 않는다
                    pass

    threading.Thread(target=loop, daemon=True).start()
    return stop


def clamp_mlx_memory_limit(limit: int) -> None:
    """whisper_mlx는 transcribe 안에서 물리 50%로 set_memory_limit을 부른다 — 어댑터를 고치지
    않고 16 GB 맥의 값(limit)으로 묶는다. 이 프로세스의 모든 set_memory_limit 호출에 적용된다."""
    import mlx.core as mx

    orig = mx.set_memory_limit

    def clamped(n, *a, **kw):
        return orig(min(int(n), limit), *a, **kw)

    mx.set_memory_limit = clamped
    orig(limit)


class _Capture:
    """모델 어댑터를 감싸 입출력을 기록한다. 호출은 그대로 원본에 넘긴다."""

    def __init__(self, inner, name: str, sink: dict, events: Path):
        self._inner = inner
        self._name = name
        self._sink = sink
        self._events = events

    def __getattr__(self, item):
        return getattr(self._inner, item)

    def _call(self, method, *a, **kw):
        _mark(self._events, f"{self._name}.{method}:start")
        mx = None
        if self._name == "transcriber":
            import mlx.core as mx

            mx.reset_peak_memory()
        before = mem_snapshot()
        t0 = time.perf_counter()
        out = getattr(self._inner, method)(*a, **kw)
        rec = {
            "elapsed_s": time.perf_counter() - t0,
            "mem_before": before,
            "mem_after": mem_snapshot(),
        }
        if mx is not None:
            rec["mlx_peak_bytes"] = int(mx.get_peak_memory())
            stats = getattr(self._inner, "last_stats", None)
            if stats is not None:
                rec["last_stats"] = stats
        self._sink.setdefault(f"{self._name}.{method}", []).append(rec)
        _mark(self._events, f"{self._name}.{method}:end")
        return out, rec

    def detect(self, wav):
        out, rec = self._call("detect", wav)
        rec["spans"] = [[s.start_ms, s.end_ms] for s in out]
        return out

    def diarize(self, wav, **kw):
        out, rec = self._call("diarize", wav, **kw)
        rec["segments"] = [[s.diar_label, s.start_ms, s.end_ms] for s in out]
        return out

    def transcribe(self, wav, language, spans, *, on_progress=None):
        out, rec = self._call("transcribe", wav, language, spans, on_progress=on_progress)
        rec["spans_in"] = [[s.start_ms, s.end_ms] for s in spans]
        rec["words"] = [[w.text, w.start_ms, w.end_ms, w.confidence] for w in out]
        return out


def child_process(args) -> int:
    events = Path(args.events)
    _setup_child_logging(events)
    stop_sampler = start_self_sampler(Path(args.capture).with_name("child_mem.jsonl"))
    from damwha_worker import db
    from damwha_worker.config import load_settings
    from damwha_worker.dispatch import run_once
    from damwha_worker.models.registry import build_models
    from damwha_worker.storage import Storage

    settings = load_settings()
    conn = db.connect(settings.database_url)
    job = conn.execute(
        "SELECT payload FROM job WHERE type='process_meeting' AND status='queued' LIMIT 1"
    ).fetchone()
    payload = job["payload"]
    sink: dict = {}

    _mark(events, "build_models:start")
    t0 = time.perf_counter()
    # 기본은 registry 그대로(payload의 whisper_model이 고른다). 메모리 상한 실행이나
    # --swap-cohere면 build_models 결과의 transcriber만 CohereMlx(상한 지정)로 바꿔 끼운다 —
    # registry는 상한을 넘길 자리가 없다(물리 50% 고정).
    models = build_models(payload, settings)
    limit = int(args.mem_limit_gib * (1 << 30)) if args.mem_limit_gib else None
    sink["memory_limit_bytes"] = limit
    if payload["models"]["whisper_model"] == COHERE or args.swap_cohere:
        if limit is not None or args.swap_cohere or args.nano:
            from damwha_worker.models.cohere_mlx import CohereMlx

            models.transcriber = CohereMlx(COHERE, memory_limit_bytes=limit)
        if args.nano:
            # 제품 코드는 Nano를 모른다 — 어댑터는 그대로 두고 가중치만 바꿔 넣는다
            # (_model이 차 있으면 어댑터가 적재를 건너뛴다. bench_cohere_adapter_smoke._new와 같다).
            from huggingface_hub import snapshot_download
            from mlx_audio.stt import load

            t_n = time.perf_counter()
            path = snapshot_download(repo_id=NANO[0], revision=NANO[1], local_files_only=True)
            models.transcriber._model = load(path)
            sink["nano_load_s"] = time.perf_counter() - t_n
            sink["nano"] = list(NANO)
    elif limit is not None:
        clamp_mlx_memory_limit(limit)
        sink["memory_limit_via"] = "clamp mx.set_memory_limit"
    sink["transcriber_class"] = type(models.transcriber).__name__
    sink["build_models_s"] = time.perf_counter() - t0
    _mark(events, "build_models:end")
    models.vad = _Capture(models.vad, "vad", sink, events)
    models.diarizer = _Capture(models.diarizer, "diarizer", sink, events)
    models.transcriber = _Capture(models.transcriber, "transcriber", sink, events)

    storage = Storage(os.environ["STORAGE_ROOT"])
    _mark(events, "job:start", type="process_meeting")
    outcome = run_once(
        conn,
        settings.worker_id,
        storage,
        build_models=lambda: models,
        default_speaker_prefix=settings.default_speaker_prefix,
        lens_llm_model=settings.lens_llm_model,
        summary_llm_model=settings.summary_llm_model,
        meeting_timezone=settings.meeting_timezone,
    )
    _mark(events, "job:end", type="process_meeting", outcome=outcome)
    sink["outcome"] = outcome
    stop_sampler.set()
    Path(args.capture).write_text(json.dumps(sink, ensure_ascii=False))
    conn.close()
    return 0


# ── 자식: 요약·렌즈 (LLM) ────────────────────────────────────────────────────
def child_llm(args) -> int:
    events = Path(args.events)
    _setup_child_logging(events)
    from damwha_worker import db, wiring
    from damwha_worker.config import load_settings
    from damwha_worker.dispatch import run_once
    from damwha_worker.llm_server import managed_llm_server
    from damwha_worker.storage import Storage

    settings = load_settings()
    conn = db.connect(settings.database_url)
    nxt = conn.execute(
        "SELECT type FROM job WHERE status='queued' "
        "ORDER BY next_attempt_at NULLS FIRST, created_at LIMIT 1"
    ).fetchone()
    jtype = nxt["type"] if nxt else None
    _mark(events, "job:start", type=jtype)
    outcome = run_once(
        conn,
        settings.worker_id,
        Storage(os.environ["STORAGE_ROOT"]),
        build_lens_client=lambda: wiring.build_lens_client(settings),
        build_summary_client=lambda: wiring.build_summary_client(settings),
        lens_llm_model=settings.lens_llm_model,
        summary_llm_model=settings.summary_llm_model,
        meeting_timezone=settings.meeting_timezone,
        llm_server=lambda model: managed_llm_server(model, settings),
    )
    _mark(events, "job:end", type=jtype, outcome=outcome)
    conn.close()
    return 3 if outcome is None else 0


# ── 부모 ─────────────────────────────────────────────────────────────────────
_STAGE_DONE = re.compile(r"stage=(\w+) done elapsed_ms=(\d+)")


def _stage_intervals(events_path: Path) -> list[dict]:
    out = []
    starts = {}
    for line in events_path.read_text().splitlines():
        e = json.loads(line)
        m = _STAGE_DONE.search(e["msg"])
        if m:
            end = e["t"]
            out.append({"stage": m.group(1), "start": end - int(m.group(2)) / 1000, "end": end})
            continue
        if e["lvl"] == "MARK":
            name = e["msg"]
            key = name.rsplit(":", 1)[0] + (f"/{e.get('type')}" if "type" in e else "")
            if name.endswith(":start"):
                starts[key] = e["t"]
            elif name.endswith(":end") and key in starts:
                out.append({"stage": key, "start": starts.pop(key), "end": e["t"]})
        if "starting LLM server" in e["msg"]:
            starts["llm_server"] = e["t"]
        if "stopping LLM server" in e["msg"] and "llm_server" in starts:
            out.append({"stage": "llm_server_up", "start": starts.pop("llm_server"), "end": e["t"]})
    return sorted(out, key=lambda x: x["start"])


def _peaks(samples: list[dict], intervals: list[dict]) -> list[dict]:
    res = []
    for iv in intervals:
        inside = [s for s in samples if iv["start"] - 0.25 <= s["t"] <= iv["end"] + 0.25]
        best = max(inside, key=lambda s: s["fp"], default=None)
        res.append(
            {
                **iv,
                "elapsed_s": round(iv["end"] - iv["start"], 2),
                "n_samples": len(inside),
                "peak_fp": best["fp"] if best else None,
                "peak_rss": max((s["rss"] for s in inside), default=None),
                "peak_procs": (
                    [{"cmd": p["cmd"], "fp": p["fp"]} for p in best["procs"]] if best else None
                ),
            }
        )
    return res


def _dump(conn, sql, params):
    return [r["j"] for r in conn.execute(sql, params).fetchall()]


def parent_run(args) -> int:
    import psycopg
    from psycopg.types.json import Jsonb
    from testcontainers.postgres import PostgresContainer

    from damwha_worker import db
    from damwha_worker.storage import Storage

    audio = Path(args.audio).expanduser().resolve()
    out = Path(args.out).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    for f in ("events.jsonl", "mem.jsonl", "child_mem.jsonl", "process.log", "llm.log"):
        (out / f).unlink(missing_ok=True)
    storage_root = Path(tempfile.mkdtemp(prefix="dw-fullpath-"))
    storage = Storage(str(storage_root))
    port = _free_port()
    t_wall0 = time.time()

    with PostgresContainer("damwha/postgres-bigm:pg16") as pg:
        url = pg.get_connection_url().replace("postgresql+psycopg2", "postgresql")
        with psycopg.connect(url, autocommit=True) as mig:
            for f in sorted(MIGRATIONS.glob("*.sql")):
                mig.execute(f.read_text())
        conn = db.connect(url)
        meeting_id = conn.execute(
            "INSERT INTO meeting(audio_key, status, processing_version) "
            "VALUES ('', 'uploaded', 0) RETURNING id"
        ).fetchone()["id"]
        audio_key = f"meetings/{meeting_id}/original{audio.suffix.lower()}"
        dst = Path(storage.resolve(audio_key))
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(audio, dst)
        conn.execute("UPDATE meeting SET audio_key=%s WHERE id=%s", (audio_key, meeting_id))
        wm = args.whisper_model if not args.swap_cohere else "large-v3-turbo"
        payload = payload_v6(
            meeting_id, audio_key, wm, args.summary_model, args.stt_device, args.preset
        )
        job = conn.execute(
            "INSERT INTO job(type, meeting_id, payload) VALUES ('process_meeting',%s,%s) RETURNING id",
            (meeting_id, Jsonb(payload)),
        ).fetchone()
        conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (job["id"], meeting_id))

        env = dict(
            os.environ,
            DATABASE_URL=url,
            STORAGE_ROOT=str(storage_root),
            WORKER_ID="bench-fullpath",
            LENS_LLM_BASE_URL=f"http://127.0.0.1:{port}/v1",
            LENS_LLM_MANAGED="true",
            LENS_LLM_SERVER_BIN="",  # 앱과 같이 같은 인터프리터의 llm_entry로 띄운다
            LENS_LLM_MODEL=args.summary_model,
            SUMMARY_LLM_MODEL=args.summary_model,
            HF_HUB_OFFLINE="1",
            PYTHONUNBUFFERED="1",
        )
        events = out / "events.jsonl"
        sampler = TreeSampler(out / "mem.jsonl", args.sample_interval)
        sampler.start()
        base_cmd = [sys.executable, "-I", str(HERE)]

        def spawn(role, extra, log_name):
            with open(out / log_name, "a") as log_fh:
                p = subprocess.Popen(
                    base_cmd + [role, "--events", str(events)] + extra,
                    cwd=str(WORKER_ROOT),
                    env=env,
                    stdout=log_fh,
                    stderr=subprocess.STDOUT,
                )
                sampler.root_pid, sampler.role = p.pid, role
                rc = p.wait()
                sampler.root_pid = None
                return rc

        proc_extra = ["--capture", str(out / "capture.json")]
        if args.mem_limit_gib:
            proc_extra += ["--mem-limit-gib", str(args.mem_limit_gib)]
        if args.swap_cohere:
            proc_extra += ["--swap-cohere"]
        if args.nano:
            proc_extra += ["--nano"]
        rcs = {"process": spawn("child-process", proc_extra, "process.log")}
        llm_rcs = []
        if not args.no_llm:
            for _ in range(4):  # summary + lens, 재시도 여유
                rc = spawn("child-llm", [], "llm.log")
                if rc == 3:
                    break
                llm_rcs.append(rc)
        rcs["llm"] = llm_rcs
        sampler.stop()

        result = {
            "audio": str(audio),
            "whisper_model": args.whisper_model,
            "mem_limit_gib": args.mem_limit_gib,
            "nano": args.nano,
            "stt_device": args.stt_device,
            "preset": args.preset,
            "summary_model": args.summary_model,
            "llm_port": port,
            "child_rcs": rcs,
            "wall_s": time.time() - t_wall0,
            "meeting": _dump(
                conn,
                "SELECT to_jsonb(m) - 'audio_key' AS j FROM meeting m WHERE id=%s",
                (meeting_id,),
            ),
            "jobs": _dump(
                conn,
                "SELECT jsonb_build_object('id',id,'type',type,'status',status,'attempts',attempts,"
                "'error',error,'stage',stage,'locked_by',locked_by,'locked_at',locked_at,'created_at',created_at,'updated_at',updated_at) AS j "
                "FROM job ORDER BY created_at",
                (),
            ),
            "utterances": _dump(
                conn,
                "SELECT jsonb_build_object('order_index',order_index,'start_ms',start_ms,'end_ms',end_ms,"
                "'diar_label',diar_label,'speaker_id',speaker_id,'status',status,'text',text) AS j "
                "FROM utterance WHERE meeting_id=%s ORDER BY order_index",
                (meeting_id,),
            ),
            "clusters": _dump(
                conn,
                "SELECT to_jsonb(c) - 'centroid' AS j FROM meeting_cluster c WHERE meeting_id=%s",
                (meeting_id,),
            ),
            "summary": _dump(
                conn,
                "SELECT to_jsonb(s) AS j FROM meeting_summary s WHERE meeting_id=%s",
                (meeting_id,),
            ),
            "lens_runs": _dump(
                conn,
                "SELECT to_jsonb(r) AS j FROM lens_extraction_run r WHERE meeting_id=%s",
                (meeting_id,),
            ),
            "lens_items": _dump(
                conn,
                "SELECT to_jsonb(l) AS j FROM lens_item l WHERE meeting_id=%s ORDER BY id",
                (meeting_id,),
            ),
        }
        conn.close()

    samples = [json.loads(x) for x in (out / "mem.jsonl").read_text().splitlines()]
    intervals = _stage_intervals(events)
    result["stages"] = _peaks(samples, intervals)
    result["peak_fp_overall"] = max((s["fp"] for s in samples), default=None)
    for role in ("child-process", "child-llm"):
        result[f"peak_fp_{role}"] = max(
            (s["fp"] for s in samples if s["role"] == role), default=None
        )
    (out / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=1, default=str))
    shutil.rmtree(storage_root, ignore_errors=True)

    print(f"wall {result['wall_s']:.0f}s rcs={rcs}")
    for j in result["jobs"]:
        print(
            f"  job {j['type']:<18} {j['status']:<8} attempts={j['attempts']} err={(j['error'] or {}).get('code')}"
        )
    print(
        f"  utterances={len(result['utterances'])} clusters={len(result['clusters'])} "
        f"lens_items={len(result['lens_items'])}"
    )
    gib = 1 << 30
    for s in result["stages"]:
        fp = f"{s['peak_fp'] / gib:6.2f}" if s["peak_fp"] else "   n/a"
        print(f"  {s['stage']:<34} {s['elapsed_s']:>8.1f}s  peak_fp={fp} GiB")
    print(f"  overall peak_fp={result['peak_fp_overall'] / gib:.2f} GiB")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--audio", required=True)
    r.add_argument("--out", required=True)
    r.add_argument(
        "--whisper-model", required=True, choices=["small", "large-v3-turbo", "large-v3", COHERE]
    )
    r.add_argument("--summary-model", default="mlx-community/Qwen3.5-4B-8bit")
    r.add_argument("--mem-limit-gib", type=float, default=None)
    r.add_argument(
        "--swap-cohere",
        action="store_true",
        help="payload는 turbo로 두고 build_models 뒤 전사만 CohereMlx로 교체",
    )
    r.add_argument("--no-llm", action="store_true")
    r.add_argument(
        "--nano", action="store_true", help="cohere-transcribe-2 payload에 Nano 가중치 주입"
    )
    r.add_argument("--stt-device", default="gpu", choices=["gpu", "cpu"])
    r.add_argument("--preset", default="standard")
    r.add_argument("--sample-interval", type=float, default=0.5)
    cp = sub.add_parser("child-process")
    cp.add_argument("--events", required=True)
    cp.add_argument("--capture", required=True)
    cp.add_argument("--mem-limit-gib", type=float, default=None)
    cp.add_argument("--swap-cohere", action="store_true")
    cp.add_argument("--nano", action="store_true")
    cl = sub.add_parser("child-llm")
    cl.add_argument("--events", required=True)
    a = ap.parse_args()
    if a.cmd == "run":
        return parent_run(a)
    if a.cmd == "child-process":
        return child_process(a)
    return child_llm(a)


if __name__ == "__main__":
    raise SystemExit(main())
