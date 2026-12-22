"""Cohere Transcribe 2 어댑터(`models/cohere_mlx.py`) 실모델 스모크 — 도입 테스트 #186.

세 모드 (모두 GPU 락 안에서: python3 <B>/gpurun.py uv run python -I scripts/... ):

  port    스냅샷 tests/samples.json의 ko 두 클립에 대해 mlx-audio 원출력(텍스트·단어 시각)이
          레퍼런스(transformers verbatim)와 같은지
  real    --wav 앞 --minutes 분을 SileroVAD → prepare_stt_spans → CohereMlx.transcribe로
  stress  --wav 의 [--start, --start+--len] 초를 span 하나로 넣고 raw vs split 비교

결과는 --out(JSON)에 쓴다. NOT a CI test.
"""

import argparse
import json
import sys
import time
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from damwha_worker.models.base import SpeechSpan
from damwha_worker.models.cohere_mlx import CohereMlx
from damwha_worker.models.specs import COHERE_STT_REPO, COHERE_STT_REVISION

# Nano(450M)는 제품 선택지가 아니다 — 스모크에서만 어댑터 로직에 태운다(실패 재현용).
NANO = ("CohereLabs/cohere-transcribe-2.0-nano", "d99838e261282b5198596c33d7a106ca66230ff0")
_LOADED: dict = {}


def _snapshot(nano: bool = False) -> Path:
    from huggingface_hub import snapshot_download

    repo, rev = NANO if nano else (COHERE_STT_REPO, COHERE_STT_REVISION)
    return Path(snapshot_download(repo_id=repo, revision=rev, local_files_only=True))


def _new(args, **kw) -> CohereMlx:
    """어댑터 인스턴스. --nano면 Nano 가중치를 주입한다(_model이 차 있으면 적재를 건너뛴다)."""
    t = CohereMlx("cohere-transcribe-2", **kw)
    if getattr(args, "nano", False):
        if "nano" not in _LOADED:
            from mlx_audio.stt import load

            _LOADED["nano"] = load(str(_snapshot(nano=True)))
        t._model = _LOADED["nano"]
    elif "2b" in _LOADED:
        t._model = _LOADED["2b"]
    return t


def mode_port(args) -> dict:
    t = _new(args)
    load_s = t._ensure_model()
    snap = _snapshot(getattr(args, "nano", False))
    samples = json.loads((snap / "tests" / "samples.json").read_text())["samples"]
    rows = []
    for s in samples:
        if s["language"] != "ko":
            continue
        ref = s["outputs"]["verbatim"]
        out = t._model.generate(
            str(snap / "tests" / s["audio"]),
            language="ko",
            transcript_mode="verbatim",
            word_timestamps=True,
        )
        got = [(w["word"], w["start"], w["end"]) for seg in out.segments for w in seg["words"]]
        want = [tuple(w) for w in ref["words"]]
        same_words = [g[0] for g in got] == [w[0] for w in want]
        dt = (
            max(max(abs(g[1] - w[1]), abs(g[2] - w[2])) for g, w in zip(got, want, strict=True))
            if same_words and got
            else None
        )
        rows.append(
            {
                "sample_id": s["sample_id"],
                "text_equal": out.text == ref["transcript"],
                "got_text": out.text,
                "ref_text": ref["transcript"],
                "n_words_got": len(got),
                "n_words_ref": len(want),
                "word_texts_equal": same_words,
                "max_abs_time_diff_s": dt,
                "unaligned": out.unaligned_words,
                "got_words": got,
            }
        )
    return {"mode": "port", "load_s": round(load_s, 2), "samples": rows}


def _read_wav(path: str, start_s: float = 0.0, dur_s: float | None = None) -> tuple[bytes, int]:
    with wave.open(path, "rb") as w:
        assert w.getframerate() == 16000 and w.getnchannels() == 1 and w.getsampwidth() == 2
        w.setpos(int(start_s * 16000))
        n = w.getnframes() - int(start_s * 16000) if dur_s is None else int(dur_s * 16000)
        return w.readframes(n), 16000


