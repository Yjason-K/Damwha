"""소스를 읽어 지키는 규칙 — 다른 런타임과의 대조, 호출처, import 위치 (#187).

worker 쪽 값은 import해서 쓰고, 상대(be·contracts·fe)는 소스에서 리터럴을 읽는다. 상대
리터럴을 못 찾거나 둘 이상 찾으면 실패한다 — 이름이 바뀌었을 때 대조가 조용히 사라지지 않게.
"""

from __future__ import annotations

import ast
import importlib
import inspect
import re
import sys
import typing

import pytest

from damwha_worker import contracts
from damwha_worker.audio import source, tail_source, wav_writer
from damwha_worker.config import Settings
from damwha_worker.db import core
from damwha_worker.models import base
from damwha_worker.pipeline import live_session, model_jobs
from tests.source_helpers import (
    REPO,
    WORKER_PKG,
    extract_one,
    py_files,
    read,
    strip_py_comments,
    strip_ts_comments,
)

JOB_SCHEMA_TS = "be/src/contracts/job-payload.schema.ts"
CONTRACTS_TS = "packages/contracts/src/index.ts"

# job type → 그 type의 payload를 검증하는 TS schema 이름.
JOB_TS_SCHEMA = {
    "process_meeting": "ProcessMeetingPayloadSchema",
    "live_session": "LiveSessionPayloadSchema",
    "extract_lenses": "ExtractLensesPayloadSchema",
    "summarize_meeting": "SummarizeMeetingPayloadSchema",
    "enroll_speaker": "EnrollSpeakerPayloadSchema",
    "index_meeting": "IndexMeetingPayloadSchema",
    "download_model": "ModelJobPayloadSchema",
    "delete_model": "ModelJobPayloadSchema",
}


def _ts(rel: str) -> str:
    return strip_ts_comments(read(rel))


def _ts_block(src: str, name: str) -> str:
    """`const NAME =`부터 다음 최상위 `const`/`export` 앞까지."""
    m = re.search(
        rf"^(?:export )?const {name}\b.*?(?=^(?:export |const |function |type )|\Z)",
        src,
        re.S | re.M,
    )
    assert m, f"{name} not found"
    return m.group(0)


def _ts_versions(src: str, name: str) -> set[int]:
    block = _ts_block(src, name)
    union = re.search(r"discriminatedUnion\(\s*'schema_version',\s*\[(.*?)\]", block, re.S)
    if union:
        members = re.findall(r"\w+", union.group(1))
        assert members, f"{name}: empty union"
        return set().union(*(_ts_versions(src, m) for m in members))
    return {int(extract_one(block, r"schema_version: z\.literal\((\d+)\)"))}


def _ts_list(src: str, name: str) -> tuple[str, ...]:
    body = extract_one(src, rf"(?s)export const {name} = \[(.*?)\] as const;")
    # 작은따옴표 문자열 말고 다른 원소(큰따옴표·spread·식별자)가 있으면 조용히 빠지지 않게 멈춘다.
    rest = re.sub(r"'[^']+'", "", strip_ts_comments(body))
    assert re.fullmatch(r"[\s,]*", rest), f"{name}: unsupported element {rest.strip()!r}"
    return tuple(re.findall(r"'([^']+)'", body))


def _code(path) -> str:
    return strip_py_comments(path.read_text(encoding="utf-8"))


def _files_matching(pattern: str) -> set[str]:
    rx = re.compile(pattern)
    return {p.relative_to(WORKER_PKG).as_posix() for p in py_files() if rx.search(_code(p))}


# ── 다른 런타임과의 대조 ─────────────────────────────────────────────


def test_supported_schema_versions_match_the_api_payload_schemas():
    src = _ts(JOB_SCHEMA_TS)
    assert set(JOB_TS_SCHEMA) == set(contracts.SUPPORTED_SCHEMA_VERSIONS)
    for job_type, schema in JOB_TS_SCHEMA.items():
        assert _ts_versions(src, schema) == set(contracts.SUPPORTED_SCHEMA_VERSIONS[job_type]), (
            job_type
        )


