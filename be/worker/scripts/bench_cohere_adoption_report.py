"""Cohere 도입 테스트 — 본 벤치 리포터. bench_cohere_adoption.py가 캐시한 JSON을 채점·집계한다.

Usage (be/worker에서; 모델을 올리지 않으므로 GPU 락 불필요):
  uv run --with jiwer python -I scripts/bench_cohere_adoption_report.py \
      --root $B/out/main --ref-dir $B/ref [--recs rec1,rec2,...]
결과: <root>/report.md, <root>/summary.json

정규화: NFKC → 소문자 → 글자(L*)·숫자(N*) 외는 공백 → (CER) 공백 제거. 참조는 머리 3줄과
`참석자 N MM:SS` 줄을 뺀 본문만. 참조는 클로바노트 기계 전사다 — 정답이 아니다.
"""

import argparse
import bisect
import json
import random
import re
import statistics
import unicodedata
from pathlib import Path

import jiwer

ENGINE_ORDER = ["turbo", "large", "cohere-raw", "cohere-split", "cohere-split-8g"]
HEADER_RE = re.compile(r"^참석자 (\d+) ((?:\d+:)?\d{1,2}:\d{2})$")
# 이슈 #186 스파이크와 같은 군말 목록(뭐·막·이제·좀·그·어·음 '등') + 흔한 감탄 군말
FILLERS = {"뭐", "막", "이제", "좀", "그", "어", "음", "아", "에", "으", "흠"}
SPLIT_RECOVERED = 0.7  # split 글자 수가 turbo의 이 비율 이상이면 '복구'
LONG_S = 35.0
SHORT_S = 4.0
WIN_MIN_S = 60.0


# ---------------------------------------------------------------- 정규화
def norm_tokens(s: str) -> list[str]:
    s = unicodedata.normalize("NFKC", s).lower()
    s = "".join(ch if unicodedata.category(ch)[0] in "LN" else " " for ch in s)
    return s.split()


def norm_chars(s: str) -> str:
    return "".join(norm_tokens(s))


def drop_fillers(tokens: list[str]) -> list[str]:
    return [t for t in tokens if t not in FILLERS]


def char_counts(ref: str, hyp: str) -> dict:
    """ref/hyp: 공백 없는 정규화 문자열."""
    if not ref:
        return {"S": 0, "D": 0, "I": len(hyp), "H": 0, "N": 0}
    if not hyp:
        return {"S": 0, "D": len(ref), "I": 0, "H": 0, "N": len(ref)}
    o = jiwer.process_characters(ref, hyp)
    return {"S": o.substitutions, "D": o.deletions, "I": o.insertions, "H": o.hits, "N": len(ref)}


def cer_of(c: dict) -> float | None:
    return (c["S"] + c["D"] + c["I"]) / c["N"] if c["N"] else None


def pct(x, nd=2):
    return "–" if x is None else f"{100 * x:.{nd}f}%"


# ---------------------------------------------------------------- 참조
def parse_ref(path: Path) -> dict:
    raw = path.read_text(encoding="utf-8-sig")
    lines = raw.splitlines()
    body = lines[3:]
    blocks: list[dict] = []
    orphan: list[str] = []
    for ln in body:
        s = ln.strip()
        m = HEADER_RE.match(s)
        if m:
            parts = [int(p) for p in m.group(2).split(":")]
            sec = parts[-1] + 60 * parts[-2] + (3600 * parts[-3] if len(parts) == 3 else 0)
            blocks.append({"spk": int(m.group(1)), "t_ms": sec * 1000, "lines": []})
        elif s:
            (blocks[-1]["lines"] if blocks else orphan).append(s)
    for b in blocks:
        b["text"] = " ".join(b.pop("lines"))
    # 자체 검증: 헤더 줄 수 = 블록 수, 본문 글자 합 = 블록 글자 합
    n_header = sum(1 for ln in body if HEADER_RE.match(ln.strip()))
    body_chars = sum(
        len(norm_chars(ln)) for ln in body if ln.strip() and not HEADER_RE.match(ln.strip())
    )
    blk_chars = sum(len(norm_chars(b["text"])) for b in blocks)
    times = [b["t_ms"] for b in blocks]
    return {
        "title_lines": lines[:3],
        "blocks": blocks,
        "check": {
            "n_blocks": len(blocks),
            "n_header_lines": n_header,
            "body_chars": body_chars,
            "block_chars": blk_chars,
            "orphan_lines": len(orphan),
            "monotonic": all(a <= b for a, b in zip(times, times[1:], strict=False)),
            "ok": n_header == len(blocks) and body_chars == blk_chars and not orphan,
        },
    }


# ---------------------------------------------------------------- 런 로딩
def load_runs(root: Path, rec: str) -> dict:
    runs = {}
    for e in ENGINE_ORDER:
        p = root / "runs" / f"{rec}__{e}.json"
        if p.is_file():
            d = json.loads(p.read_text())
            d["W"] = [
                {"text": t, "s": s, "e": en, "c": c, "m": (s + en) / 2}
                for t, s, en, c in d["words"]
            ]
            runs[e] = d
    return runs


def hyp_text(words) -> str:
    return " ".join(w["text"].strip() for w in words)


def words_in(words, a, b):
    return [w for w in words if a <= w["m"] < b]