def mode_real(args) -> dict:
    from damwha_worker.models.silero_vad import SileroVAD
    from damwha_worker.pipeline.stt_spans import prepare_stt_spans

    tmp = Path(args.out).with_suffix(".head.wav")
    pcm, sr = _read_wav(args.wav, 0, args.minutes * 60)
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
    duration_ms = len(pcm) // 2 * 1000 // sr
    raw = SileroVAD().detect(str(tmp))
    spans = prepare_stt_spans(raw, duration_ms)
    t = CohereMlx("cohere-transcribe-2")
    progress = []
    t0 = time.perf_counter()
    words = t.transcribe(str(tmp), "ko", spans, on_progress=lambda d, n: progress.append((d, n)))
    wall = time.perf_counter() - t0
    tmp.unlink()

    def inside(w) -> bool:
        return any(s.start_ms <= w.start_ms and w.end_ms <= s.end_ms for s in spans)

    text = "".join(w.text for w in words)
    return {
        "mode": "real",
        "wav_minutes": args.minutes,
        "wall_s": round(wall, 2),
        "n_spans": len(spans),
        "longest_span_ms": max(s.end_ms - s.start_ms for s in spans),
        "n_words": len(words),
        "words_outside_spans": sum(1 for w in words if not inside(w)),
        "words_without_leading_space": sum(1 for w in words if not w.text.startswith(" ")),
        "all_confidence_none": all(w.confidence is None for w in words),
        "progress_last": progress[-1] if progress else None,
        "n_progress_calls": len(progress),
        "text_head": text[:400],
        "text_chars": len(text.replace(" ", "")),
        "stats": t.last_stats,
    }


def mode_stress(args) -> dict:
    from damwha_worker.models.cohere_mlx import text_chars

    tmp = Path(args.out).with_suffix(".full.wav")
    # 파일 전체가 아니라 앞뒤 여유만 잘라 쓴다 — 시각은 원본 기준으로 유지
    pad = 0.0
    pcm, sr = _read_wav(args.wav, 0, args.start + args.len + 1)
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
    span = SpeechSpan(int((args.start - pad) * 1000), int((args.start + args.len) * 1000))
    out = {"mode": "stress", "wav": Path(args.wav).name, "span": [span.start_ms, span.end_ms]}
    shared = None
    for name, kw in (
        ("raw", {"split_long": False, "retry": False}),
        ("split", {"split_long": True, "retry": True}),
    ):
        t = CohereMlx("cohere-transcribe-2", **kw)
        if shared is not None:
            t._model = shared
        t0 = time.perf_counter()
        words = t.transcribe(str(tmp), "ko", [span])
        shared = t._model
        text = "".join(w.text for w in words)
        out[name] = {
            "wall_s": round(time.perf_counter() - t0, 2),
            "n_words": len(words),
            "word_chars": text_chars(text),
            "words_outside_span": sum(
                1 for w in words if not (span.start_ms <= w.start_ms <= w.end_ms <= span.end_ms)
            ),
            "text": text,
            "stats": t.last_stats,
        }
    tmp.unlink()
    return out


def _span_report(t, words, span) -> dict:
    from damwha_worker.models.cohere_mlx import text_chars

    st = t.last_stats
    return {
        "chars": text_chars("".join(w.text for w in words)),
        "n_words": len(words),
        "n_calls": st["n_calls"],
        "n_suspect": sum(c["suspect"] for c in st["calls"]),
        "n_retried": st["n_retried"],
        "n_lost": st["n_lost"],
        "n_unaligned": st["n_unaligned"],
        "fallback_chars": sum(c.get("fallback_chars", 0) for c in st["calls"]),
        "unaligned_head": [w for c in st["calls"] for w in c.get("unaligned_words", [])][:20],
        "calls": [
            {
                k: c[k]
                for k in (
                    "start_ms",
                    "end_ms",
                    "text_chars",
                    "n_windows",
                    "generation_tokens",
                    "attempts",
                    "suspect_reason",
                    "final_reason",
                    "lost",
                    "n_unaligned",
                    "elapsed_s",
                )
            }
            for c in st["calls"]
        ],
    }


