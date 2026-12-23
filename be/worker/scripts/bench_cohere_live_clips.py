"""라이브 전사 클립 벤치 — Cohere Transcribe 2를 라이브에도 쓸지 정하는 측정 (#186 도입 테스트).

라이브 경로(`pipeline/live_session.py`)는 StreamingSileroVAD + LiveSegmenter가 자른 클립
(최소 0.3초, 최대 15초, pre-roll 0.2초)을 wav로 쓰고 `transcriber.transcribe(clip, language)`
를 클립당 1회 부른다(span 인자 없음). 이 스크립트는 그 클립을 그대로 재현해 엔진별로 돌린다.

하위 명령 (모두 be/worker에서, 모델을 올리는 것은 gpurun.py로 감싼다):

    S=scripts/bench_cohere_live_clips.py
    uv run python -I $S segment --audio-dir $B/audio --out $B/out/live
    uv run python -I $S sample --out $B/out/live --recs rec1,rec2,rec3,rec4,rec5
    python3 $B/gpurun.py uv run python -I scripts/bench_cohere_live_clips.py transcribe \
        --audio-dir $B/audio --out $B/out/live --engine turbo|cohere-ko|cohere-auto|raw-ts|raw-nots
    python3 $B/gpurun.py uv run python -I scripts/bench_cohere_live_clips.py longform \
        --audio-dir $B/audio --out $B/out/live --engine turbo|cohere --rec rec2
    uv run python -I $S score --out $B/out/live [--main-dir $B/out/main]

`-I`(격리 모드)라 스크립트 디렉터리가 sys.path에 안 들어간다 — 워커 패키지는 venv에 설치돼
있어 그대로 import 된다.
"""

import argparse
import json
import os
import random
import re
import resource
import statistics
import subprocess
import sys
import tempfile
import time
import unicodedata
import wave
from pathlib import Path

SR = 16000
BUCKETS = [("0.3-1s", 0, 1000), ("1-2s", 1000, 2000), ("2-4s", 2000, 4000),
           ("4-10s", 4000, 10000), ("10s+", 10000, 10**9)]
COHERE_REPO = "CohereLabs/cohere-transcribe-2.0"
COHERE_REV = "e7a14c47621a0b2f905fe22e42f601ac0e218201"
NANO_REPO = "CohereLabs/cohere-transcribe-2.0-nano"
NANO_REV = "d99838e261282b5198596c33d7a106ca66230ff0"
#: 본 벤치(out/main/runs)에서 Cohere 롱폼 실행의 이름 — 기본 어댑터 설정
MAIN_COHERE_RUN = "cohere-split"


def bucket_of(dur_ms: int) -> str:
    for name, lo, hi in BUCKETS:
        if lo <= dur_ms < hi:
            return name
    return "<0.3s"


def cohere_snapshot() -> str:
    return str(Path.home() / ".cache/huggingface/hub/models--CohereLabs--cohere-transcribe-2.0"
               / "snapshots" / COHERE_REV)


def rss_bytes() -> int:
    out = subprocess.run(["ps", "-o", "rss=", "-p", str(os.getpid())],
                         capture_output=True, text=True).stdout.strip()
    return int(out) * 1024


def maxrss_bytes() -> int:
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss  # macOS: bytes


def read_pcm(path: str) -> bytes:
    with wave.open(path, "rb") as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (SR, 1, 2), path
        return w.readframes(w.getnframes())


def write_clip(path: str, pcm: bytes) -> None:
    # live_session._write_clip와 같은 형식
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)


# ---------------------------------------------------------------- segment