def test_vocabularies_match_packages_contracts():
    src = _ts(CONTRACTS_TS)
    assert typing.get_args(contracts.SummaryLanguage) == _ts_list(src, "SUMMARY_LANGUAGES")
    assert typing.get_args(contracts.ModelRole) == _ts_list(src, "MODEL_ROLES")
    assert typing.get_args(contracts.Device) == _ts_list(src, "DEVICES")
    assert model_jobs._DELETABLE == _ts_list(src, "DELETABLE_ROLES")
    assert base.AUTO_LANGUAGE in _ts_list(src, "STT_LANGUAGES")


def test_capabilities_report_carries_every_key_the_api_requires(monkeypatch):
    from damwha_worker import capabilities

    monkeypatch.setattr(capabilities.sys, "platform", "darwin")
    monkeypatch.setattr(capabilities.platform, "machine", lambda: "arm64")
    monkeypatch.setattr(capabilities, "_memory_bytes", lambda: 16 * 1024**3)
    monkeypatch.setattr(capabilities, "_sysctl", lambda name: "Apple M2")
    monkeypatch.setattr(capabilities, "probe_mps", lambda: True)
    src = _ts("be/src/system/capabilities.ts")
    body = extract_one(src, r"(?s)WorkerCapabilitiesSchema = z\.object\(\{(.*?)\}\);")
    required = set(re.findall(r"^\s*(\w+):", body, re.M))
    assert required, "no keys parsed"
    reported = set(capabilities.detect("w-test"))
    assert required <= reported


def test_claim_order_matches_the_api():
    def order(sql: str) -> str:
        return " ".join(sql.split())

    # ORDER BY부터 FOR UPDATE 앞까지 — 다음 줄로 이어진 정렬 항도 비교에 들어간다.
    pattern = r"(?s)(ORDER BY \(type = .*?)\s+FOR UPDATE"
    worker = extract_one(_code(WORKER_PKG / "db" / "queue.py"), pattern)
    api = extract_one(_ts("be/src/jobs/jobs.repository.ts"), pattern)
    assert order(worker) == order(api)


def test_live_wav_constants_match_the_api():
    audio = _ts("be/src/storage/live-audio.service.ts")
    live = _ts("be/src/live/live.service.ts")
    assert (
        tail_source.HEADER_LEN
        == wav_writer.HEADER_LEN
        == int(extract_one(audio, r"export const HEADER_LEN = (\d+);"))
    )
    assert wav_writer.STREAMING_SIZE == int(
        extract_one(audio, r"export const STREAMING_SIZE = (0x[0-9a-fA-F]+);"), 16
    )
    assert (
        tail_source.BYTES_PER_MS
        == live_session.BYTES_PER_MS
        == int(extract_one(live, r"const BYTES_PER_MS = (\d+);"))
    )


def test_shared_app_setting_keys_match_the_api():
    pairs = [
        (core.WORKER_CAPABILITIES_KEY, "be/src/system/capabilities.ts", "WORKER_CAPABILITIES_KEY"),
        (core.MODEL_READINESS_KEY, "be/src/system/model-readiness.ts", "MODEL_READINESS_KEY"),
        (core.MODEL_INVENTORY_KEY, "be/src/models/model-inventory.ts", "MODEL_INVENTORY_KEY"),
    ]
    for value, rel, name in pairs:
        assert value == extract_one(_ts(rel), rf"export const {name} = '([^']+)';"), name


def test_live_banner_stale_threshold_is_three_heartbeats():
    banner = _ts("fe/src/features/meeting/ui/live-banner.tsx")
    stale_ms = int(extract_one(banner, r"const STALE_MS = ([\d_]+);").replace("_", ""))
    interval = Settings.model_fields["heartbeat_interval_seconds"].default
    assert stale_ms == interval * 3 * 1000