# ---------------------------------------------------------------- 분석
def span_stats(vad: dict) -> dict:
    d = [(e - s) / 1000 for s, e in vad["spans"]]
    raw = [(e - s) / 1000 for s, e in vad["vad_spans"]]
    ds = sorted(d)

    def q(p):
        return ds[min(len(ds) - 1, int(p * len(ds)))]

    long_ = [x for x in d if x > LONG_S]
    short = [x for x in d if x < SHORT_S]
    return {
        "n_vad": len(raw),
        "n_spans": len(d),
        "speech_s": round(sum(d), 1),
        "max_s": round(max(d), 1),
        "p50_s": round(q(0.5), 1),
        "p90_s": round(q(0.9), 1),
        "n_gt35": len(long_),
        "gt35_s": round(sum(long_), 1),
        "gt35_share": round(sum(long_) / sum(d), 3),
        "n_lt4": len(short),
        "lt4_share_n": round(len(short) / len(d), 3),
        "lt4_s": round(sum(short), 1),
        "lt4_share_s": round(sum(short) / sum(d), 4),
        "vad_max_s": round(max(raw), 1),
    }


def ref_alloc(blocks, duration_ms):
    """블록 글자를 [블록 시작, 다음 블록 시작) 구간에 균등 배분 — 구간별 참조 글자 수 근사."""
    segs = []
    for i, b in enumerate(blocks):
        end = blocks[i + 1]["t_ms"] if i + 1 < len(blocks) else duration_ms
        segs.append((b["t_ms"], max(end, b["t_ms"] + 1000), len(norm_chars(b["text"]))))

    def chars(a, b):
        tot = 0.0
        for s, e, n in segs:
            ov = min(b, e) - max(a, s)
            if ov > 0:
                tot += n * ov / (e - s)
        return tot

    return chars


def make_windows(blocks, duration_ms):
    """참조 발화 블록을 시각 순으로 묶어 ≥60초 창을 만든다. 창 끝 = 다음 창 첫 블록 시각."""
    groups, cur = [], []
    for i, b in enumerate(blocks):
        cur.append(b)
        nxt = blocks[i + 1]["t_ms"] if i + 1 < len(blocks) else None
        if nxt is not None and nxt - cur[0]["t_ms"] >= WIN_MIN_S * 1000:
            groups.append(cur)
            cur = []
    if cur:
        if groups and (duration_ms - cur[0]["t_ms"]) < WIN_MIN_S * 500:
            groups[-1].extend(cur)
        else:
            groups.append(cur)
    wins = []
    for i, g in enumerate(groups):
        start = 0 if i == 0 else g[0]["t_ms"]
        end = groups[i + 1][0]["t_ms"] if i + 1 < len(groups) else duration_ms + 1
        wins.append({"a": start, "b": end, "ref": " ".join(b["text"] for b in g)})
    return wins


def bootstrap(rows, a, b, iters=2000, seed=7):
    """rows: [{"N":..., "err": {engine: n}}]. (CER_a - CER_b)의 95% 구간과 a가 이기는 비율."""
    rng = random.Random(seed)
    diffs = []
    n = len(rows)
    for _ in range(iters):
        sa = sb = sn = 0
        for _ in range(n):
            r = rows[rng.randrange(n)]
            sa += r["err"][a]
            sb += r["err"][b]
            sn += r["N"]
        diffs.append((sa - sb) / sn if sn else 0.0)
    diffs.sort()
    return {
        "lo": diffs[int(0.025 * iters)],
        "hi": diffs[int(0.975 * iters) - 1],
        "p_a_better": sum(1 for d in diffs if d < 0) / iters,
    }


def align_words(wa, wb):
    """두 단어 목록을 정규화 토큰으로 맞춰 같은 단어 쌍(인덱스)을 돌려준다."""
    ta = [(i, norm_chars(w["text"])) for i, w in enumerate(wa)]
    tb = [(i, norm_chars(w["text"])) for i, w in enumerate(wb)]
    ta = [x for x in ta if x[1]]
    tb = [x for x in tb if x[1]]
    if not ta or not tb:
        return []
    o = jiwer.process_words(" ".join(t for _, t in ta), " ".join(t for _, t in tb))
    pairs = []
    for ch in o.alignments[0]:
        if ch.type == "equal":
            for k in range(ch.ref_end_idx - ch.ref_start_idx):
                pairs.append((ta[ch.ref_start_idx + k][0], tb[ch.hyp_start_idx + k][0]))
    return pairs


def digit_usage(ref_c: str, hyp_c: str) -> dict:
    """참조의 아라비아 숫자 연속열마다 같은 자리 hyp가 숫자/한글/누락 중 무엇인지 센다."""
    runs = [(m.start(), m.end()) for m in re.finditer(r"[0-9]+", ref_c)]
    out = {"n": len(runs), "arabic": 0, "hangul": 0, "missing": 0, "other": 0, "examples": []}
    if not runs or not hyp_c:
        out["missing"] = len(runs)
        return out
    chunks = jiwer.process_characters(ref_c, hyp_c).alignments[0]
    for a, b in runs:
        seg = []
        for ch in chunks:
            if ch.type in ("equal", "substitute"):
                lo, hi = max(a, ch.ref_start_idx), min(b, ch.ref_end_idx)
                if lo < hi:
                    off = ch.hyp_start_idx - ch.ref_start_idx
                    seg.append(hyp_c[lo + off : hi + off])
            elif ch.type == "insert" and a <= ch.ref_start_idx <= b:
                seg.append(hyp_c[ch.hyp_start_idx : ch.hyp_end_idx])
        s = "".join(seg)
        if any(c.isdigit() for c in s):
            k = "arabic"
        elif any("가" <= c <= "힣" for c in s):
            k = "hangul"
        elif not s:
            k = "missing"
        else:
            k = "other"
        out[k] += 1
        if k == "hangul" and len(out["examples"]) < 8:
            out["examples"].append(f"{ref_c[a:b]}→{s}")
    return out


