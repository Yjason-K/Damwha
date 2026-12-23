"""bench_cohere_fullpath.py 결과 두 개(turbo·cohere, 같은 녹음)를 비교한다 — 화자 귀속·요약.

    uv run --with edlib python -I scripts/bench_cohere_fullpath_compare.py \
        --turbo <dir> --cohere <dir> --ref <recN.txt> --out <report.json> [--md <summary.md>]

참조(클로바노트)는 기계 전사·기계 화자 라벨이다 — 정답이 아니라 엔진 간 비교의 공통 잣대다.
채점 함수는 eval_speaker_attribution.py의 것을 그대로 쓴다(글자 정렬 + 헝가리안 라벨 매핑).
"""

import argparse
import bisect
import json
import re
import statistics
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_speaker_attribution import _chars, _matched_chars, parse_clova, score

NEAR_CHANGE_MS = 1000


def _load(d: Path):
    r = json.loads((d / "result.json").read_text())
    c = json.loads((d / "capture.json").read_text())
    return r, c


def _ok_utts(r):
    return [u for u in r["utterances"] if u["status"] == "ok" and u["text"]]


def _word_stream(r, c):
    """캡처한 단어마다 (글자들, 시각, 화자). 화자는 그 단어를 담은 발화(시각 포함)의 diar_label."""
    utts = _ok_utts(r)
    starts = [u["start_ms"] for u in utts]
    words = c["transcriber.transcribe"][0]["words"]
    chars, times, spk = [], [], []
    for text, s, e, _ in words:
        mid = (s + e) // 2
        i = bisect.bisect_right(starts, mid) - 1
        label = None
        if 0 <= i < len(utts) and utts[i]["start_ms"] <= mid <= utts[i]["end_ms"]:
            label = utts[i]["diar_label"]
        for ch in _chars(text):
            chars.append(ch)
            times.append((s, e))
            spk.append(label)
    return chars, times, spk


def _overlap_regions(c):
    segs = c["diarizer.diarize"][0]["segments"]
    ev = []
    for label, s, e in segs:
        ev += [(s, 1, label), (e, -1, label)]
    ev.sort(key=lambda x: (x[0], x[1]))
    active: Counter = Counter()
    regions, open_at = [], None
    for t, d, label in ev:
        active[label] += d
        n = sum(1 for v in active.values() if v > 0)
        if n >= 2 and open_at is None:
            open_at = t
        elif n < 2 and open_at is not None:
            if t > open_at:
                regions.append((open_at, t))
            open_at = None
    return regions


def _change_points(c):
    segs = sorted(c["diarizer.diarize"][0]["segments"], key=lambda x: x[1])
    return [b[1] for a, b in zip(segs, segs[1:], strict=False) if a[0] != b[0]]


def _in_regions(t, regions, starts):
    i = bisect.bisect_right(starts, t) - 1
    return 0 <= i and regions[i][0] <= t < regions[i][1]


def _near(t, points, ms):
    i = bisect.bisect_left(points, t)
    return any(0 <= j < len(points) and abs(points[j] - t) <= ms for j in (i - 1, i))


def utt_stats(r):
    utts = _ok_utts(r)
    durs = [(u["end_ms"] - u["start_ms"]) / 1000 for u in utts]
    changes = sum(
        1 for a, b in zip(utts, utts[1:], strict=False) if a["diar_label"] != b["diar_label"]
    )
    st = Counter(u["status"] for u in r["utterances"])
    return {
        "utterances_ok": len(utts),
        "utterances_all": len(r["utterances"]),
        "status_counts": dict(st),
        "mean_dur_s": round(statistics.mean(durs), 2) if durs else None,
        "median_dur_s": round(statistics.median(durs), 2) if durs else None,
        "mean_chars": round(statistics.mean(len(_chars(u["text"])) for u in utts), 1)
        if utts
        else None,
        "speaker_changes": changes,
        "speakers": len({u["diar_label"] for u in utts}),
        "clusters": len(r["clusters"]),
    }


