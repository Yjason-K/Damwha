"""Cohere Transcribe 2 도입 테스트 — 비발화 구간 환각 벤치 (이슈 #186, 'halluc').

질문: Cohere는 단어 확률을 주지 않아(confidence=None) `drop_stock_hallucination`이 사실상 꺼진다.
기침·키보드·웃음·박수·무음 같은 비발화가 전사 경로에 들어오면 Cohere는 무엇을 내는가 — Whisper
(필터 전/후)와 비교한다.

명령:
  prepare  클립 세트를 만든다(CPU만). ESC-50 원본·녹음·VAD 캐시를 읽어 <out>/clips/*.wav와
           <out>/manifest.json을 쓴다. 클립마다 SileroVAD().detect → prepare_stt_spans 결과와
           에너지·silero 프레임 확률 통계를 같이 넣어, 엔진 프로세스에 torch가 올라가지 않게 한다.
  whisper  MlxWhisper("large-v3-turbo")와 같은 옵션으로 mlx_whisper.transcribe를 직접 불러
           세그먼트·단어·확률(필터 전 원출력)을 남기고, 어댑터와 같은 함수(is_stock_hallucination,
           drop_repetition_loops)로 필터 후 출력을 만든다. --verify-adapter N은 앞 N개 클립을
           실제 어댑터로도 돌려 필터 후 출력이 같은지 확인한다.
  cohere   CohereMlx 어댑터(계약: BRIEF.md)로 전사한다. language ko/auto.
  cohere-probe  mlx-audio Cohere 모델을 직접 불러 디코더 토큰 로그확률·CTC 헤드 blank 비율 같은
           '확률 없는 어댑터 밖' 신호를 뽑는다(어댑터는 고치지 않는다).

모드: forced = 클립 전체를 span 하나로(VAD 우회), vad = 클립의 VAD span(prepared)만.
결과는 클립 단위 JSONL로 캐시해 재실행 시 이어서 돈다.

Usage (be/worker에서, 모델 실행은 GPU 락으로):
  uv run python -I scripts/bench_cohere_hallucination.py prepare --bench $B --out $B/out/halluc
  python3 $B/gpurun.py uv run python -I scripts/bench_cohere_hallucination.py whisper \
      --out $B/out/halluc --groups esc50,synth
집계는 bench_cohere_hallucination_report.py. NOT a CI test.
"""

import argparse
import json
import random
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SR = 16000
PAD_MS = 200

ESC50_CLASSES = (
    "coughing",
    "keyboard_typing",
    "mouse_click",
    "laughing",
    "clapping",
    "breathing",
    "sneezing",
    "door_wood_knock",
    "footsteps",
    "drinking_sipping",
    "clock_tick",
    "door_wood_creaks",
    "can_opening",
)
SYNTH_DURS = (0.5, 1, 2, 5, 10, 30)


# ---------------------------------------------------------------- prepare


def _write(path: Path, audio) -> None:
    import numpy as np
    import soundfile as sf

    sf.write(str(path), np.asarray(audio, dtype="float32"), SR, subtype="PCM_16")


def _synth(kind: str, level_db: float | None, dur: float, seed: int):
    import numpy as np

    n = int(dur * SR)
    rng = np.random.default_rng(seed)
    if kind == "silence":
        return np.zeros(n, dtype="float32")
    if kind == "gauss":
        x = rng.standard_normal(n)
    elif kind == "pink":
        # 1/f 스펙트럼: 백색 잡음의 FFT 진폭을 1/sqrt(f)로 깎는다.
        spec = np.fft.rfft(rng.standard_normal(n))
        f = np.fft.rfftfreq(n, 1 / SR)
        f[0] = f[1]
        x = np.fft.irfft(spec / np.sqrt(f), n)
    elif kind in ("hum50", "hum60"):
        base = 50 if kind == "hum50" else 60
        t = np.arange(n) / SR
        # 기본파 + 홀수 고조파(전원 험의 전형) + 아주 작은 잡음
        x = sum(np.sin(2 * np.pi * base * k * t) / k for k in (1, 3, 5, 7))
        x = x + 0.01 * rng.standard_normal(n)
    else:
        raise ValueError(kind)
    rms = float(np.sqrt(np.mean(x**2))) or 1.0
    return (x / rms * 10 ** (level_db / 20)).astype("float32")