def ts_sanity(words, spans, calls=None, revived=None) -> dict:
    starts = [s for s, _ in spans]
    n = len(words)
    zero = sum(1 for w in words if w["e"] == w["s"])
    neg = sum(1 for w in words if w["e"] < w["s"])
    inv = sum(1 for p, q in zip(words, words[1:], strict=False) if q["s"] < p["s"])
    gt3 = sum(1 for w in words if w["e"] - w["s"] > 3000)
    outside = 0
    for w in words:
        i = bisect.bisect_right(starts, w["s"]) - 1
        if i < 0 or not (spans[i][0] <= w["s"] and w["e"] <= spans[i][1]):
            outside += 1
    r = {
        "n": len(words),
        "zero": zero,
        "neg": neg,
        "order_inv": inv,
        "gt3s": gt3,
        "outside_span": outside,
    }
    if calls:
        cst = sorted(c["start_ms"] for c in calls)
        on80 = 0
        rv = revived or set()
        grid_words = [w for w in words if (w["text"].strip(), w["s"], w["e"]) not in rv]
        r["n_grid_checked"] = len(grid_words)
        n = len(grid_words)
        for w in grid_words:
            i = bisect.bisect_right(cst, w["s"]) - 1
            if i < 0:
                continue
            m = (w["s"] - cst[i]) % 80
            on80 += m <= 1 or m >= 79
        r["start_on_80ms_grid"] = round(on80 / n, 4) if n else None
    return r