def _stt_rule() -> dict[str, str]:
    """contracts `sttBackendFor`의 규칙(장치 → 백엔드)을 읽는다."""
    rule = extract_one(
        _ts(CONTRACTS_TS),
        r"export function sttBackendFor\(stt: Device\): SttBackend \{"
        r"\s*return (stt === '\w+' \? '\w+' : '\w+');",
    )
    device, on, off = re.fullmatch(r"stt === '(\w+)' \? '(\w+)' : '(\w+)'", rule).groups()
    assert device == "gpu"
    return {"gpu": on, "cpu": off}


def _fake_registry(monkeypatch):
    """무거운 어댑터를 가짜로 바꾼 registry와, 어떤 어댑터가 몇 번 만들어졌는지의 기록."""
    made: dict[str, int] = {}

    def fake(module: str, cls: str) -> None:
        def init(self, *a, **k):
            made.setdefault(module, 0)
            made[module] += 1

        mod = type(sys)(f"damwha_worker.models.{module}")
        setattr(mod, cls, type(cls, (), {"__init__": init, "backend": module}))
        monkeypatch.setitem(sys.modules, mod.__name__, mod)

    fake("whisper_mlx", "MlxWhisper")
    fake("whisper_faster", "FasterWhisper")
    fake("cohere_mlx", "CohereMlx")
    fake("ecapa_embed", "EcapaEmbedder")
    fake("pyannote_diar", "PyannoteDiarizer")
    silero = type(sys)("damwha_worker.models.silero_vad")
    silero.SileroVAD = silero.StreamingSileroVAD = type("Vad", (), {})
    monkeypatch.setitem(sys.modules, silero.__name__, silero)
    device = type(sys)("damwha_worker.models.device")
    device.torch_device = lambda d: d
    monkeypatch.setitem(sys.modules, device.__name__, device)
    # 가짜에 묶인 registry가 다음 테스트로 새지 않게,
    # 끝나면 import 전 상태(모듈·패키지 속성)로 되돌린다.
    import damwha_worker.models as models_pkg

    name = "damwha_worker.models.registry"
    monkeypatch.setitem(sys.modules, name, None)
    monkeypatch.delitem(sys.modules, name)
    monkeypatch.setattr(models_pkg, "registry", None, raising=False)
    monkeypatch.delattr(models_pkg, "registry")
    return importlib.import_module(name), made


def _build(registry, builder: str, whisper_model: str, stt: str):
    process = {
        "schema_version": 5,
        "meeting_id": "mtg_1",
        "audio_key": "meetings/x/original.wav",
        "processing_version": 0,
        "reprocess": False,
        "models": {
            "whisper_model": whisper_model,
            "language": "ko",
            "devices": {"diarization": "cpu", "stt": stt},
            "preset": "standard",
            "preset_revision": None,
            "summary_model": "mlx-community/Qwen3.5-4B-8bit",
            "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
            "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
        },
        "identify": {"threshold": 0.8, "suggest_threshold": 0.6},
        "followups": {"lens": True, "summary": True},
    }
    settings = type("S", (), {"hf_token": None, "diarization_model_dir": None})()
    payload = process if builder == "build_models" else {"process": process}
    return getattr(registry, builder)(payload, settings)


_STT_ADAPTERS = {"whisper_mlx", "whisper_faster", "cohere_mlx"}


@pytest.mark.parametrize("builder", ["build_models", "build_live_models"])
@pytest.mark.parametrize("stt", ["gpu", "cpu"])
def test_stt_backend_matches_contracts_stt_backend_for(monkeypatch, builder, stt):
    """빌더를 실제로 불러 반환 모델의 transcriber가 contracts 규칙의 백엔드인지 본다.

    무거운 모델 모듈은 가짜로 바꿔 끼운다 — registry는 CI에서 실제 모델을 import하지 않는다.
    """
    registry, made = _fake_registry(monkeypatch)
    models = _build(registry, builder, "large-v3-turbo", stt)

    want = {"mlx": "whisper_mlx", "faster": "whisper_faster"}[_stt_rule()[stt]]
    assert getattr(models.transcriber, "backend", None) == want
    assert made.get(want) == 1
    assert not (_STT_ADAPTERS - {want}) & made.keys()