def cmd_segment(a) -> None:
    import hashlib

    from damwha_worker.audio.source import FileSource
    from damwha_worker.models.silero_vad import StreamingSileroVAD
    from damwha_worker.pipeline.live_segmenter import LiveSegmenter

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    clips = []
    for wav in sorted(Path(a.audio_dir).glob("rec*.wav")):
        rec = wav.stem
        t = time.time()
        pcm_all = read_pcm(str(wav))
        seg = LiveSegmenter(StreamingSileroVAD())
        src = FileSource(str(wav), realtime=False)
        segs = []
        for frame in src.frames():
            segs.extend(seg.push(frame))
        last = seg.flush()
        if last is not None:
            segs.append(last)
        mismatch = 0
        for i, s in enumerate(segs):
            # 세그먼터 PCM == 원본 wav 같은 구간? 이후 단계는 원본에서 잘라 쓴다
            if s.pcm != pcm_all[s.start_ms * 32: s.end_ms * 32]:
                mismatch += 1
            clips.append({"id": f"{rec}:{i:05d}", "rec": rec, "start_ms": s.start_ms,
                          "end_ms": s.end_ms, "dur_ms": s.end_ms - s.start_ms,
                          "bucket": bucket_of(s.end_ms - s.start_ms),
                          "sha1": hashlib.sha1(s.pcm).hexdigest()[:12]})
        print(f"{rec}: {len(segs)} clips, pcm mismatch={mismatch}, {time.time() - t:.1f}s",
              flush=True)
    (out / "clips_all.json").write_text(json.dumps(clips))
    # 분포
    dist: dict = {}
    for c in clips:
        dist.setdefault(c["rec"], {}).setdefault(c["bucket"], 0)
        dist[c["rec"]][c["bucket"]] += 1
    durs = sorted(c["dur_ms"] for c in clips)
    summary = {"per_rec_bucket": dist, "n": len(clips),
               "dur_ms_p10_p50_p90_max": [durs[len(durs) // 10], durs[len(durs) // 2],
                                          durs[len(durs) * 9 // 10], durs[-1]],
               "total_speech_s": sum(durs) / 1000}
    (out / "clips_dist.json").write_text(json.dumps(summary, indent=1, ensure_ascii=False))
    print(json.dumps(summary, indent=1))


def cmd_sample(a) -> None:
    out = Path(a.out)
    clips = json.loads((out / "clips_all.json").read_text())
    recs = a.recs.split(",")
    rng = random.Random(a.seed)
    chosen = []
    for name, _, _ in BUCKETS:
        pool = [c for c in clips if c["rec"] in recs and c["bucket"] == name]
        rng.shuffle(pool)
        chosen.extend(sorted(pool[: a.per_bucket], key=lambda c: c["id"]))
        print(f"{name}: pool {len(pool)} -> {min(len(pool), a.per_bucket)}")
    chosen.sort(key=lambda c: c["id"])
    (out / "clips_sample.json").write_text(json.dumps(chosen, indent=0))
    print(f"total {len(chosen)} clips, {sum(c['dur_ms'] for c in chosen) / 1000:.0f}s audio")


# ---------------------------------------------------------------- transcribe


class Engine:
    """엔진별 '클립 하나 → 텍스트' 호출. 라이브가 부르는 것과 같은 형태를 유지한다."""

    def __init__(self, name: str, memory_limit: int | None) -> None:
        self.name = name
        self.extra: dict = {}
        if name in ("turbo", "turbo-auto"):
            from damwha_worker.models.whisper_mlx import MlxWhisper

            self.t = MlxWhisper("large-v3-turbo")
        elif name in ("cohere-ko", "cohere-auto"):
            from damwha_worker.models.cohere_mlx import CohereMlx

            self.t = CohereMlx("cohere-transcribe-2", memory_limit_bytes=memory_limit)
            self.lang = "ko" if name == "cohere-ko" else "auto"
        elif name in ("nano-ko", "nano-auto"):
            # 제품 코드는 그대로, 어댑터에 Nano 가중치만 주입(_model이 차 있으면 적재를 건너뛴다)
            import mlx.core as mx
            from huggingface_hub import snapshot_download
            from mlx_audio.stt import load

            from damwha_worker.models.cohere_mlx import CohereMlx

            self.t = CohereMlx("cohere-transcribe-2", memory_limit_bytes=memory_limit)
            t = time.perf_counter()
            self.t._model = load(snapshot_download(NANO_REPO, revision=NANO_REV,
                                                   local_files_only=True))
            mx.eval(self.t._model.parameters())
            self.extra["load_s"] = time.perf_counter() - t
            self.lang = "ko" if name == "nano-ko" else "auto"
        elif name in ("raw-ts", "raw-nots"):
            import mlx.core as mx
            from mlx_audio.stt import load

            if memory_limit:
                mx.set_memory_limit(memory_limit)
            t = time.perf_counter()
            self.model = load(cohere_snapshot())
            mx.eval(self.model.parameters())
            self.extra["load_s"] = time.perf_counter() - t
        else:
            raise SystemExit(f"unknown engine {name}")

    def run(self, clip_path: str) -> dict:
        if self.name in ("turbo", "turbo-auto"):
            words = self.t.transcribe(clip_path, "ko" if self.name == "turbo" else "auto")
            return {"text": "".join(w.text for w in words).strip(), "n_words": len(words)}
        if self.name.startswith(("cohere-", "nano-")):
            words = self.t.transcribe(clip_path, self.lang)
            st = getattr(self.t, "last_stats", None) or {}
            return {"text": "".join(w.text for w in words).strip(), "n_words": len(words),
                    "n_unaligned": st.get("n_unaligned"), "n_retried": st.get("n_retried"),
                    "n_lost": st.get("n_lost"), "load_s": st.get("load_s"),
                    "peak_mlx_bytes": st.get("peak_mlx_bytes"),
                    "calls": [{k: c.get(k) for k in ("attempts", "suspect", "lost",
                                                     "n_fallback_words", "elapsed_s")}
                              for c in st.get("calls", [])]}
        ts = self.name == "raw-ts"
        # 어댑터와 같은 생성 인자(verbatim, 같은 토큰 예산) — 정렬 on/off만 다르다
        from damwha_worker.models.cohere_mlx import MAX_TOKENS

        r = self.model.generate(clip_path, language="ko", transcript_mode="verbatim",
                                word_timestamps=ts, max_tokens=MAX_TOKENS)
        return {"text": r.text.strip(),
                "n_unaligned": len(r.unaligned_words or []) if ts else None,
                "n_words_ts": sum(len(s.get("words", [])) for s in r.segments) if ts else None}


def cmd_transcribe(a) -> None:
    import mlx.core as mx

    out = Path(a.out)
    clips = json.loads((out / "clips_sample.json").read_text())
    if a.limit:
        clips = clips[: a.limit]
    all_clips = json.loads((out / "clips_all.json").read_text())
    pcm_cache: dict[str, bytes] = {}

    def pcm_of(c):
        if c["rec"] not in pcm_cache:
            pcm_cache[c["rec"]] = read_pcm(os.path.join(a.audio_dir, c["rec"] + ".wav"))
        return pcm_cache[c["rec"]][c["start_ms"] * 32: c["end_ms"] * 32]

    tmp = tempfile.TemporaryDirectory(prefix="damwha-live-bench-")
    rss0 = rss_bytes()
    t = time.perf_counter()
    eng = Engine(a.engine, a.memory_limit)
    init_s = time.perf_counter() - t
    # 첫 호출(콜드: MlxWhisper는 여기서 가중치를 올린다) — 표본 밖 4~10초 클립 하나로
    sample_ids = {c["id"] for c in clips}
    warm = next(c for c in all_clips if c["id"] not in sample_ids and c["bucket"] == "4-10s"
                and c["rec"] == clips[0]["rec"])
    p = os.path.join(tmp.name, "warm.wav")
    write_clip(p, pcm_of(warm))
    t = time.perf_counter()
    eng.run(p)
    first_call_s = time.perf_counter() - t
    for _ in range(2):  # 추가 웜업
        eng.run(p)
    mx.reset_peak_memory()
    rss_warm = rss_bytes()
    active_warm = mx.get_active_memory()
    rows = []
    t_all = time.perf_counter()
    for i, c in enumerate(clips):
        p = os.path.join(tmp.name, f"clip_{i}.wav")  # 라이브처럼 매 클립 새 wav
        write_clip(p, pcm_of(c))
        t = time.perf_counter()
        try:
            r = eng.run(p)
            r["error"] = None
        except Exception as exc:  # noqa: BLE001 — 라이브도 클립 실패는 세션을 안 죽인다
            r = {"text": "", "error": repr(exc)}
        r["elapsed_s"] = time.perf_counter() - t
        r["id"] = c["id"]
        rows.append(r)
        os.unlink(p)
        if (i + 1) % 50 == 0:
            print(f"{a.engine} {i + 1}/{len(clips)} {time.perf_counter() - t_all:.0f}s", flush=True)
    meta = {"engine": a.engine, "n": len(rows), "init_s": init_s, "first_call_s": first_call_s,
            "engine_extra": eng.extra, "rss_before_bytes": rss0, "rss_warm_bytes": rss_warm,
            "rss_end_bytes": rss_bytes(), "maxrss_bytes": maxrss_bytes(),
            "mlx_active_warm_bytes": active_warm, "mlx_peak_bytes": mx.get_peak_memory(),
            # CohereMlx는 호출마다 reset_peak_memory 한다 — 호출별 피크의 최댓값
            "mlx_peak_max_per_call": max((r.get("peak_mlx_bytes") or 0) for r in rows),
            "memory_limit": a.memory_limit, "wall_s": time.perf_counter() - t_all}
    (out / f"tx_{a.engine}{a.tag}.json").write_text(json.dumps({"meta": meta, "rows": rows},
                                                         ensure_ascii=False))
    print(json.dumps(meta, indent=1))


# ---------------------------------------------------------------- longform (의사 참조)


def cmd_longform(a) -> None:
    import mlx.core as mx

    from damwha_worker.models.silero_vad import SileroVAD
    from damwha_worker.pipeline.stt_spans import prepare_stt_spans

    out = Path(a.out)
    wav = os.path.join(a.audio_dir, a.rec + ".wav")
    dest = out / f"longform_{a.engine}_{a.rec}.json"
    if dest.exists():
        print("cached", dest)
        return
    with wave.open(wav, "rb") as w:
        dur_ms = w.getnframes() * 1000 // SR
    # 배치 경로와 같은 입력: silero detect → prepare_stt_spans
    spans = prepare_stt_spans(SileroVAD().detect(wav), dur_ms)
    t = time.perf_counter()
    if a.engine == "turbo":
        from damwha_worker.models.whisper_mlx import MlxWhisper

        words = MlxWhisper("large-v3-turbo").transcribe(wav, "ko", spans)
    else:
        from damwha_worker.models.cohere_mlx import CohereMlx

        words = CohereMlx("cohere-transcribe-2").transcribe(wav, "ko", spans)
    el = time.perf_counter() - t
    dest.write_text(json.dumps({"engine": a.engine, "rec": a.rec, "elapsed_s": el,
                                "mlx_peak_bytes": mx.get_peak_memory(),
                                "words": [[w.text, w.start_ms, w.end_ms] for w in words]},
                               ensure_ascii=False))
    print(f"{a.engine} {a.rec}: {len(words)} words in {el:.0f}s")


# ---------------------------------------------------------------- score

_PUNCT = re.compile(r"[\W_]+", re.UNICODE)
LATIN = re.compile(r"[A-Za-z]")
KANA = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff]")
HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
HANGUL = re.compile(r"[\uac00-\ud7a3]")


def norm(s: str) -> str:
    return _PUNCT.sub("", unicodedata.normalize("NFC", s).lower())


def lev(a: str, b: str) -> int:
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def repetitive(s: str) -> bool:
    n = norm(s)
    # 2~10자 단위가 4번 이상 연달아 반복
    return bool(re.search(r"(.{2,10}?)\1{3,}", n))


def pseudo_ref(words, start_ms, end_ms) -> str:
    return "".join(w[0] for w in words if start_ms <= (w[1] + w[2]) / 2 < end_ms).strip()


def load_longform(out: Path, main_dir: Path | None, engine: str, rec: str):
    p = out / f"longform_{engine}_{rec}.json"
    if p.exists():
        return json.loads(p.read_text())["words"]
    if main_dir is not None:
        # 본 벤치 캐시: runs/<rec>__<engine>.json, words = [text, start_ms, end_ms, conf]
        name = {"turbo": "turbo", "cohere": MAIN_COHERE_RUN}.get(engine)
        if name is None:
            return None
        q = main_dir / "runs" / f"{rec}__{name}.json"
        if q.exists():
            return json.loads(q.read_text())["words"]
    return None


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(round(q * (len(xs) - 1))))] if xs else float("nan")