MODES = {
    "raw": {"split_long": False, "retry": False},
    "split_only": {"split_long": True, "retry": False},
    "retry_only": {"split_long": False, "retry": True},
    "split_retry": {"split_long": True, "retry": True},  # 어댑터 기본값
}


def mode_longspans(args) -> dict:
    """prepare 후 35초 초과 span 전부를 세 모드로. turbo 캐시가 있으면 같은 구간 글자 수."""
    from damwha_worker.models.cohere_mlx import text_chars

    vad = json.loads(Path(args.vad_json).read_text())
    spans = [SpeechSpan(a, b) for a, b in vad["spans"] if b - a > args.min_span_ms]
    if args.span_starts:  # 특정 span만 (시작 ms 목록)
        want = {int(x) for x in args.span_starts.split(",")}
        spans = [sp for sp in spans if sp.start_ms in want]
    turbo = None
    if args.turbo_json and Path(args.turbo_json).exists():
        turbo = json.loads(Path(args.turbo_json).read_text())["words"]
    insts = {m: _new(args, **kw) for m, kw in MODES.items()}
    audio = None
    for t in insts.values():
        if audio is None:
            t._ensure_model()
            audio = t._read_audio(args.wav)
        t._read_audio = lambda _p, a=audio: a  # 오디오는 녹음당 한 번만 읽는다
    rows = []
    for span in spans:
        row = {"span": [span.start_ms, span.end_ms], "len_s": (span.end_ms - span.start_ms) / 1000}
        if turbo is not None:
            row["turbo_chars"] = text_chars(
                "".join(w[0] for w in turbo if span.start_ms <= w[1] < span.end_ms)
            )
        for m, t in insts.items():
            if m != "raw" and args.only_raw:
                continue
            words = t.transcribe(args.wav, "ko", [span])
            row[m] = _span_report(t, words, span)
        rows.append(row)
        print(
            json.dumps(
                {k: (v["chars"] if isinstance(v, dict) else v) for k, v in row.items()},
                ensure_ascii=False,
            ),
            flush=True,
        )
    return {
        "mode": "longspans",
        "nano": args.nano,
        "wav": Path(args.wav).name,
        "n_spans": len(spans),
        "rows": rows,
    }


def mode_synthetic(args) -> dict:
    """인위적 실패 입력을 실모델에 넣어 의심 판정·재시도가 실제 출력에서 동작하는지 본다.

    --wav의 [--start, --start+--len] 발화 구간(기본 105초)을 바탕으로:
      original        손대지 않음 (기준)
      silenced_window 35~70초를 0으로 — 내부 창 하나가 통째로 빈 출력 모양
      noise_window    35~70초를 발화 RMS의 백색 잡음으로
      silence_head    앞 30초를 0으로 + 뒤 발화 — 긴 무음 뒤 짧은 발화
    """
    import numpy as np

    insts = {m: _new(args, **kw) for m, kw in MODES.items()}
    first = next(iter(insts.values()))
    first._ensure_model()
    base = first._read_audio(args.wav)
    sr = 16000
    s0, s1 = int(args.start * sr), int((args.start + args.len) * sr)
    rms = float(np.sqrt(np.mean(base[s0:s1] ** 2)))
    rng = np.random.default_rng(0)

    def variant(name):
        a = base.copy()
        w0, w1 = s0 + 35 * sr, s0 + 70 * sr
        if name == "silenced_window":
            a[w0:w1] = 0
        elif name == "noise_window":
            a[w0:w1] = rng.normal(0, rms, w1 - w0).astype(np.float32)
        elif name == "silence_head":
            a[s0 : s0 + 30 * sr] = 0
        return a

    span = SpeechSpan(int(args.start * 1000), int((args.start + args.len) * 1000))
    out = {
        "mode": "synthetic",
        "nano": args.nano,
        "wav": Path(args.wav).name,
        "span": [span.start_ms, span.end_ms],
        "cases": {},
    }
    for name in ("original", "silenced_window", "noise_window", "silence_head"):
        a = variant(name)
        case = {}
        for m, t in insts.items():
            t._read_audio = lambda _p, a=a: a
            words = t.transcribe(args.wav, "ko", [span])
            case[m] = _span_report(t, words, span)
        out["cases"][name] = case
        print(
            name,
            {m: (c["chars"], c["n_suspect"], c["n_lost"]) for m, c in case.items()},
            flush=True,
        )
    return out