@pytest.mark.parametrize("builder", ["build_models", "build_live_models"])
def test_cohere_on_gpu_builds_the_cohere_adapter(monkeypatch, builder):
    registry, made = _fake_registry(monkeypatch)
    models = _build(registry, builder, "cohere-transcribe-2", "gpu")

    assert getattr(models.transcriber, "backend", None) == "cohere_mlx"
    assert made.get("cohere_mlx") == 1
    assert not {"whisper_mlx", "whisper_faster"} & made.keys()


@pytest.mark.parametrize("builder", ["build_models", "build_live_models"])
def test_cohere_on_cpu_fails_permanently_without_falling_back(monkeypatch, builder):
    """MLX 구현뿐이다. 다른 백엔드로 내리지 않고(재현성), 재시도해도 같으니 PERMANENT다."""
    from damwha_worker import errors

    registry, made = _fake_registry(monkeypatch)
    with pytest.raises(errors.WorkerError) as exc:
        _build(registry, builder, "cohere-transcribe-2", "cpu")

    assert exc.value.code == errors.INVALID_PAYLOAD
    assert exc.value.kind is errors.ErrorKind.PERMANENT
    assert not _STT_ADAPTERS & made.keys()


def test_fe_pcm_constants_match_audio_source():
    pcm = _ts("fe/src/features/meeting/lib/pcm-convert.ts")
    assert int(extract_one(pcm, r"export const SR = (\d+);")) == source.SR
    assert int(extract_one(pcm, r"export const FRAME_SAMPLES = (\d+);")) == source.FRAME_SAMPLES


def test_fe_demo_stage_progress_matches_process_meeting():
    """데모 업로드 시뮬레이션의 단계 진입값과 stt 구간은 워커가 쓰는 값이다.

    embed(별도 색인 job)와 align 안의 보간(90→95)은 데모가 흉내 내지 않는다 — 대조에서 뺀다.
    """
    sim = _ts("fe/src/features/demo/model/upload-simulation.ts")
    timeline = extract_one(sim, r"export const STAGE_TIMELINE[^=]*= \[([\s\S]*?)\n\];")
    rows = [
        (m[1], int(m[2].replace("_", "")), int(m[3]))
        for m in re.finditer(r'\["(\w+)", ([\d_]+), (\d+)\]', timeline)
    ]
    # 시각은 단조 증가 — 단계 순서가 바뀌면 보간 끝점이 틀린다
    assert [t for _, t, _ in rows] == sorted({t for _, t, _ in rows})
    fe = {s: p for s, _, p in rows}
    worker_src = strip_py_comments(read("be/worker/damwha_worker/pipeline/process_meeting.py"))
    enter = r'enter_stage\(conn, job_id, worker_id, "(\w+)", (\d+), shutdown_event\)'
    entered = [(m[1], int(m[2])) for m in re.finditer(enter, worker_src)]
    stages = ["vad", "diarize", "identify", "stt", "align", "persist"]
    # 데모 timeline의 순서·값이 워커가 단계에 들어가는 순서·값과 같다(queued·embed 제외)
    assert [(s, p) for s, _, p in rows if s in stages] == entered
    stt_block = extract_one(
        worker_src,
        r'(enter_stage\(conn, job_id, worker_id, "stt"[\s\S]*?)'
        r'enter_stage\(conn, job_id, worker_id, "align"',
    )
    span = (
        int(extract_one(stt_block, r"progress_from=(\d+),")),
        int(extract_one(stt_block, r"progress_to=(\d+),")),
    )
    # 데모는 stt를 다음 항목(align)의 값까지 보간한다(upload-simulation.ts stageAt)
    assert span == (fe["stt"], fe["align"])


# ── 호출처 하나 ─────────────────────────────────────────────────────