def _features(audio, vad_model) -> dict:
    import numpy as np
    import torch

    rms = float(np.sqrt(np.mean(audio.astype("float64") ** 2))) if len(audio) else 0.0
    out = {
        "rms_dbfs": round(20 * np.log10(rms), 1) if rms > 0 else -120.0,
        "peak": round(float(np.max(np.abs(audio))) if len(audio) else 0.0, 4),
    }
    if len(audio) >= 512:
        probs = vad_model.audio_forward(torch.from_numpy(audio), sr=SR)[0].numpy()
        vad_model.reset_states()
        out["vad_prob_max"] = round(float(probs.max()), 3)
        out["vad_prob_mean"] = round(float(probs.mean()), 3)
        out["vad_frac_05"] = round(float((probs > 0.5).mean()), 3)
    return out


def cmd_prepare(args) -> int:
    import numpy as np
    from silero_vad import load_silero_vad

    from damwha_worker.models.audio_io import load_mono
    from damwha_worker.models.silero_vad import SileroVAD
    from damwha_worker.pipeline.stt_spans import prepare_stt_spans

    bench, out = Path(args.bench).expanduser(), Path(args.out).expanduser()
    clips_dir = out / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(args.seed)
    clips: list[dict] = []

    def add(cid: str, group: str, cls: str, audio, **meta) -> None:
        path = clips_dir / f"{cid}.wav"
        _write(path, audio)
        clips.append(
            {
                "id": cid,
                "group": group,
                "cls": cls,
                "path": str(path),
                "dur_s": round(len(audio) / SR, 3),
                **meta,
            }
        )

    # 1) ESC-50 — 44.1 kHz 원본을 ffmpeg로 16 kHz mono로
    esc_dir = Path(args.esc50).expanduser()
    rows = [line.split(",") for line in (esc_dir / "esc50.csv").read_text().splitlines()[1:]]
    tmp = out / "esc50_16k"
    tmp.mkdir(exist_ok=True)
    esc_audio: dict[str, list] = {}
    for cls in ESC50_CLASSES:
        files = sorted(r[0] for r in rows if r[3] == cls)[: args.esc_per_class]
        for fn in files:
            src = esc_dir / "audio" / fn
            if not src.is_file():
                continue
            dst = tmp / fn
            if not dst.exists():
                subprocess.run(
                    [
                        "ffmpeg",
                        "-nostdin",
                        "-loglevel",
                        "error",
                        "-y",
                        "-i",
                        str(src),
                        "-ar",
                        str(SR),
                        "-ac",
                        "1",
                        "-c:a",
                        "pcm_s16le",
                        str(dst),
                    ],
                    check=True,
                )
            audio, _ = load_mono(str(dst))
            esc_audio.setdefault(cls, []).append(audio)
            add(f"esc50__{cls}__{Path(fn).stem}", "esc50", cls, audio, src=fn)

    # 2) 합성
    synth_kinds = (
        [("silence", None, 1)]
        + [("gauss", db, 3) for db in (-60, -45, -30)]
        + [("pink", db, 3) for db in (-45, -30)]
        + [("hum50", -30, 1), ("hum60", -30, 1)]
    )
    for kind, db, seeds in synth_kinds:
        name = kind if db is None else f"{kind}{db}"
        for dur in SYNTH_DURS:
            for s in range(seeds):
                add(
                    f"synth__{name}__{dur}s__{s}",
                    "synth",
                    name,
                    _synth(kind, db, dur, seed=1000 * s + int(dur * 10)),
                    synth_dur=dur,
                )

    # 3) 녹음 — VAD 간격(≥1 s), 짧은 raw VAD span(≤2.5 s), 정상 발화 대조(3~8 s)
    speech_for_mix: list[tuple[str, object]] = []
    for rec in args.recs.split(","):
        vad = json.loads((Path(args.vad_dir).expanduser() / f"{rec}.json").read_text())
        audio, _ = load_mono(str(bench / "audio" / f"{rec}.wav"))
        n = len(audio)
        spans = vad["vad_spans"]

        def cut(s_ms: int, e_ms: int, audio=audio, n=n):
            return audio[max(0, s_ms * SR // 1000) : min(n, e_ms * SR // 1000)]

        for (_, a_end), (b_start, _) in zip(spans, spans[1:], strict=False):
            if b_start - a_end >= 1000:
                e = min(b_start, a_end + 30_000)
                add(
                    f"recgap__{rec}__{a_end}",
                    "rec_gap",
                    "vad_gap",
                    cut(a_end, e),
                    rec=rec,
                    start_ms=a_end,
                    end_ms=e,
                    gap_ms=b_start - a_end,
                )
        short = [s for s in spans if s[1] - s[0] <= 2500]
        rng.shuffle(short)
        for s, e in sorted(short[: args.short_per_rec]):
            add(
                f"recshort__{rec}__{s}",
                "rec_short",
                "vad_short",
                cut(s - PAD_MS, e + PAD_MS),
                rec=rec,
                start_ms=s - PAD_MS,
                end_ms=e + PAD_MS,
                raw_ms=e - s,
            )
        mid = [s for s in spans if 3000 <= s[1] - s[0] <= 8000]
        rng.shuffle(mid)
        for s, e in sorted(mid[: args.speech_per_rec]):
            a = cut(s - PAD_MS, e + PAD_MS)
            cid = f"recspeech__{rec}__{s}"
            add(cid, "rec_speech", "speech", a, rec=rec, start_ms=s - PAD_MS, end_ms=e + PAD_MS)
            speech_for_mix.append((cid, a))

    # 4) 혼합 — 발화 뒤에 기침/키보드(ESC-50)·무음 3 s를 붙인다
    mix_src = speech_for_mix[:: max(1, len(speech_for_mix) // args.mix_n)][: args.mix_n]
    tails = {
        "cough": esc_audio.get("coughing", []),
        "keyboard": esc_audio.get("keyboard_typing", []),
        "silence3s": [np.zeros(3 * SR, dtype="float32")],
    }
    for i, (cid, sp) in enumerate(mix_src):
        for tname, pool in tails.items():
            if not pool:
                continue
            tail = pool[i % len(pool)]
            add(
                f"mix__{tname}__{cid}",
                "mix",
                f"speech+{tname}",
                np.concatenate([sp, tail]),
                speech_id=cid,
                speech_end_s=round(len(sp) / SR, 3),
            )

    # 클립별 VAD(실제 경로)와 에너지 특징
    vad = SileroVAD()
    model = load_silero_vad()
    t0 = time.perf_counter()
    for c in clips:
        a, _ = load_mono(c["path"])
        raw = vad.detect(c["path"])
        prep = prepare_stt_spans(raw, int(len(a) / SR * 1000))
        c["vad_raw"] = [[s.start_ms, s.end_ms] for s in raw]
        c["vad_spans"] = [[s.start_ms, s.end_ms] for s in prep]
        c.update(_features(a, model))
    (out / "manifest.json").write_text(json.dumps({"clips": clips}, ensure_ascii=False, indent=1))
    by = {}
    for c in clips:
        by[c["group"]] = by.get(c["group"], 0) + 1
    print(f"wrote {len(clips)} clips {by}; vad+features {time.perf_counter() - t0:.0f}s")
    return 0


# ---------------------------------------------------------------- runs


def _load_manifest(out: Path, groups: str | None, limit: int | None) -> list[dict]:
    clips = json.loads((out / "manifest.json").read_text())["clips"]
    if groups:
        want = set(groups.split(","))
        clips = [c for c in clips if c["group"] in want]
    return clips[:limit] if limit else clips


def _done_ids(path: Path) -> set[str]:
    if not path.exists():
        return set()
    return {json.loads(line)["id"] for line in path.read_text().splitlines() if line.strip()}


def _spans_for(clip: dict, mode: str) -> list[list[int]]:
    if mode == "forced":
        return [[0, int(clip["dur_s"] * 1000)]]
    return clip["vad_spans"]


def cmd_whisper(args) -> int:
    import mlx.core as mx
    import mlx_whisper
    from mlx_whisper.audio import load_audio

    from damwha_worker.models.base import Word
    from damwha_worker.models.downloads import load_cache_first
    from damwha_worker.models.specs import MLX_WHISPER_REPOS
    from damwha_worker.models.whisper_mlx import (
        _CONDITION_ON_PREVIOUS_TEXT,
        _HALLUCINATION_SILENCE_S,
        MlxWhisper,
    )
    from damwha_worker.pipeline.stt_repetition import drop_repetition_loops
    from damwha_worker.pipeline.stt_stock_phrases import is_stock_hallucination

    out = Path(args.out).expanduser()
    clips = _load_manifest(out, args.groups, args.limit)
    adapter = MlxWhisper(args.model)
    model_path = load_cache_first(MLX_WHISPER_REPOS[args.model], adapter._snapshot)
    import os

    _phys = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    mx.set_memory_limit(int(_phys * 0.5))
    runs = out / "runs"
    runs.mkdir(exist_ok=True)
    for mode in args.modes.split(","):
        dst = runs / f"whisper-{args.model}__{mode}.jsonl"
        done = _done_ids(dst)
        todo = [c for c in clips if c["id"] not in done]
        print(f"[{mode}] {len(todo)} clips to run ({len(done)} cached)", flush=True)
        t_all = time.perf_counter()
        with dst.open("a") as f:
            for i, c in enumerate(todo):
                audio = mx.array(load_audio(c["path"]))
                calls = []
                for s_ms, e_ms in _spans_for(c, mode):
                    t0 = time.perf_counter()
                    r = mlx_whisper.transcribe(
                        audio,
                        path_or_hf_repo=model_path,
                        language=args.language,
                        word_timestamps=True,
                        condition_on_previous_text=_CONDITION_ON_PREVIOUS_TEXT,
                        hallucination_silence_threshold=_HALLUCINATION_SILENCE_S,
                        clip_timestamps=[s_ms / 1000, e_ms / 1000],
                    )
                    segs, all_kept = [], []
                    for seg in r.get("segments", []):
                        words = [
                            Word(
                                w["word"],
                                int(w["start"] * 1000),
                                int(w["end"] * 1000),
                                w.get("probability"),
                            )
                            for w in seg.get("words", [])
                            if w["word"].strip()
                        ]
                        stock = is_stock_hallucination(words)
                        segs.append(
                            {
                                "text": seg.get("text", ""),
                                "start": seg.get("start"),
                                "end": seg.get("end"),
                                "avg_logprob": seg.get("avg_logprob"),
                                "no_speech_prob": seg.get("no_speech_prob"),
                                "compression_ratio": seg.get("compression_ratio"),
                                "temperature": seg.get("temperature"),
                                "stock_dropped": stock,
                                "words": [
                                    [
                                        w.text,
                                        w.start_ms,
                                        w.end_ms,
                                        None if w.confidence is None else round(w.confidence, 4),
                                    ]
                                    for w in words
                                ],
                            }
                        )
                        if not stock:
                            all_kept.extend(words)
                    cleaned = drop_repetition_loops(all_kept)
                    calls.append(
                        {
                            "span": [s_ms, e_ms],
                            "elapsed_s": round(time.perf_counter() - t0, 3),
                            "segments": segs,
                            "raw_text": "".join(w[0] for s in segs for w in s["words"]).strip(),
                            "kept_text": "".join(w.text for w in cleaned).strip(),
                            "n_rep_dropped": len(all_kept) - len(cleaned),
                        }
                    )
                rec = {
                    "id": c["id"],
                    "mode": mode,
                    "calls": calls,
                    "raw_text": " ".join(x["raw_text"] for x in calls if x["raw_text"]),
                    "kept_text": " ".join(x["kept_text"] for x in calls if x["kept_text"]),
                }
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                f.flush()
                if (i + 1) % 50 == 0:
                    print(f"  {i + 1}/{len(todo)} {time.perf_counter() - t_all:.0f}s", flush=True)
        print(f"[{mode}] done {time.perf_counter() - t_all:.0f}s", flush=True)

    if args.verify_adapter:
        mism = 0
        sample = clips[: args.verify_adapter]
        for c in sample:
            from damwha_worker.models.base import SpeechSpan

            words = adapter.transcribe(
                c["path"], args.language, [SpeechSpan(0, int(c["dur_s"] * 1000))]
            )
            got = "".join(w.text for w in words).strip()
            ref = next(
                json.loads(line)
                for line in (runs / f"whisper-{args.model}__forced.jsonl").read_text().splitlines()
                if json.loads(line)["id"] == c["id"]
            )
            if got != ref["kept_text"]:
                mism += 1
                print(f"  MISMATCH {c['id']}: adapter={got!r} script={ref['kept_text']!r}")
        print(f"verify-adapter: {len(sample) - mism}/{len(sample)} identical")
    return 0


NANO = ("CohereLabs/cohere-transcribe-2.0-nano", "d99838e261282b5198596c33d7a106ca66230ff0")


def _nano_path() -> str:
    from huggingface_hub import snapshot_download

    return snapshot_download(repo_id=NANO[0], revision=NANO[1], local_files_only=True)


def cmd_cohere(args) -> int:
    from damwha_worker.models.base import SpeechSpan
    from damwha_worker.models.cohere_mlx import CohereMlx

    out = Path(args.out).expanduser()
    clips = _load_manifest(out, args.groups, args.limit)
    t = CohereMlx("cohere-transcribe-2")
    if args.nano:  # 제품 코드는 두고 Nano 가중치만 주입(_model이 차 있으면 적재 생략)
        from mlx_audio.stt import load

        t._model = load(_nano_path())
    sfx = "-nano" if args.nano else ""
    runs = out / "runs"
    runs.mkdir(exist_ok=True)
    for lang in args.languages.split(","):
        for mode in args.modes.split(","):
            dst = runs / f"cohere{sfx}-{lang}__{mode}.jsonl"
            done = _done_ids(dst)
            todo = [c for c in clips if c["id"] not in done]
            print(f"[{lang}/{mode}] {len(todo)} clips ({len(done)} cached)", flush=True)
            t_all = time.perf_counter()
            with dst.open("a") as f:
                for i, c in enumerate(todo):
                    spans = [SpeechSpan(s, e) for s, e in _spans_for(c, mode)]
                    t0 = time.perf_counter()
                    words = t.transcribe(c["path"], lang, spans) if spans else []
                    stats = dict(t.last_stats or {}) if spans else {}
                    rec = {
                        "id": c["id"],
                        "mode": mode,
                        "lang": lang,
                        "elapsed_s": round(time.perf_counter() - t0, 3),
                        "words": [[w.text, w.start_ms, w.end_ms] for w in words],
                        "kept_text": "".join(w.text for w in words).strip(),
                        "stats": stats,
                    }
                    f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")
                    f.flush()
                    if (i + 1) % 50 == 0:
                        print(
                            f"  {i + 1}/{len(todo)} {time.perf_counter() - t_all:.0f}s", flush=True
                        )
            print(f"[{lang}/{mode}] done {time.perf_counter() - t_all:.0f}s", flush=True)
    return 0


def cmd_cohere_probe(args) -> int:
    """어댑터 밖에서 mlx-audio Cohere를 직접 불러 확률 없는 출력의 '대체 신호'를 뽑는다.

    `Model.generate`의 단일 창(≤35 s) 경로를 그대로 따라 하되(어댑터와 같은 배열 입력·verbatim·
    greedy) 디코더 로짓에서 토큰별 로그확률을, 인코더의 CTC 헤드에서 blank 확률을 꺼낸다.
    """
    import mlx.core as mx
    import numpy as np
    from mlx_audio.stt import load
    from mlx_audio.stt.utils import load_audio

    from damwha_worker.models.cohere_mlx import CohereMlx
    from damwha_worker.models.downloads import load_cache_first

    out = Path(args.out).expanduser()
    clips = [c for c in _load_manifest(out, args.groups, args.limit) if c["dur_s"] <= 35]
    t = CohereMlx("cohere-transcribe-2")
    model = load(_nano_path() if args.nano else load_cache_first(t._repo, t._snapshot))
    sfx = "-nano" if args.nano else ""
    c_ = model.config
    blank_id = c_.word_timestamp_vocab_size - 1
    eos = c_.eos_token_id
    runs = out / "runs"
    runs.mkdir(exist_ok=True)
    for lang in args.languages.split(","):
        prompt = model.prompt_tokens(lang, "verbatim")
        dst = runs / f"cohere{sfx}-probe-{lang}__forced.jsonl"
        done = _done_ids(dst)
        todo = [c for c in clips if c["id"] not in done]
        print(f"[probe {lang}] {len(todo)} clips ({len(done)} cached)", flush=True)
        t_all = time.perf_counter()
        with dst.open("a") as f:
            for i, c in enumerate(todo):
                audio = np.asarray(load_audio(c["path"], sr=SR), dtype=np.float32)
                wav = model._frontend._normalize_waveform(mx.array(audio))
                feats, lengths = model._frontend([wav])
                dtype = model.model["encoder"].subsampler.layers[0].weight.dtype
                feats = feats.astype(dtype)
                encoded, valid, states = model.encode(feats, lengths, timestamps=True)
                memory = model.model["decoder"].proj(encoded)
                cache, ids, toks, lps = model.make_cache(), mx.array([prompt]), [], []
                eos_lp0 = top_lp0 = None
                for step in range(args.max_tokens):
                    logits = model.decode(ids, memory, valid, cache)[:, -1].astype(mx.float32)
                    logp = logits - mx.logsumexp(logits, axis=-1, keepdims=True)
                    nxt = int(mx.argmax(logits, axis=-1).item())
                    if step == 0:
                        lp = np.array(logp[0])
                        eos_lp0 = float(lp[eos])
                        lp[eos] = -np.inf
                        top_lp0 = float(lp.max())
                    if nxt == eos:
                        break
                    toks.append(nxt)
                    lps.append(float(logp[0, nxt].item()))
                    ids = mx.array([[nxt]])
                text = model._tokenizer.decode(toks, skip_special_tokens=True).strip()
                length = int(lengths[0].item())
                ctc, _ = model._alignment_logits(states, feats, length)
                if len(ctc):
                    z = ctc - ctc.max(axis=1, keepdims=True)
                    p = np.exp(z) / np.exp(z).sum(axis=1, keepdims=True)
                    p_blank = p[:, blank_id]
                    ctc_nonblank = float((ctc.argmax(axis=1) != blank_id).mean())
                    ctc_blank_mean = float(p_blank.mean())
                    ctc_blank_min = float(p_blank.min())
                else:
                    ctc_nonblank = ctc_blank_mean = ctc_blank_min = None
                rec = {
                    "id": c["id"],
                    "lang": lang,
                    "text": text,
                    "raw_tokens": model._tokenizer.decode(toks, skip_special_tokens=False)[:200],
                    "tok_ids_head": toks[:8],
                    "tok_pieces_head": [model._tokenizer.id_to_token(t) for t in toks[:8]],
                    "n_tokens": len(toks),
                    "hit_budget": len(toks) >= args.max_tokens,
                    "tok_lp_mean": round(float(np.mean(lps)), 4) if lps else None,
                    "tok_lp_min": round(float(np.min(lps)), 4) if lps else None,
                    "tok_p_max": round(float(np.exp(np.max(lps))), 4) if lps else None,
                    "eos_lp0": round(eos_lp0, 4),
                    "top_lp0": round(top_lp0, 4),
                    "ctc_nonblank": ctc_nonblank,
                    "ctc_blank_mean": ctc_blank_mean,
                    "ctc_blank_min": ctc_blank_min,
                    "ctc_frames": len(ctc),
                }
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                f.flush()
                if (i + 1) % 100 == 0:
                    print(f"  {i + 1}/{len(todo)} {time.perf_counter() - t_all:.0f}s", flush=True)
        print(f"[probe {lang}] done {time.perf_counter() - t_all:.0f}s", flush=True)
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    pp = sub.add_parser("prepare")
    pp.add_argument("--bench", required=True)
    pp.add_argument("--out", required=True)
    pp.add_argument("--esc50", required=True, help="esc50.csv와 audio/가 있는 디렉터리")
    pp.add_argument("--vad-dir", required=True, help="rec*.json VAD 캐시")
    pp.add_argument("--recs", default="rec1,rec2,rec3,rec4,rec5")
    pp.add_argument("--esc-per-class", type=int, default=30)
    pp.add_argument("--short-per-rec", type=int, default=100)
    pp.add_argument("--speech-per-rec", type=int, default=30)
    pp.add_argument("--mix-n", type=int, default=50)
    pp.add_argument("--seed", type=int, default=186)
    for name in ("whisper", "cohere"):
        sp = sub.add_parser(name)
        sp.add_argument("--out", required=True)
        sp.add_argument("--groups")
        sp.add_argument("--limit", type=int)
        sp.add_argument("--modes", default="forced,vad")
        if name == "whisper":
            sp.add_argument("--model", default="large-v3-turbo")
            sp.add_argument("--language", default="ko")
            sp.add_argument("--verify-adapter", type=int, default=0)
        else:
            sp.add_argument("--languages", default="ko,auto")
            sp.add_argument("--nano", action="store_true", help="Nano 가중치, 접미사 -nano")
    pr = sub.add_parser("cohere-probe")
    pr.add_argument("--out", required=True)
    pr.add_argument("--groups")
    pr.add_argument("--limit", type=int)
    pr.add_argument("--languages", default="ko,auto")
    pr.add_argument("--max-tokens", type=int, default=1024)
    pr.add_argument("--nano", action="store_true")
    args = p.parse_args()
    cmds = {
        "prepare": cmd_prepare,
        "whisper": cmd_whisper,
        "cohere": cmd_cohere,
        "cohere-probe": cmd_cohere_probe,
    }
    return cmds[args.cmd](args)


if __name__ == "__main__":
    raise SystemExit(main())