# ---------------------------------------------------------------- 녹음 단위
def analyze_rec(root: Path, ref_dir: Path, rec: str) -> dict:
    vad = json.loads((root / "vad" / f"{rec}.json").read_text())
    ref = parse_ref(ref_dir / f"{rec}.txt")
    runs = load_runs(root, rec)
    dur = vad["duration_ms"]
    spans = vad["spans"]
    blocks = ref["blocks"]
    ref_text = " ".join(b["text"] for b in blocks)
    ref_tok = norm_tokens(ref_text)
    ref_c = "".join(ref_tok)
    out = {"ref_check": ref["check"], "ref_chars": len(ref_c), "spans": span_stats(vad)}
    engines = list(runs)
    out["engines"] = engines

    # --- 전체 CER/WER
    acc = {}
    for e, r in runs.items():
        full = r["limit_spans"] == 0
        tok = norm_tokens(hyp_text(r["W"]))
        c = char_counts(ref_c, "".join(tok))
        cf = char_counts("".join(drop_fillers(ref_tok)), "".join(drop_fillers(tok)))
        wer = jiwer.wer(" ".join(ref_tok), " ".join(tok)) if tok else 1.0
        acc[e] = {
            **c,
            "cer": cer_of(c),
            "cer_nofill": cer_of(cf),
            "fill_counts": cf,
            "wer": wer,
            "hyp_chars": len("".join(tok)),
            "complete": full,
        }
    out["acc"] = acc

    # --- 엔진 간 상호 CER (앞 엔진을 기준으로)
    mutual = {}
    for i, a in enumerate(engines):
        for b in engines[i + 1 :]:
            ca = norm_chars(hyp_text(runs[a]["W"]))
            cb = norm_chars(hyp_text(runs[b]["W"]))
            mutual[f"{a}|{b}"] = cer_of(char_counts(ca, cb))
    out["mutual"] = mutual

    # --- 창 단위 CER
    wins = make_windows(blocks, dur)
    wrows = []
    for w in wins:
        rc = norm_chars(w["ref"])
        row = {"a": w["a"], "b": w["b"], "N": len(rc), "err": {}, "cer": {}, "hyp": {}}
        for e, r in runs.items():
            hc = norm_chars(hyp_text(words_in(r["W"], w["a"], w["b"])))
            c = char_counts(rc, hc)
            row["err"][e] = c["S"] + c["D"] + c["I"]
            row["cer"][e] = cer_of(c)
            row["hyp"][e] = hc
        if "turbo" in runs and "cohere-split" in runs:
            row["mutual_ts"] = cer_of(char_counts(row["hyp"]["turbo"], row["hyp"]["cohere-split"]))
        row["ref_excerpt"] = w["ref"][:60]
        wrows.append(row)
    for row in wrows:
        cs = [v for v in row["cer"].values() if v is not None]
        mt = row.get("mutual_ts")
        row["ref_suspect"] = bool(cs and min(cs) >= 0.25 and mt is not None and mt <= 0.10)
    out["windows"] = [
        {k: v for k, v in r.items() if k != "hyp"}
        | {"hyp_chars": {e: len(h) for e, h in r["hyp"].items()}}
        for r in wrows
    ]
    out["_wrows"] = wrows

    # --- span별 글자 수 (호출 유실 탐지)
    alloc = ref_alloc(blocks, dur)
    per_span = []
    for s, e in spans:
        row = {"s": s, "e": e, "dur": (e - s) / 1000, "ref": round(alloc(s, e), 1)}
        for en, r in runs.items():
            row[en] = len(norm_chars(hyp_text(words_in(r["W"], s, e))))
        per_span.append(row)
    out["per_span"] = per_span

    if "cohere-raw" in runs and "turbo" in runs:
        bad = []
        for row in per_span:
            t, c = row["turbo"], row["cohere-raw"]
            kind = None
            if c == 0 and t > 0:
                kind = "empty"
            elif t >= 20 and c < 0.5 * t:
                kind = "under"
            if kind:
                x = dict(row, kind=kind)
                if "cohere-split" in runs:
                    x["recovered"] = row["cohere-split"] >= SPLIT_RECOVERED * t
                bad.append(x)
        out["raw_failures"] = bad
        # 반대 방향(turbo가 비거나 과소) — 공정성 참고
        out["turbo_under_vs_raw"] = sum(
            1 for r in per_span if r["cohere-raw"] >= 20 and r["turbo"] < 0.5 * r["cohere-raw"]
        )

    # --- 30초 bin 단위 누락 (긴 span 안의 창 하나 유실은 span 단위 비교로는 안 보인다)
    bins = []
    for s0, e0 in spans:
        a = s0
        while a < e0:
            b = min(a + 30_000, e0)
            if b - a >= 10_000:
                row = {"a": a, "b": b, "ref": round(alloc(a, b), 1)}
                for en, r in runs.items():
                    row[en] = len(norm_chars(hyp_text(words_in(r["W"], a, b))))
                bins.append(row)
            a = b
    drops = {}
    for x, y in (
        ("cohere-raw", "turbo"),
        ("cohere-split", "turbo"),
        ("turbo", "cohere-split"),
        ("large", "cohere-split"),
    ):
        if x in runs and y in runs:
            hit = [r for r in bins if r[y] >= 30 and r[x] < 0.3 * r[y]]
            drops[f"{x}<{y}"] = {
                "n_bins": len(bins),
                "n": len(hit),
                "sec": round(sum(r["b"] - r["a"] for r in hit) / 1000),
                "missing_chars": sum(r[y] - r[x] for r in hit),
                "ref_chars": round(sum(r["ref"] for r in hit)),
                "examples": [{k: v for k, v in r.items()} for r in hit[:12]],
            }
    out["bin_drops"] = drops

    # --- Cohere 호출 통계·unaligned
    coh = {}
    for e in ("cohere-raw", "cohere-split", "cohere-split-8g"):
        if e not in runs or not runs[e].get("stats"):
            continue
        st = runs[e]["stats"]
        calls = st.get("calls", [])
        buckets = {}
        for c in calls:
            d = (c["end_ms"] - c["start_ms"]) / 1000
            k = (
                "<4"
                if d < 4
                else "4-15"
                if d < 15
                else "15-35"
                if d < 35
                else "35-60"
                if d < 60
                else ">=60"
            )
            bk = buckets.setdefault(
                k, {"calls": 0, "words": 0, "unaligned": 0, "fallback": 0, "lost": 0, "suspect": 0}
            )
            bk["calls"] += 1
            bk["words"] += c.get("n_words", 0)
            bk["unaligned"] += c.get("n_unaligned", 0)
            bk["fallback"] += c.get("n_fallback_words", 0)
            bk["lost"] += bool(c.get("lost"))
            bk["suspect"] += bool(c.get("suspect"))
        coh[e] = {
            "summary": {k: v for k, v in st.items() if k != "calls"},
            "n_calls": len(calls),
            "attempts_hist": _hist(c.get("attempts", 1) for c in calls),
            "n_suspect": sum(bool(c.get("suspect")) for c in calls),
            "n_lost_calls": sum(bool(c.get("lost")) for c in calls),
            "lost_calls": [c for c in calls if c.get("lost")],
            "sum_words": sum(c.get("n_words", 0) for c in calls),
            "sum_unaligned": sum(c.get("n_unaligned", 0) for c in calls),
            "sum_fallback": sum(c.get("n_fallback_words", 0) for c in calls),
            "by_dur": buckets,
            "unaligned_examples": [
                t for x in runs[e].get("revive_log", []) for t in x["unaligned"]
            ][:40],
            "fallback_chars": sum(x["unaligned_chars"] for x in runs[e].get("revive_log", [])),
            "n_calls_with_unaligned": len(runs[e].get("revive_log", [])),
            "all_unaligned_calls": sum(
                1
                for x in runs[e].get("revive_log", [])
                if not (len(x["revived"]) < c_words(calls, x))
            ),
            "suspect_reasons": _hist(c.get("suspect_reason") for c in calls if c.get("suspect")),
            "final_reasons": _hist(c.get("final_reason") for c in calls if c.get("lost")),
            "n_windows_hist": _hist(c.get("n_windows") for c in calls),
            "alignment_errors": sum(1 for c in calls if c.get("alignment_error")),
        }
    out["cohere"] = coh

    # --- split 경계 ±1초 창
    if "cohere-split" in runs and "cohere-raw" in runs and "turbo" in runs:
        calls = runs["cohere-split"]["stats"].get("calls", [])
        bad_spans = {(r["s"], r["e"]) for r in out.get("raw_failures", [])}
        sidx = [s for s, _ in spans]
        bounds = []
        for c in calls:
            b = c["end_ms"]
            i = bisect.bisect_right(sidx, b) - 1
            if i >= 0 and spans[i][0] < b < spans[i][1] - 50 and tuple(spans[i]) not in bad_spans:
                bounds.append(b)
        bounds = sorted(set(bounds))
        tot = {"split": [0, 0], "raw": [0, 0]}  # [errors, turbo chars]
        for b in bounds:
            tc = norm_chars(hyp_text(words_in(runs["turbo"]["W"], b - 1000, b + 1000)))
            for k, en in (("split", "cohere-split"), ("raw", "cohere-raw")):
                hc = norm_chars(hyp_text(words_in(runs[en]["W"], b - 1000, b + 1000)))
                c = char_counts(tc, hc)
                tot[k][0] += c["S"] + c["D"] + c["I"]
                tot[k][1] += c["N"]
        out["split_boundaries"] = {
            "n": len(bounds),
            "vs_turbo_split": tot["split"][0] / tot["split"][1] if tot["split"][1] else None,
            "vs_turbo_raw": tot["raw"][0] / tot["raw"][1] if tot["raw"][1] else None,
            "turbo_chars": tot["split"][1],
        }

    # --- 타임스탬프 건전성 + turbo 대비 시각 차이
    ts = {}
    for e, r in runs.items():
        calls = (r.get("stats") or {}).get("calls")
        rv = {(t.strip(), a, b) for x in r.get("revive_log", []) for t, a, b in x["revived"]}
        ts[e] = ts_sanity(r["W"], spans, calls, rv)
        if rv:
            ts[e]["n_revived_in_output"] = sum(
                1 for w in r["W"] if (w["text"].strip(), w["s"], w["e"]) in rv
            )
        if e != "turbo" and "turbo" in runs:
            pairs = align_words(runs["turbo"]["W"], r["W"])
            ds = [r["W"][j]["s"] - runs["turbo"]["W"][i]["s"] for i, j in pairs]
            if ds:
                ad = sorted(abs(x) for x in ds)
                ts[e]["vs_turbo"] = {
                    "pairs": len(ds),
                    "mean_ms": round(statistics.fmean(ds)),
                    "median_ms": round(statistics.median(ds)),
                    "abs_p90_ms": ad[int(0.9 * len(ad))],
                    "abs_max_ms": ad[-1],
                }
    out["timestamps"] = ts

    # --- 숫자 표기
    out["digits"] = {e: digit_usage(ref_c, norm_chars(hyp_text(r["W"]))) for e, r in runs.items()}
    out["digits_total"] = {"ref": sum(c.isdigit() for c in ref_c)} | {
        e: sum(c.isdigit() for c in norm_chars(hyp_text(r["W"]))) for e, r in runs.items()
    }

    # --- 4초 미만 span
    short = [r for r in per_span if r["dur"] < SHORT_S]
    sh = {"n": len(short), "ref_alloc_chars": round(sum(r["ref"] for r in short))}
    for e in runs:
        sh[e] = {"chars": sum(r[e] for r in short), "empty": sum(1 for r in short if r[e] == 0)}
    if "turbo" in runs and "cohere-split" in runs:
        for lab, rows in (("lt4", short), ("ge4", [r for r in per_span if r["dur"] >= SHORT_S])):
            tc = "".join(
                norm_chars(hyp_text(words_in(runs["turbo"]["W"], r["s"], r["e"]))) for r in rows
            )
            cc = "".join(
                norm_chars(hyp_text(words_in(runs["cohere-split"]["W"], r["s"], r["e"])))
                for r in rows
            )
            sh[f"mutual_turbo_split_{lab}"] = cer_of(char_counts(tc, cc))
    out["short"] = sh

    # --- 속도·메모리
    out["perf"] = {
        e: {
            **r["timing"],
            "peak_mlx_gb": round(r["peak_mlx_bytes"] / 1e9, 2),
            "max_rss_gb": round(r["max_rss_bytes"] / 1e9, 2),
        }
        for e, r in runs.items()
    }
    return out