def test_only_the_inventory_thread_writes_model_inventory():
    assert _files_matching(r"(?<!def )\bwrite_model_inventory\(") == {"inventory.py"}


def _calling_functions(path, name: str) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    found = set()
    for fn in ast.walk(tree):
        if isinstance(fn, ast.FunctionDef):
            for node in ast.walk(fn):
                if (
                    isinstance(node, ast.Call)
                    and isinstance(node.func, ast.Attribute | ast.Name)
                    and getattr(node.func, "attr", getattr(node.func, "id", None)) == name
                ):
                    found.add(fn.name)
    return found


def test_only_the_supervisor_reaps_its_own_orphans():
    # 자식이 없을 때만 옳다 — 호출은 supervisor의 _reap_own_orphans 한 곳에 모인다.
    assert _files_matching(r"(?<!def )\breap_own_orphans\(") == {"__main__.py"}
    main = WORKER_PKG / "__main__.py"
    assert _calling_functions(main, "reap_own_orphans") == {"_reap_own_orphans"}
    # 래퍼도 supervisor 경로(run_supervisor)와 크래시 회수에서만 부른다 — 자식이 부르면
    # 살아 있는 자기 job을 되돌린다.
    assert _calling_functions(main, "_reap_own_orphans") == {
        "run_supervisor",
        "_reap_crashed_child",
    }


def test_committed_bytes_sql_lives_in_db_live():
    found = set()
    for p in py_files():
        for node in ast.walk(ast.parse(p.read_text(encoding="utf-8"))):
            if (
                isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and "committed_bytes" in node.value.lower()
                and re.search(r"\b(SELECT|UPDATE|INSERT|WHERE)\b", node.value, re.I)
            ):
                found.add(p.relative_to(WORKER_PKG).as_posix())
    assert found == {"db/live.py"}


# ── import 위치 ─────────────────────────────────────────────────────


def test_wiring_has_no_module_level_imports():
    tree = ast.parse((WORKER_PKG / "wiring.py").read_text(encoding="utf-8"))

    def module_level(nodes):
        # 함수 본문은 import 때 돌지 않는다. 클래스·try·if·with 본문은 돈다.
        for n in nodes:
            if isinstance(n, ast.FunctionDef | ast.AsyncFunctionDef):
                continue
            yield n
            for field in ("body", "orelse", "finalbody", "handlers"):
                yield from module_level(getattr(n, field, []))

    top = [
        n
        for n in module_level(tree.body)
        if isinstance(n, ast.Import | ast.ImportFrom)
        and not (isinstance(n, ast.ImportFrom) and n.module == "__future__")
    ]
    assert top == []


def test_audio_package_does_not_import_numpy_or_soundfile():
    for p in (WORKER_PKG / "audio").glob("*.py"):
        for node in ast.walk(ast.parse(p.read_text(encoding="utf-8"))):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for name in names:
                assert name.split(".")[0] not in {"numpy", "soundfile"}, f"{p.name}: {name}"


# ── live 세션 ───────────────────────────────────────────────────────


def test_every_live_session_error_is_permanent():
    tree = ast.parse((WORKER_PKG / "pipeline" / "live_session.py").read_text(encoding="utf-8"))
    calls = [
        n
        for n in ast.walk(tree)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "WorkerError"
    ]
    assert calls
    for call in calls:
        args = [*call.args, *(k.value for k in call.keywords)]
        assert any(ast.unparse(a) == "ErrorKind.PERMANENT" for a in args), ast.unparse(call)


# ── 프로세스 기동 ───────────────────────────────────────────────────


def _function_source(path, name: str) -> str:
    src = path.read_text(encoding="utf-8")
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return strip_py_comments(ast.get_source_segment(src, node))
    raise AssertionError(f"{name} not found in {path}")


