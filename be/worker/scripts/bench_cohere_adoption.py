"""Cohere Transcribe 2 도입 테스트 — 본 벤치 러너 (이슈 #186).

한 녹음 × 한 엔진 설정을 워커의 실제 전사 경로로 돌려 JSON으로 캐시한다:
  SileroVAD().detect → prepare_stt_spans(spans, duration_ms) → transcriber.transcribe(wav, "ko", spans)

VAD는 엔진과 무관하므로 `vad` 명령으로 녹음당 한 번 돌려 캐시하고, 엔진 실행은 그 캐시를
읽는다(엔진 실행 프로세스에 torch가 올라가 RSS 피크가 섞이지 않게). 엔진 설정마다 새 프로세스로
띄워야 MLX 피크·최대 RSS가 섞이지 않는다 — 한 번 호출에 한 설정만 받는다.

엔진:
  turbo         MlxWhisper("large-v3-turbo")  — 현재 standard 프리셋
  large         MlxWhisper("large-v3")
  cohere-raw    CohereMlx(split_long=False, retry=False)  — span 그대로(실패 재현)
  cohere-split  CohereMlx(split_long=True, retry=True)    — 채택 후보
  cohere-split-8g  cohere-split + memory_limit_bytes=8 GiB (16 GB 맥 근사)

Usage (be/worker에서, GPU 락으로 감싼다):
  python3 $B/gpurun.py uv run python -I scripts/bench_cohere_adoption.py vad \
      --wav $B/audio/rec1.wav --out $B/out/main/vad/rec1.json
  python3 $B/gpurun.py uv run python -I scripts/bench_cohere_adoption.py run \
      --wav $B/audio/rec1.wav --vad $B/out/main/vad/rec1.json --engine turbo \
      --out $B/out/main/runs/rec1__turbo.json

채점·집계는 bench_cohere_adoption_report.py.
NOT a CI test — 무거운 모델을 쓴다.
"""

import argparse
import json
import resource
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from damwha_worker.models.base import SpeechSpan

ENGINES = ("turbo", "large", "cohere-raw", "cohere-split", "cohere-split-8g")


def _span_list(spans) -> list[list[int]]:
    return [[s.start_ms, s.end_ms] for s in spans]


def cmd_vad(args) -> int:
    from damwha_worker.models.silero_vad import SileroVAD
    from damwha_worker.pipeline.ffmpeg import probe
    from damwha_worker.pipeline.stt_spans import prepare_stt_spans

    t0 = time.perf_counter()
    duration_ms = probe(args.wav).duration_ms
    raw = SileroVAD().detect(args.wav)
    prepared = prepare_stt_spans(raw, duration_ms)
    out = {
        "wav": args.wav,
        "duration_ms": duration_ms,
        "vad_spans": _span_list(raw),
        "spans": _span_list(prepared),
        "vad_s": round(time.perf_counter() - t0, 2),
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out))
    print(f"[vad] raw={len(raw)} prepared={len(prepared)} duration_ms={duration_ms}", flush=True)
    return 0


def _build(engine: str):
    if engine in ("turbo", "large"):
        from damwha_worker.models.whisper_mlx import MlxWhisper

        return MlxWhisper("large-v3-turbo" if engine == "turbo" else "large-v3")
    from damwha_worker.models.cohere_mlx import CohereMlx

    split = engine != "cohere-raw"
    kw = {"split_long": split, "retry": split}
    if engine == "cohere-split-8g":
        kw["memory_limit_bytes"] = 8 * 1024**3
    return CohereMlx("cohere-transcribe-2", **kw)


def _preload_whisper(t) -> float:
    """mlx_whisper는 첫 transcribe()에서 모델을 올린다 — 로드 시간을 따로 재려고 미리 올린다.
    transcribe()가 같은 경로·dtype으로 ModelHolder를 조회하므로 재로드는 없다."""
    import mlx.core as mx
    from mlx_whisper.transcribe import ModelHolder

    from damwha_worker.models.downloads import load_cache_first

    t0 = time.perf_counter()
    path = load_cache_first(t._repo, t._snapshot)
    model = ModelHolder.get_model(path, mx.float16)
    mx.eval(model.parameters())
    return time.perf_counter() - t0


def _preload_cohere(t) -> float:
    import mlx.core as mx

    t0 = time.perf_counter()
    t._ensure_model()
    mx.eval(t._model.parameters())
    return time.perf_counter() - t0