def cross_engine(rt, ct, rc, cc):
    """같은 글자에 대한 turbo↔cohere 화자 라벨 일치율. cohere 글자열을 기준으로 정렬."""
    from scipy.optimize import linear_sum_assignment

    t_chars, t_times, t_spk = _word_stream(rt, ct)
    c_chars, c_times, c_spk = _word_stream(rc, cc)
    matched = _matched_chars(t_chars, c_chars)  # cohere idx → turbo idx
    pairs = [(ci, ti) for ci, ti in matched.items() if t_spk[ti] and c_spk[ci]]
    tl = sorted({t_spk[ti] for _, ti in pairs})
    cl = sorted({c_spk[ci] for ci, _ in pairs})
    m = [[0] * len(cl) for _ in tl]
    for ci, ti in pairs:
        m[tl.index(t_spk[ti])][cl.index(c_spk[ci])] += 1
    rows, cols = linear_sum_assignment([[-x for x in row] for row in m])
    mapping = {tl[a]: cl[b] for a, b in zip(rows, cols, strict=True)}

    regions = _overlap_regions(ct)  # pyannote는 두 실행에서 같은 입력 — turbo 쪽 구간을 쓴다
    rstarts = [a for a, _ in regions]
    cps = _change_points(ct)
    buckets = {
        "all": [0, 0],
        "overlap": [0, 0],
        "non_overlap": [0, 0],
        "near_change": [0, 0],
        "far_from_change": [0, 0],
    }
    deltas = []
    for ci, ti in pairs:
        agree = mapping.get(t_spk[ti]) == c_spk[ci]
        mid = sum(t_times[ti]) // 2
        keys = ["all", "overlap" if _in_regions(mid, regions, rstarts) else "non_overlap"]
        keys.append("near_change" if _near(mid, cps, NEAR_CHANGE_MS) else "far_from_change")
        for k in keys:
            buckets[k][0] += agree
            buckets[k][1] += 1
        deltas.append(c_times[ci][0] - t_times[ti][0])
    deltas.sort()
    q = lambda p: deltas[int(p * (len(deltas) - 1))] if deltas else None  # noqa: E731
    return {
        "matched_chars": len(matched),
        "cohere_chars": len(c_chars),
        "turbo_chars": len(t_chars),
        "label_mapping": mapping,
        "agreement": {
            k: {"rate": round(a / n, 4) if n else None, "n": n} for k, (a, n) in buckets.items()
        },
        "word_start_delta_ms_cohere_minus_turbo": {
            "p10": q(0.1),
            "median": q(0.5),
            "p90": q(0.9),
            "mean": round(statistics.mean(deltas), 1) if deltas else None,
        },
        "overlap_regions": len(regions),
        "overlap_total_s": round(sum(b - a for a, b in regions) / 1000, 1),
        "diar_change_points": len(cps),
    }


def ref_by_region(r, c, ref_turns):
    """참조 대비 화자 일치를 pyannote 겹침/비겹침, 화자 전환 근처/먼 곳으로 나눈다."""
    from scipy.optimize import linear_sum_assignment

    h_chars, h_times, h_spk = _word_stream(r, c)
    ref_chars, ref_spk = [], []
    for spk, _, text in ref_turns:
        cs = _chars(text)
        ref_chars += cs
        ref_spk += [spk] * len(cs)
    matched = {ri: hi for ri, hi in _matched_chars(h_chars, ref_chars).items() if h_spk[hi]}
    hl = sorted({h_spk[h] for h in matched.values()})
    rl = sorted(set(ref_spk))
    m = [[0] * len(rl) for _ in hl]
    for ri, hi in matched.items():
        m[hl.index(h_spk[hi])][rl.index(ref_spk[ri])] += 1
    rows, cols = linear_sum_assignment([[-x for x in row] for row in m])
    mapping = {hl[a]: rl[b] for a, b in zip(rows, cols, strict=True)}
    regions = _overlap_regions(c)
    rstarts = [a for a, _ in regions]
    cps = _change_points(c)
    b = {k: [0, 0] for k in ("all", "overlap", "non_overlap", "near_change", "far_from_change")}
    for ri, hi in matched.items():
        ok = mapping.get(h_spk[hi]) == ref_spk[ri]
        mid = sum(h_times[hi]) // 2
        for k in (
            "all",
            "overlap" if _in_regions(mid, regions, rstarts) else "non_overlap",
            "near_change" if _near(mid, cps, NEAR_CHANGE_MS) else "far_from_change",
        ):
            b[k][0] += ok
            b[k][1] += 1
    return {k: {"rate": round(a / n, 4) if n else None, "n": n} for k, (a, n) in b.items()}