def test_hf_progress_hook_is_installed_before_the_model_stack_and_only_in_the_child():
    child = _function_source(WORKER_PKG / "__main__.py", "run_child")
    assert child.index("install_hf_progress_hook(") < child.index("run_single_job(")
    supervisor = _function_source(WORKER_PKG / "__main__.py", "run_supervisor_main")
    assert "install_hf_progress_hook" not in supervisor


def test_the_app_does_not_pass_hf_limits_as_env():
    # 상한의 출처는 worker config 하나다 — 앱이 env로 덮으면 두 번째 출처가 생긴다.
    from damwha_worker.models import downloads

    files = sorted((REPO / "desktop" / "src").rglob("*.ts"))
    assert files
    desktop = "\n".join(strip_ts_comments(p.read_text(encoding="utf-8")) for p in files)
    config_keys = [
        f.upper() for f in Settings.model_fields if f.startswith("hf_") and f.endswith("_seconds")
    ]
    assert config_keys
    for name in (*downloads.HF_LIMIT_ENV_KEYS, *config_keys):
        assert not re.search(rf"\b{name}\b", desktop), name


def test_every_worker_process_logs_its_runtime_facts():
    callers = _files_matching(r"(?<!def )\bruntime_facts\(\)")
    assert callers == {"__main__.py", "capabilities.py", "embed_service.py", "llm_entry.py"}
    for entry in ("run_child", "run_supervisor_main"):
        body = _function_source(WORKER_PKG / "__main__.py", entry)
        assert re.search(
            r"log\.info\(\s*\"runtime %s\", json\.dumps\(runtime_report\.runtime_facts\(\)\)", body
        ), entry


def test_llm_progress_connection_bounds_match_the_download_hook():
    from damwha_worker import llm_server
    from damwha_worker.models import downloads

    assert llm_server._CONNECT_KWARGS == downloads._CONNECT_KWARGS


def test_every_live_audio_source_exposes_position_ms():
    from damwha_worker.audio import source
    from tests import fakes

    # RaisingSource(fakes)는 프레임을 하나도 내지 않으므로 계약 밖이다.
    classes = [source.FileSource, source.MicSource, tail_source.TailSource]
    classes += [fakes.SilenceSource, fakes.GrowingFileSource]
    for cls in classes:
        # live_session이 속성으로 읽는다 — 메서드면 시각 대신 bound method를 받는다.
        attr = inspect.getattr_static(cls, "position_ms", None)
        if attr is not None:
            assert isinstance(attr, property), cls.__name__
        else:
            src = strip_py_comments(inspect.getsource(cls))
            assert re.search(r"self\.position_ms\s*=", src), cls.__name__


def test_llm_stderr_relay_starts_before_waiting_for_readiness():
    # 대기 중에도 파이프를 읽어야 조기 종료 트레이스백이 남고, 긴 대기에서 파이프가 차지 않는다.
    body = _function_source(WORKER_PKG / "llm_server.py", "managed_llm_server")
    assert body.index("_start_stderr_relay(proc)") < body.index("_wait_ready(")


@pytest.mark.parametrize(
    ("module", "relative_ok"),
    [
        ("browser_guard.py", False),  # llm_entry·embed_service가 모델을 올리기 전에 쓴다
        ("models/specs.py", True),
        ("models/bundle.py", True),
        ("models/cache_scan.py", True),
        ("models/disk.py", True),
    ],
)
def test_parent_light_modules_import_only_the_standard_library(module, relative_ok):
    # 전이 import는 test_model_specs의 subprocess 검사가 본다. 여기는 직접 import의 출처.
    tree = ast.parse((WORKER_PKG / module).read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level:
            assert relative_ok, f"{module}: relative import {node.module}"
            continue
        if isinstance(node, ast.Import | ast.ImportFrom):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module]
            for name in names:
                top = name.split(".")[0]
                assert top == "__future__" or top in sys.stdlib_module_names, f"{module}: {name}"


def test_zz_registry_not_left_imported():
    """위 STT 테스트가 가짜 모듈에 묶인 registry를 남기지 않는다."""
    assert "damwha_worker.models.registry" not in sys.modules