def cmd_run(args) -> int:
    import mlx.core as mx

    vad = json.loads(Path(args.vad).read_text())
    spans = [SpeechSpan(s, e) for s, e in vad["spans"]]
    duration_ms = vad["duration_ms"]
    if args.limit_spans:
        spans = spans[: args.limit_spans]

    t_all = time.perf_counter()
    t = _build(args.engine)
    is_whisper = args.engine in ("turbo", "large")
    revive_log: list[dict] = []
    if not is_whisper:
        _record_revivals(revive_log)
    preload_s = _preload_whisper(t) if is_whisper else _preload_cohere(t)

    t0 = time.perf_counter()
    words = t.transcribe(args.wav, "ko", spans)
    transcribe_wall_s = time.perf_counter() - t0
    total_s = time.perf_counter() - t_all

    stats = getattr(t, "last_stats", None)
    if is_whisper:
        load_s, stt_s = preload_s, transcribe_wall_s
    else:
        # mlx-audio load()는 가중치를 지연 적재한다(어댑터 load_s ≈ 0.2초) — 미리 올리고
        # mx.eval로 실제 적재까지 끝낸 시간을 로드로 잡는다. transcribe()는 재적재하지 않는다.
        load_s, stt_s = preload_s, transcribe_wall_s

    audio_s = duration_ms / 1000
    speech_s = sum(s.end_ms - s.start_ms for s in spans) / 1000
    out = {
        "engine": args.engine,
        "wav": args.wav,
        "duration_ms": duration_ms,
        "limit_spans": args.limit_spans,
        "n_spans": len(spans),
        "speech_s": round(speech_s, 2),
        "timing": {
            "load_s": round(load_s, 2),
            "transcribe_s": round(stt_s, 2),
            "total_s": round(total_s, 2),
            "rtf_transcribe": round(stt_s / audio_s, 4),
            "rtf_total": round(total_s / audio_s, 4),
        },
        "peak_mlx_bytes": int(mx.get_peak_memory()),
        # RSS가 MLX 피크보다 크게 나오는 원인 확인용: 전사 직후 active·buffer cache
        "mlx_active_after_bytes": int(mx.get_active_memory()),
        "mlx_cache_after_bytes": int(mx.get_cache_memory()),
        # macOS ru_maxrss는 바이트 단위
        "max_rss_bytes": int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss),
        "versions": _versions(),
        "stats": stats,
        # 계측 전용: 호출마다 정렬 실패 단어 텍스트와 대체 처리로 되살린 단어(시각 포함)
        "revive_log": revive_log,
        "words": [[w.text, w.start_ms, w.end_ms, w.confidence] for w in words],
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False))
    print(
        f"[{args.engine}] words={len(words)} load={load_s:.1f}s stt={stt_s:.1f}s "
        f"rtf={stt_s / audio_s:.4f} peak_mlx={out['peak_mlx_bytes'] / 1e9:.2f}GB "
        f"rss={out['max_rss_bytes'] / 1e9:.2f}GB",
        flush=True,
    )
    return 0


def _record_revivals(log: list[dict]) -> None:
    """어댑터의 last_stats에는 정렬 실패 단어의 텍스트가 없다. 이 프로세스 안에서만
    `cohere_mlx.revive_unaligned`를 감싸 입력·출력을 기록한다 — 반환값은 그대로라 동작은 같다.
    transcribe_spans가 모듈 전역 이름으로 부르므로 모듈 속성을 바꾸면 잡힌다."""
    from damwha_worker.models import cohere_mlx as cm

    orig = cm.revive_unaligned

    def wrapped(timed, unaligned, call_start_ms, call_end_ms):
        out, revived = orig(timed, unaligned, call_start_ms, call_end_ms)
        if unaligned:
            aligned = set(timed)
            log.append(
                {
                    "start_ms": call_start_ms,
                    "end_ms": call_end_ms,
                    "unaligned": [u["text"] for u in unaligned],
                    "unaligned_chars": sum(cm.text_chars(u["text"]) for u in unaligned),
                    "revived": [list(w) for w in out if w not in aligned],
                }
            )
        return out, revived

    cm.revive_unaligned = wrapped


def _versions() -> dict:
    from importlib.metadata import PackageNotFoundError, version

    v = {}
    for p in ("mlx", "mlx-audio", "mlx-whisper", "transformers"):
        try:
            v[p] = version(p)
        except PackageNotFoundError:
            v[p] = None
    return v


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("vad")
    v.add_argument("--wav", required=True)
    v.add_argument("--out", required=True)
    r = sub.add_parser("run")
    r.add_argument("--wav", required=True)
    r.add_argument("--vad", required=True)
    r.add_argument("--engine", required=True, choices=ENGINES)
    r.add_argument("--out", required=True)
    r.add_argument("--limit-spans", type=int, default=0, help="스모크용: 앞 N개 span만")
    args = ap.parse_args()
    return cmd_vad(args) if args.cmd == "vad" else cmd_run(args)


if __name__ == "__main__":
    raise SystemExit(main())