def mode_probe(args) -> dict:
    """구간 하나를 여러 분할로 직접 불러 루프·의심이 분할 위치에 따라 어떻게 바뀌는지 본다."""
    from damwha_worker.models.cohere_mlx import (
        SAMPLE_RATE,
        result_from_output,
        split_in_parts,
        suspect_reason,
        text_chars,
    )

    t = _new(args)
    t._ensure_model()
    audio = t._read_audio(args.wav)
    s0, s1 = int(args.start * 1000), int((args.start + args.len) * 1000)

    def energy(a, b):
        x = audio[a * 16 : b * 16]
        n = len(x) // 160
        return (x[: n * 160].reshape(n, 160) ** 2).mean(axis=1).tolist()

    def call(a, b):
        import mlx.core as mx

        out = t._model.generate(
            mx.array(audio[a * SAMPLE_RATE // 1000 : b * SAMPLE_RATE // 1000]),
            language="ko",
            transcript_mode="verbatim",
            word_timestamps=True,
            max_tokens=1024,
        )
        r = result_from_output(out, a, b - a, 1024)
        return {
            "piece": [a, b],
            "chars": text_chars(r.text),
            "reason": suspect_reason(r, b - a),
            "n_unaligned": len(r.unaligned),
            "text": r.text[:160],
        }

    layouts = {}
    for parts in (1, 2, 3, 4, 5, 6):
        cuts = split_in_parts(energy(s0, s1), s1 - s0, parts)
        layouts[f"parts{parts}"] = [s0, *(s0 + c for c in cuts), s1]
    d = s1 - s0
    for shift in (-0.25, 0.25):  # 반쪽 경계를 조각 길이 ±25%만큼 밀기
        layouts[f"half_shift{shift:+}"] = [s0, s0 + int(d * (0.5 + shift)), s1]
    for ctx in (5_000, 10_000):  # 앞뒤 문맥을 붙여 같은 소리를 다른 창 위치에서
        layouts[f"context{ctx}"] = [max(0, s0 - ctx), s1 + ctx]
    out = {"mode": "probe", "nano": args.nano, "span": [s0, s1], "layouts": {}}
    for name, b in layouts.items():
        rows = [call(x, y) for x, y in zip(b, b[1:], strict=False)]
        out["layouts"][name] = rows
        print(
            name,
            [(r["piece"][1] - r["piece"][0], r["chars"], r["reason"]) for r in rows],
            flush=True,
        )
    return out


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["port", "real", "stress", "longspans", "synthetic", "probe"])
    p.add_argument("--nano", action="store_true")
    p.add_argument("--vad-json")
    p.add_argument("--turbo-json")
    p.add_argument("--min-span-ms", type=int, default=35_000)
    p.add_argument("--only-raw", action="store_true")
    p.add_argument("--span-starts", help="longspans: 이 시작 ms의 span만, 쉼표 구분")
    p.add_argument("--wav")
    p.add_argument("--minutes", type=float, default=5.0)
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--len", type=float, default=147.8)  # synthetic은 105 권장
    p.add_argument("--out", required=True)
    args = p.parse_args()
    modes = {
        "port": mode_port,
        "real": mode_real,
        "stress": mode_stress,
        "longspans": mode_longspans,
        "synthetic": mode_synthetic,
        "probe": mode_probe,
    }
    result = modes[args.mode](args)
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=1))
    summary = {
        k: v
        for k, v in result.items()
        if k not in ("samples", "stats", "raw", "split", "rows", "cases", "layouts")
    }
    print(json.dumps(summary, ensure_ascii=False)[:2000])


if __name__ == "__main__":
    main()