#: 의사 참조 롱폼. nano는 longform_nano_rec*.json이 있을 때만(lead가 돌린 롱폼을 복사)
REFS = ("turbo", "cohere", "nano")


def cmd_score(a) -> None:
    out = Path(a.out)
    clips = {c["id"]: c for c in json.loads((out / "clips_sample.json").read_text())}
    names = a.engines.split(",") if a.engines else [
        "turbo", "turbo-auto", "cohere-ko", "cohere-auto", "raw-ts", "raw-nots"]
    engines = [e for e in names if (out / f"tx_{e}.json").exists()]
    tx = {e: json.loads((out / f"tx_{e}.json").read_text()) for e in engines}
    by = {e: {r["id"]: r for r in tx[e]["rows"]} for e in engines}
    recs = sorted({c["rec"] for c in clips.values()})
    main_dir = Path(a.main_dir) if a.main_dir else None
    lf = {(e, r): load_longform(out, main_dir, e, r) for e in REFS for r in recs}
    refs = {}
    for cid, c in clips.items():
        for e in REFS:
            w = lf[(e, c["rec"])]
            refs[(e, cid)] = None if w is None else pseudo_ref(w, c["start_ms"], c["end_ms"])

    report = {"engines": engines, "meta": {e: tx[e]["meta"] for e in engines}, "buckets": {}}
    lines = []
    for bname, _, _ in BUCKETS + [("ALL", 0, 0)]:
        ids = [i for i, c in clips.items() if bname == "ALL" or c["bucket"] == bname]
        if not ids:
            continue
        audio_s = sum(clips[i]["dur_ms"] for i in ids) / 1000
        b = {"n": len(ids), "audio_s": audio_s}
        for e in engines:
            rows = [by[e][i] for i in ids if i in by[e]]
            txt = [norm(r["text"]) for r in rows]
            raw = [r["text"] for r in rows]
            d = {
                "n": len(rows),
                "empty": sum(1 for t in txt if not t) / len(rows),
                "errors": sum(1 for r in rows if r.get("error")),
                "latin": sum(1 for t in raw if LATIN.search(t)) / len(rows),
                "kana": sum(1 for t in raw if KANA.search(t)) / len(rows),
                "han": sum(1 for t in raw if HAN.search(t)) / len(rows),
                "no_hangul_nonempty": sum(1 for t in raw if norm(t) and not HANGUL.search(t))
                / len(rows),
                "cps_gt15": sum(1 for r, t in zip(rows, txt, strict=True)
                                if len(t) / (clips[r["id"]]["dur_ms"] / 1000) > 15) / len(rows),
                "repetitive": sum(1 for t in raw if repetitive(t)) / len(rows),
                "chars_per_s": sum(len(t) for t in txt) / audio_s,
                "lat_mean": statistics.mean(r["elapsed_s"] for r in rows),
                "lat_p50": pct([r["elapsed_s"] for r in rows], 0.5),
                "lat_p90": pct([r["elapsed_s"] for r in rows], 0.9),
                "lat_max": max(r["elapsed_s"] for r in rows),
                "rtf": sum(r["elapsed_s"] for r in rows) / audio_s,
            }
            if rows and "n_unaligned" in rows[0] and rows[0].get("n_unaligned") is not None:
                nu = sum(r.get("n_unaligned") or 0 for r in rows)
                nw = sum((r.get("n_words") or r.get("n_words_ts") or 0) for r in rows) + (
                    nu if e == "raw-ts" else 0)
                d["unaligned_words"] = nu
                d["unaligned_ratio"] = nu / nw if nw else None
                d["clips_with_unaligned"] = sum(1 for r in rows if r.get("n_unaligned")) / len(rows)
            if e.startswith(("cohere-", "nano-")):
                d["retried_clips"] = sum(1 for r in rows if r.get("n_retried")) / len(rows)
                d["lost_clips"] = sum(1 for r in rows if r.get("n_lost")) / len(rows)
            for refe in REFS:
                errs = tot = 0
                have = 0
                for r in rows:
                    ref = refs[(refe, r["id"])]
                    if ref is None:
                        continue
                    have += 1
                    rn = norm(ref)
                    errs += lev(norm(r["text"]), rn)
                    tot += len(rn)
                if have:
                    d[f"cer_vs_{refe}LF"] = errs / tot if tot else None
                    d[f"n_ref_{refe}LF"] = have
            b[e] = d
        # 엔진 간 일치도 (turbo 기준 CER)
        for e in engines:
            if e == "turbo" or "turbo" not in engines:
                continue
            errs = tot = 0
            for i in ids:
                if i in by[e] and i in by["turbo"]:
                    rn = norm(by["turbo"][i]["text"])
                    errs += lev(norm(by[e][i]["text"]), rn)
                    tot += len(rn)
            b[e]["cer_vs_turbo_clip"] = errs / tot if tot else None
        for ko, au in (("cohere-ko", "cohere-auto"), ("nano-ko", "nano-auto")):
            if ko in engines and au in engines:
                errs = tot = 0
                for i in ids:
                    rn = norm(by[ko][i]["text"])
                    errs += lev(norm(by[au][i]["text"]), rn)
                    tot += len(rn)
                b[au]["cer_auto_vs_ko"] = errs / tot if tot else None
        if "cohere-ko" in engines and "nano-ko" in engines:
            errs = tot = 0
            for i in ids:
                rn = norm(by["cohere-ko"][i]["text"])
                errs += lev(norm(by["nano-ko"][i]["text"]), rn)
                tot += len(rn)
            b["nano-ko"]["cer_vs_cohere-ko_clip"] = errs / tot if tot else None
        report["buckets"][bname] = b
    (out / f"scores{a.tag}.json").write_text(json.dumps(report, indent=1, ensure_ascii=False))

    # 불일치 표본
    if a.dis_a in engines and a.dis_b in engines:
        dis = []
        for i in clips:
            t1, t2 = norm(by[a.dis_a][i]["text"]), norm(by[a.dis_b][i]["text"])
            denom = max(len(t1), len(t2), 1)
            dis.append((lev(t1, t2) / denom, i))
        dis.sort(reverse=True)
        # 짧은 클립(<2초)이 상위를 독차지하므로 절반씩 나눠 뽑는다
        short = [x for x in dis if clips[x[1]]["dur_ms"] < 2000][: a.top // 2]
        long_ = [x for x in dis if clips[x[1]]["dur_ms"] >= 2000][: a.top - len(short)]
        dis = short + long_
        md = [f"# {a.dis_a} vs {a.dis_b} 불일치 상위 (<2초 {len(short)} + ≥2초 {len(long_)})\n",
              "정규화(구두점·공백 제거) 편집거리 / max(길이). 의사 참조는 같은 녹음 롱폼 전사에서 "
              "클립 구간 안에 중점이 드는 단어들.\n"]
        for score, i in dis:
            c = clips[i]
            md.append(f"## {i} [{c['start_ms'] / 1000:.2f}–{c['end_ms'] / 1000:.2f}s, "
                      f"{c['dur_ms']} ms, {c['bucket']}] 불일치 {score:.2f}\n")
            for e in engines:
                md.append(f"- **{e}**: {by[e][i]['text']!r}")
            for refe in REFS:
                if refs[(refe, i)] is not None:
                    md.append(f"- _{refe} 롱폼 참조_: {refs[(refe, i)]!r}")
            md.append("")
        (out / f"disagreements{a.tag}.md").write_text("\n".join(md))

    # 콘솔 표
    cols = ["empty", "latin", "kana", "han", "no_hangul_nonempty", "cps_gt15", "repetitive",
            "cer_vs_turboLF", "cer_vs_cohereLF", "cer_vs_nanoLF", "cer_vs_turbo_clip",
            "cer_auto_vs_ko", "cer_vs_cohere-ko_clip",
            "unaligned_ratio", "lat_mean", "lat_p50", "lat_p90", "lat_max", "rtf"]
    for bname, b in report["buckets"].items():
        lines.append(f"\n== {bname} n={b['n']} audio={b['audio_s']:.0f}s")
        lines.append("engine".ljust(12) + "".join(c[:14].rjust(15) for c in cols))
        for e in engines:
            d = b[e]
            cells = []
            for c in cols:
                v = d.get(c)
                cells.append(("-" if v is None else f"{v:.3f}").rjust(15))
            lines.append(e.ljust(12) + "".join(cells))
    txt = "\n".join(lines)
    (out / f"scores{a.tag}.txt").write_text(txt)
    print(txt)


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("segment")
    s.add_argument("--audio-dir", required=True)
    s.add_argument("--out", required=True)
    s = sub.add_parser("sample")
    s.add_argument("--out", required=True)
    s.add_argument("--recs", default="rec2,rec1,rec5")
    s.add_argument("--per-bucket", type=int, default=120)
    s.add_argument("--seed", type=int, default=186)
    s = sub.add_parser("transcribe")
    s.add_argument("--audio-dir", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--engine", required=True)
    s.add_argument("--limit", type=int, default=0)
    s.add_argument("--memory-limit", type=int, default=None)
    s.add_argument("--tag", default="", help="출력 접미사 tx_<engine><tag>.json")
    s = sub.add_parser("longform")
    s.add_argument("--audio-dir", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--engine", required=True, choices=["turbo", "cohere"])
    s.add_argument("--rec", required=True)
    s = sub.add_parser("score")
    s.add_argument("--out", required=True)
    s.add_argument("--top", type=int, default=30)
    s.add_argument("--main-dir", default=None)
    s.add_argument("--engines", default="", help="쉼표 목록, 비우면 기본 6개")
    s.add_argument("--tag", default="", help="출력 접미사 scores<tag>.json 등")
    s.add_argument("--dis-a", default="turbo")
    s.add_argument("--dis-b", default="cohere-ko")
    a = ap.parse_args()
    {"segment": cmd_segment, "sample": cmd_sample, "transcribe": cmd_transcribe,
     "longform": cmd_longform, "score": cmd_score}[a.cmd](a)
    return 0


if __name__ == "__main__":
    sys.exit(main())