# 한글로 푼 수: 고유어 수사 + 단위 명사(오탐을 줄이려고 단위가 붙은 것만), 한자어 수 + 단위.
_KO_NUM = re.compile(
    r"(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|스물|서른|마흔|쉰)\s?"
    r"(?:명|개|시|살|번|가지|시간|달|권|장|마리|군데|차례|해)(?![가-힣]{2})"
    r"|(?:[일이삼사오육칠팔구십백천만]{2,})\s?(?:년|월|일|원|퍼센트|프로|분|초|회|층|위|세|등)"
)
_DIGIT = re.compile(r"\d+")


def number_style(texts):
    blob = "\n".join(texts)
    return {
        "digit_tokens": len(_DIGIT.findall(blob)),
        "korean_number_exprs": len(_KO_NUM.findall(blob)),
        "korean_number_samples": _KO_NUM.findall(blob)[:15],
    }


def _summary_text(r):
    s = (r.get("summary") or [{}])[0] if r.get("summary") else {}
    return s


def summary_stats(r):
    s = _summary_text(r)
    topics = s.get("topics") or []
    segs = s.get("segments") or []
    bullets = [b for seg in segs for b in seg.get("bullets", [])]
    texts = [t if isinstance(t, str) else json.dumps(t, ensure_ascii=False) for t in topics]
    texts += [seg.get("title", "") for seg in segs] + bullets
    return {
        "status": s.get("status"),
        "error": s.get("error"),
        "topics": len(topics),
        "segments": len(segs),
        "bullets": len(bullets),
        "chars": len("".join(str(t) for t in topics))
        + sum(len(seg.get("title", "")) for seg in segs)
        + sum(len(x) for x in bullets),
        "numbers": number_style(texts),
        "suggested_tags": s.get("suggested_tags"),
        "lens_items": len(r["lens_items"]),
        "lens_by_kind": dict(Counter(x["kind"] for x in r["lens_items"])),
        "lens_runs": [{k: x.get(k) for k in ("status", "error")} for x in r["lens_runs"]],
    }


def _fmt_summary(r):
    s = _summary_text(r)
    out = []
    for t in s.get("topics") or []:
        out.append(f"- 주제: {t if isinstance(t, str) else json.dumps(t, ensure_ascii=False)}")
    for seg in s.get("segments") or []:
        out.append(f"\n### {seg.get('title')}  ({seg.get('start_ms')}–{seg.get('end_ms')} ms)")
        out += [f"- {b}" for b in seg.get("bullets", [])]
    out.append("\n#### 렌즈")
    out += [f"- [{x['kind']}] {x['text']}" for x in r["lens_items"]]
    return "\n".join(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--turbo")
    ap.add_argument("--cohere")
    ap.add_argument(
        "--run",
        action="append",
        default=[],
        help="name=dir, 여러 번. 첫 run이 cross 비교의 기준이다(--turbo/--cohere 대신)",
    )
    ap.add_argument("--ref", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--md")
    a = ap.parse_args()
    ref_turns = parse_clova(Path(a.ref))
    runs = {}
    if a.turbo:
        runs["turbo"] = _load(Path(a.turbo))
    if a.cohere:
        runs["cohere"] = _load(Path(a.cohere))
    for spec in a.run:
        name, d = spec.split("=", 1)
        runs[name] = _load(Path(d))
    rep = {"ref_turns": len(ref_turns), "ref_speakers": len({t[0] for t in ref_turns})}
    for name, (r, c) in runs.items():
        sc = score([(u["diar_label"], u["text"]) for u in _ok_utts(r)], ref_turns)
        sc.pop("leaks")
        rep[name] = {
            "utt": utt_stats(r),
            "ref_score": {k: round(v, 4) if isinstance(v, float) else v for k, v in sc.items()},
            "ref_by_region": ref_by_region(r, c, ref_turns),
            "summary": summary_stats(r),
            "transcript_numbers": number_style([u["text"] for u in _ok_utts(r)]),
        }
    names = list(runs)
    if len(names) >= 2:
        base = names[0]
        rt, ct = runs[base]
        rep["cross"] = {}
        for other in names[1:]:
            rc, cc = runs[other]
            rep["cross"][f"{base}~{other}"] = cross_engine(rt, ct, rc, cc)
        if len(names) == 2:
            rep["cross"] = rep["cross"][f"{base}~{names[1]}"]
    Path(a.out).write_text(json.dumps(rep, ensure_ascii=False, indent=1))
    if a.md:
        parts = []
        for name, (r, _) in runs.items():
            parts.append(f"## {name}\n\n{_fmt_summary(r)}\n")
        Path(a.md).write_text("\n".join(parts))
    print(json.dumps(rep, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