def _hist(it):
    h = {}
    for x in it:
        h[str(x)] = h.get(str(x), 0) + 1
    return h


def c_words(calls, x):
    """revive_log 항목 x와 같은 호출의 n_words."""
    for c in calls:
        if c["start_ms"] == x["start_ms"] and c["end_ms"] == x["end_ms"]:
            return c["n_words"]
    return 10**9


# ---------------------------------------------------------------- 리포트
def fmt_rec_table(res, engines):
    rows = [
        "| 녹음 | 엔진 | CER | 대체 S | 누락 D | 추가 I | 참조 글자 | 군말 제거 CER | WER | RTF(전사) | RTF(로드 포함) | MLX 피크 | RSS 피크 |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        for e in engines:
            if e not in r["acc"]:
                continue
            a, p = r["acc"][e], r["perf"][e]
            flag = "" if a["complete"] else " (부분)"
            rows.append(
                f"| {rec} | {e}{flag} | {pct(a['cer'])} | {a['S']} | {a['D']} | {a['I']} | {a['N']} | "
                f"{pct(a['cer_nofill'])} | {pct(a['wer'], 1)} | {p['rtf_transcribe']:.4f} | {p['rtf_total']:.4f} | "
                f"{p['peak_mlx_gb']} GB | {p['max_rss_gb']} GB |"
            )
    return "\n".join(rows)


def corpus(res, engines):
    """모든 녹음에 결과가 있는 엔진만 코퍼스 합산."""
    out = {}
    for e in engines:
        if not all(e in r["acc"] and r["acc"][e]["complete"] for r in res.values()):
            continue
        t = {"S": 0, "D": 0, "I": 0, "N": 0}
        tf = {"S": 0, "D": 0, "I": 0, "N": 0}
        for r in res.values():
            for k in t:
                t[k] += r["acc"][e][k]
                tf[k] += r["acc"][e]["fill_counts"][k]
        out[e] = {**t, "cer": cer_of(t), "cer_nofill": cer_of(tf)}
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--ref-dir", required=True)
    ap.add_argument("--recs", default="rec1,rec2,rec3,rec4,rec5")
    args = ap.parse_args()
    root, ref_dir = Path(args.root), Path(args.ref_dir)
    recs = [r for r in args.recs.split(",") if (root / "vad" / f"{r}.json").is_file()]
    res = {rec: analyze_rec(root, ref_dir, rec) for rec in recs}
    engines = [e for e in ENGINE_ORDER if any(e in r["acc"] for r in res.values())]

    L = ["# Cohere 도입 테스트 — 본 벤치 리포트", ""]
    L += [
        "참조 = 클로바노트 기계 전사(정답 아님). CER = NFKC·소문자·기호/공백 제거 후 문자 단위.",
        "",
    ]

    L += [
        "## 참조 파서 검증",
        "",
        "| 녹음 | 블록 | 헤더 줄 | 본문 글자 | 블록 글자 | 고아 줄 | 시각 단조 | ok |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        c = r["ref_check"]
        L.append(
            f"| {rec} | {c['n_blocks']} | {c['n_header_lines']} | {c['body_chars']} | {c['block_chars']} | {c['orphan_lines']} | {c['monotonic']} | {c['ok']} |"
        )

    L += ["", "## 녹음별 정확도·속도·메모리", "", fmt_rec_table(res, engines)]

    cp = corpus(res, engines)
    L += [
        "",
        "## 코퍼스 합계 (모든 녹음이 있는 엔진만)",
        "",
        "| 엔진 | CER | S | D | I | 참조 글자 | 군말 제거 CER |",
        "|---|---|---|---|---|---|---|",
    ]
    for e, c in cp.items():
        L.append(
            f"| {e} | {pct(c['cer'])} | {c['S']} | {c['D']} | {c['I']} | {c['N']} | {pct(c['cer_nofill'])} |"
        )

    # 순위 일관성
    L += ["", "## (7) 참조의 한계 — 녹음별 순위, 상호 CER, 부트스트랩", ""]
    L.append("| 녹음 | CER 순위(좋은 순) |")
    L.append("|---|---|")
    for rec, r in res.items():
        order = sorted(
            (e for e in r["acc"] if r["acc"][e]["complete"]), key=lambda e: r["acc"][e]["cer"]
        )
        L.append(f"| {rec} | " + " < ".join(f"{e} {pct(r['acc'][e]['cer'])}" for e in order) + " |")
    L += [
        "",
        "엔진 간 상호 CER (왼쪽을 기준으로 오른쪽을 채점)",
        "",
        "| 녹음 | 쌍 | 상호 CER |",
        "|---|---|---|",
    ]
    for rec, r in res.items():
        for k, v in r["mutual"].items():
            L.append(f"| {rec} | {k.replace('|', ' → ')} | {pct(v)} |")

    pairs = [
        (a, b)
        for a, b in [
            ("cohere-split", "turbo"),
            ("cohere-raw", "turbo"),
            ("cohere-split", "cohere-raw"),
            ("large", "turbo"),
            ("cohere-split", "large"),
        ]
    ]
    boot = {}
    L += [
        "",
        f"창(참조 블록을 ≥{int(WIN_MIN_S)}초로 묶음) 부트스트랩 2000회: CER(a)−CER(b) 95% 구간, a가 나을 확률",
        "",
        "| 범위 | a | b | 창 수 | 창 합산 CER a | 창 합산 CER b | 차이 95% 구간 | P(a<b) |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for a, b in pairs:
        scopes = [(rec, r["_wrows"]) for rec, r in res.items()]
        pooled = [w for rec, r in res.items() for w in r["_wrows"]]
        scopes.append(("전체", pooled))
        for name, rows in scopes:
            rows = [w for w in rows if a in w["err"] and b in w["err"]]
            if not rows or (
                name == "전체" and not all(a in r["acc"] and b in r["acc"] for r in res.values())
            ):
                continue
            n = sum(w["N"] for w in rows)
            bs = bootstrap(rows, a, b)
            boot[f"{name}:{a}|{b}"] = bs
            ca = sum(w["err"][a] for w in rows) / n
            cb = sum(w["err"][b] for w in rows) / n
            L.append(
                f"| {name} | {a} | {b} | {len(rows)} | {pct(ca)} | {pct(cb)} | [{100 * bs['lo']:+.2f}, {100 * bs['hi']:+.2f}]%p | {bs['p_a_better']:.3f} |"
            )

    # 큰 차이 창
    L += [
        "",
        "엔진 간 창 CER 차이가 큰 창 (상위 15). `참조?` = 모든 엔진이 참조와 ≥25% 어긋나는데 turbo↔cohere-split은 ≤10% — 참조 오류 의심",
        "",
        "| 녹음 | 창 | 참조 글자 | "
        + " | ".join(engines)
        + " | turbo↔split | 참조? | 참조 앞부분 |",
        "|---|---|---|" + "---|" * len(engines) + "---|---|---|",
    ]
    allw = []
    for rec, r in res.items():
        for w in r["_wrows"]:
            cs = [v for v in w["cer"].values() if v is not None]
            if len(cs) >= 2:
                allw.append((max(cs) - min(cs), rec, w))
    for _, rec, w in sorted(allw, key=lambda x: -x[0])[:15]:
        L.append(
            f"| {rec} | {_mmss(w['a'])}–{_mmss(w['b'])} | {w['N']} | "
            + " | ".join(pct(w["cer"].get(e), 1) for e in engines)
            + f" | {pct(w.get('mutual_ts'), 1)} | {'예' if w['ref_suspect'] else ''} | {w['ref_excerpt'][:30]} |"
        )
    nsus = sum(1 for r in res.values() for w in r["_wrows"] if w["ref_suspect"])
    L.append(
        f"\n참조 오류 의심 창: {nsus}개 / 전체 {sum(len(r['_wrows']) for r in res.values())}개"
    )

    # (2) span
    L += [
        "",
        "## (2) 긴 span과 호출 유실",
        "",
        "prepare_stt_spans 후 span 길이 분포",
        "",
        "| 녹음 | VAD span | prepare 후 | 발화 합 | 최대 | p50 | p90 | >35초 개수 | >35초 합 | >35초 비중 | VAD 원본 최대 |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        s = r["spans"]
        L.append(
            f"| {rec} | {s['n_vad']} | {s['n_spans']} | {s['speech_s']}s | {s['max_s']}s | {s['p50_s']}s | {s['p90_s']}s | {s['n_gt35']} | {s['gt35_s']}s | {100 * s['gt35_share']:.1f}% | {s['vad_max_s']}s |"
        )

    if any("raw_failures" in r for r in res.values()):
        L += [
            "",
            "cohere-raw에서 비거나(empty) 과소(under: turbo의 50% 미만, turbo ≥20자) 출력인 span 전부",
            "",
            "| 녹음 | span | 길이 | 참조≈ | turbo | raw | split | 종류 | 복구 |",
            "|---|---|---|---|---|---|---|---|---|",
        ]
        for rec, r in res.items():
            for x in r.get("raw_failures", []):
                L.append(
                    f"| {rec} | {_mmss(x['s'])}–{_mmss(x['e'])} | {x['dur']:.1f}s | {x['ref']:.0f} | {x['turbo']} | {x['cohere-raw']} | {x.get('cohere-split', '–')} | {x['kind']} | {x.get('recovered', '–')} |"
                )
        L.append("")
        for rec, r in res.items():
            if "raw_failures" in r:
                fl = r["raw_failures"]
                L.append(
                    f"- {rec}: raw 실패 {len(fl)}개 (empty {sum(x['kind'] == 'empty' for x in fl)}, under {sum(x['kind'] == 'under' for x in fl)}), "
                    f"그 구간 길이 합 {sum(x['dur'] for x in fl):.0f}s, split 복구 {sum(1 for x in fl if x.get('recovered'))}개; "
                    f"반대로 turbo가 raw의 50% 미만인 span {r['turbo_under_vs_raw']}개"
                )

    L += [
        "",
        "30초 bin 단위 누락: x가 y의 30% 미만(y ≥30자)인 bin — 긴 span 안 창 하나 유실까지 잡는다",
        "",
        "| 녹음 | x<y | bin 수 | 해당 bin | 시간 | y−x 글자 | 그 bin의 참조≈글자 | 예 (시각: 참조≈/turbo/raw/split) |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        for k, d in r.get("bin_drops", {}).items():
            ex = "; ".join(
                f"{_mmss(x['a'])} {x['ref']:.0f}/{x.get('turbo', '–')}/{x.get('cohere-raw', '–')}/{x.get('cohere-split', '–')}"
                for x in d["examples"][:5]
            )
            L.append(
                f"| {rec} | {k} | {d['n_bins']} | {d['n']} | {d['sec']}s | {d['missing_chars']} | {d['ref_chars']} | {ex} |"
            )

    if any(r.get("cohere") for r in res.values()):
        L += [
            "",
            "Cohere 호출 통계 (대체 글자 = 정렬 실패로 대체 처리가 되살린 글자 — 대체 처리가 없으면 조용히 빠졌을 양)",
            "",
            "| 녹음 | 설정 | 호출 | 분할 원본 | 재시도 | 의심 | 끝내 유실 | 시도 분포 | 의심 사유 | 유실 사유 | 단어 | unaligned | unaligned 비율 | 대체 단어 | 대체 글자 | unaligned 있는 호출 | 전부 unaligned 호출 | 정렬 오류 |",
            "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
        ]
        for rec, r in res.items():
            for e, c in r["cohere"].items():
                sm = c["summary"]
                ua = c["sum_unaligned"]
                L.append(
                    f"| {rec} | {e} | {c['n_calls']} | {sm.get('n_split_from', '–')} | {sm.get('n_retried', '–')} | {c['n_suspect']} | {c['n_lost_calls']} | {c['attempts_hist']} | {c['suspect_reasons']} | {c['final_reasons']} | {c['sum_words']} | {ua} | {pct(ua / c['sum_words'] if c['sum_words'] else None)} | {c['sum_fallback']} | {c['fallback_chars']} | {c['n_calls_with_unaligned']} | {c['all_unaligned_calls']} | {c['alignment_errors']} |"
                )
        L += [
            "",
            "unaligned 비율 × 호출 길이",
            "",
            "| 설정 | 길이 | 호출 | 단어 | unaligned | 비율 | 대체 | 의심 | 유실 |",
            "|---|---|---|---|---|---|---|---|---|",
        ]
        for e in ("cohere-raw", "cohere-split", "cohere-split-8g"):
            agg = {}
            for r in res.values():
                for k, v in r["cohere"].get(e, {}).get("by_dur", {}).items():
                    a = agg.setdefault(k, dict.fromkeys(v, 0))
                    for kk, vv in v.items():
                        a[kk] += vv
            for k in ("<4", "4-15", "15-35", "35-60", ">=60"):
                if k in agg:
                    v = agg[k]
                    L.append(
                        f"| {e} | {k}s | {v['calls']} | {v['words']} | {v['unaligned']} | {pct(v['unaligned'] / v['words'] if v['words'] else None)} | {v['fallback']} | {v['suspect']} | {v['lost']} |"
                    )
        for rec, r in res.items():
            for e, c in r["cohere"].items():
                if c["unaligned_examples"]:
                    L.append(f"- {rec} {e} unaligned 예: {', '.join(c['unaligned_examples'][:15])}")

    if any("split_boundaries" in r for r in res.values()):
        L += [
            "",
            "split 경계 ±1초 창: turbo를 기준으로 본 불일치율 (raw 실패 span 제외)",
            "",
            "| 녹음 | 경계 수 | turbo 글자 | split | raw |",
            "|---|---|---|---|---|",
        ]
        for rec, r in res.items():
            b = r.get("split_boundaries")
            if b:
                L.append(
                    f"| {rec} | {b['n']} | {b['turbo_chars']} | {pct(b['vs_turbo_split'])} | {pct(b['vs_turbo_raw'])} |"
                )

    # 타임스탬프
    L += [
        "",
        "## 타임스탬프 건전성",
        "",
        "| 녹음 | 엔진 | 단어 | 길이0 | 음수 | 순서역전 | >3초 | span 밖 | 80ms 격자 | turbo 대비 쌍 | 평균 | 중앙 | |Δ| p90 | |Δ| 최대 |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        for e in engines:
            t = r["timestamps"].get(e)
            if not t:
                continue
            v = t.get("vs_turbo", {})
            L.append(
                f"| {rec} | {e} | {t['n']} | {t['zero']} | {t['neg']} | {t['order_inv']} | {t['gt3s']} | {t['outside_span']} | {t.get('start_on_80ms_grid', '–')} | {v.get('pairs', '–')} | {v.get('mean_ms', '–')} | {v.get('median_ms', '–')} | {v.get('abs_p90_ms', '–')} | {v.get('abs_max_ms', '–')} |"
            )

    # 숫자
    L += [
        "",
        "## 숫자 표기 — 참조의 아라비아 숫자 연속열 자리에서 각 엔진의 표기",
        "",
        "| 녹음 | 엔진 | 숫자열 | 아라비아 | 한글 | 누락 | 기타 | 출력 숫자 글자 총계(참조) | 한글 예 |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for rec, r in res.items():
        for e in engines:
            d = r["digits"].get(e)
            if d:
                L.append(
                    f"| {rec} | {e} | {d['n']} | {d['arabic']} | {d['hangul']} | {d['missing']} | {d['other']} | {r['digits_total'][e]} ({r['digits_total']['ref']}) | {', '.join(d['examples'][:4])} |"
                )

    # 짧은 span
    L += [
        "",
        "## 4초 미만 span",
        "",
        "| 녹음 | 개수 | 비중(개수) | 비중(시간) | 참조≈글자 | "
        + " | ".join(f"{e} 글자/빈" for e in engines)
        + " | turbo↔split <4s | turbo↔split ≥4s |",
        "|---|---|---|---|---|" + "---|" * len(engines) + "---|---|",
    ]
    for rec, r in res.items():
        s, sp = r["short"], r["spans"]
        L.append(
            f"| {rec} | {s['n']} | {100 * sp['lt4_share_n']:.1f}% | {100 * sp['lt4_share_s']:.2f}% | {s['ref_alloc_chars']} | "
            + " | ".join(f"{s[e]['chars']}/{s[e]['empty']}" if e in s else "–" for e in engines)
            + f" | {pct(s.get('mutual_turbo_split_lt4'))} | {pct(s.get('mutual_turbo_split_ge4'))} |"
        )

    (root / "report.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    summ = {
        rec: {k: v for k, v in r.items() if not k.startswith("_") and k != "per_span"}
        for rec, r in res.items()
    }
    (root / "summary.json").write_text(
        json.dumps(
            {"recs": summ, "corpus": cp, "bootstrap": boot},
            ensure_ascii=False,
            indent=1,
            default=str,
        ),
        encoding="utf-8",
    )
    print("\n".join(L))
    return 0


def _mmss(ms):
    s = int(ms // 1000)
    return f"{s // 60}:{s % 60:02d}"


if __name__ == "__main__":
    raise SystemExit(main())
