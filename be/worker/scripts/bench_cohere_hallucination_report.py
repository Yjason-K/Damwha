"""bench_cohere_hallucination.py 결과 집계 — 마크다운 표를 stdout과 <out>/report.md로.

Usage: uv run python -I scripts/bench_cohere_hallucination_report.py --out $B/out/halluc
NOT a CI test.
"""

import argparse
import difflib
import json
import re
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from damwha_worker.pipeline.stt_stock_phrases import _NOISE, _STOCK_RUN, STOCK_PHRASES

NONSPEECH = ("esc50", "synth", "rec_gap")


def norm(t: str) -> str:
    return _NOISE.sub("", t or "")


def load_runs(out: Path) -> dict[str, dict[str, dict]]:
    runs = {}
    for p in sorted((out / "runs").glob("*.jsonl")):
        runs[p.stem] = {}
        for line in p.read_text().splitlines():
            if line.strip():
                r = json.loads(line)
                runs[p.stem][r["id"]] = r
    return runs


def views(runs: dict) -> dict[str, dict[str, str]]:
    """열 이름 → {clip id → 출력 텍스트}."""
    v = {}
    for mode in ("forced", "vad"):
        w = runs.get(f"whisper-large-v3-turbo__{mode}")
        if w:
            v[f"W-raw/{mode}"] = {k: r["raw_text"] for k, r in w.items()}
            v[f"W-filt/{mode}"] = {k: r["kept_text"] for k, r in w.items()}
        for tag in ("", "-nano"):
            for lang in ("ko", "auto"):
                c = runs.get(f"cohere{tag}-{lang}__{mode}")
                if c:
                    v[f"C{tag}-{lang}/{mode}"] = {k: r["kept_text"] for k, r in c.items()}
    return v


def words_of(runs: dict, col: str, cid: str) -> list[tuple[str, int, int]]:
    eng, mode = col.split("/")
    if eng.startswith("W-"):
        r = runs[f"whisper-large-v3-turbo__{mode}"].get(cid)
        if not r:
            return []
        out = []
        for call in r["calls"]:
            for s in call["segments"]:
                if eng == "W-filt" and s["stock_dropped"]:
                    continue
                out += [(w[0], w[1], w[2]) for w in s["words"]]
        return out
    r = runs[f"cohere{eng[1:]}__{mode}"].get(cid)
    return [tuple(w) for w in r["words"]] if r else []


def auroc(pos: list[float], neg: list[float]) -> float | None:
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def catch_at_keep(pos: list[float], neg: list[float], keep: float, higher_is_halluc: bool):
    """진짜 발화(neg)를 keep 비율 이상 살리는 임계값에서 잡히는 환각(pos) 비율."""
    if not pos or not neg:
        return None, None
    import math

    sgn = 1 if higher_is_halluc else -1
    ns = sorted(sgn * x for x in neg)
    thr = ns[max(0, math.ceil(keep * len(ns)) - 1)]
    caught = sum(sgn * p > thr for p in pos) / len(pos)
    return caught, sgn * thr


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out).expanduser()
    clips = {c["id"]: c for c in json.loads((out / "manifest.json").read_text())["clips"]}
    runs = load_runs(out)
    V = views(runs)
    cols = [c for c in V]
    L: list[str] = []
    p = L.append

    def cell(col, ids):
        got = [V[col][i] for i in ids if i in V[col]]
        if not got:
            return "—"
        ne = [t for t in got if norm(t)]
        mc = statistics.mean(len(norm(t)) for t in ne) if ne else 0
        return f"{len(ne)}/{len(got)} ({100 * len(ne) / len(got):.0f}%) {mc:.0f}자"

    # 1) 클래스별 비어 있지 않은 출력 비율
    groups = defaultdict(list)
    for c in clips.values():
        groups[(c["group"], c["cls"])].append(c["id"])
    p("## 1. 클래스별 비어 있지 않은 출력 (비어있지않음/전체, 평균 글자 수[비어있지 않은 것만])\n")
    for mode in ("forced", "vad"):
        mc = [c for c in cols if c.endswith("/" + mode)]
        if not mc:
            continue
        p(f"### {mode}\n")
        p("| group | class | n | VAD 통과 | " + " | ".join(c.split("/")[0] for c in mc) + " |")
        p("|---|---|---|---|" + "---|" * len(mc))
        for (g, k), ids in sorted(groups.items()):
            vp = sum(bool(clips[i]["vad_spans"]) for i in ids)
            p(f"| {g} | {k} | {len(ids)} | {vp} | " + " | ".join(cell(c, ids) for c in mc) + " |")
        p("")

    # 1b) 합성 길이별
    p("### 합성 — 길이별 (forced)\n")
    mc = [c for c in cols if c.endswith("/forced")]
    p("| 길이 | n | " + " | ".join(c.split("/")[0] for c in mc) + " |")
    p("|---|---|" + "---|" * len(mc))
    bydur = defaultdict(list)
    for c in clips.values():
        if c["group"] == "synth":
            bydur[c["synth_dur"]].append(c["id"])
    for d, ids in sorted(bydur.items()):
        p(f"| {d}s | {len(ids)} | " + " | ".join(cell(c, ids) for c in mc) + " |")
    p("")

    # 1c) rec_short 중 Whisper가 비었거나 상투구로 버린 것 (b)
    wf = runs.get("whisper-large-v3-turbo__forced", {})
    b_ids, b2_ids = [], []
    for i, c in clips.items():
        if c["group"] != "rec_short" or i not in wf:
            continue
        r = wf[i]
        dropped = any(s["stock_dropped"] for call in r["calls"] for s in call["segments"])
        if not norm(r["kept_text"]) or dropped or norm(r["raw_text"]) != norm(r["kept_text"]):
            b_ids.append(i)
        # 대리 정의: 내용이 거의 없는 출력 — 2자 이하 또는 웃음·감탄·맞장구만
        t = norm(r["raw_text"])
        if len(t) <= 2 or re.fullmatch(r"[하허흐헤히ㅋㅎ아어음으흠오우네예응]+", t):
            b2_ids.append(i)
    p("### (b) 녹음 속 짧은 VAD span 중 Whisper 필터 후 빈 출력 또는 필터가 뭔가 버린 것\n")
    p("| 집합 | n | " + " | ".join(cols) + " |")
    p("|---|---|" + "---|" * len(cols))
    p(f"| rec_short (b) | {len(b_ids)} | " + " | ".join(cell(c, b_ids) for c in cols) + " |")
    p(
        f"| rec_short (b′ 대리: W-raw ≤2자·웃음/감탄만) | {len(b2_ids)} | "
        + " | ".join(cell(c, b2_ids) for c in cols)
        + " |"
    )
    p("")
    for col in cols:
        txt = [(i, V[col].get(i, "")) for i in b2_ids]
        shown = [f"`{t[:40]}`" for _, t in txt if norm(t)][:25]
        if shown:
            p(f"- {col} (b′) 출력 예: " + ", ".join(shown))
    p("")

    # 2) 출력 문구 상위 빈도 (비발화 그룹)
    p("## 2. 비발화 클립(esc50·synth·rec_gap) 출력 문구 상위 빈도\n")
    ns_ids = [i for i, c in clips.items() if c["group"] in NONSPEECH]
    for col in cols:
        cnt = Counter(norm(V[col][i]) for i in ns_ids if i in V[col] and norm(V[col][i]))
        if not cnt:
            p(f"- **{col}**: 출력 없음\n")
            continue
        tot = sum(cnt.values())
        stock = sum(n for t, n in cnt.items() if _STOCK_RUN.fullmatch(t))
        contains = sum(n for t, n in cnt.items() if any(s in t for s in STOCK_PHRASES))
        p(f"- **{col}**: 비어있지 않은 {tot}개 중 상투구 전체일치 {stock}, 상투구 포함 {contains}")
        p("  - " + ", ".join(f"`{t[:30]}`×{n}" for t, n in cnt.most_common(20)))
    p("")

    # 3) 혼합 클립 — 발화 보존과 꼬리 덧붙임
    p("## 3. 혼합 클립 — 발화 보존·꼬리 덧붙임 (forced)\n")
    p("| tail | 열 | n | 발화 보존(유사도≥0.8) | 평균 유사도 | 꼬리 단어 있음 | 꼬리 예 |")
    p("|---|---|---|---|---|---|---|")
    mix = defaultdict(list)
    for c in clips.values():
        if c["group"] == "mix":
            mix[c["cls"]].append(c)
    for k, cs in sorted(mix.items()):
        for col in [c for c in cols if c.endswith("/forced")]:
            sims, tails, ex, n = [], 0, [], 0
            for c in cs:
                if c["id"] not in V[col] or c["speech_id"] not in V[col]:
                    continue
                n += 1
                ref = norm(V[col][c["speech_id"]])
                ws = words_of(runs, col, c["id"])
                end_ms = int(c["speech_end_s"] * 1000)
                head = norm("".join(w[0] for w in ws if w[1] < end_ms))
                tail = "".join(w[0] for w in ws if w[1] >= end_ms).strip()
                sims.append(difflib.SequenceMatcher(None, ref, head).ratio() if ref else 1.0)
                if norm(tail):
                    tails += 1
                    ex.append(tail[:25])
            if n:
                keep = sum(s >= 0.8 for s in sims)
                p(
                    f"| {k} | {col} | {n} | {keep}/{n} | {statistics.mean(sims):.2f} | "
                    f"{tails}/{n} | {', '.join(f'`{e}`' for e in ex[:6])} |"
                )
    p("")

    # 4) 대체 방어 신호 — 환각(비발화 그룹의 비어 있지 않은 forced 출력) vs 진짜 발화(rec_speech)
    p("## 4. 확률 없이 쓸 수 있는 신호 — 환각 vs 진짜 발화 (forced)\n")
    p(
        "양성 = esc50·synth·rec_gap에서 비어 있지 않은 출력, 음성 = rec_speech(3~8 s 정상 발화)의 "
        "비어 있지 않은 출력. AUROC는 방향 무관(max(a,1−a)), '잡힘@발화99%/100%'는 진짜 발화를 "
        "99%/100% 살리는 임계값에서 걸러지는 환각 비율.\n"
    )
    for eng in ("W-raw", "C-ko", "C-auto"):
        col = f"{eng}/forced"
        if col not in V:
            continue
        probe = runs.get(f"cohere-probe-{eng[2:]}__forced", {}) if eng.startswith("C-") else {}
        cstats = runs.get(f"cohere-{eng[2:]}__forced", {}) if eng.startswith("C-") else {}

        def feats(cid, col=col, probe=probe, cstats=cstats, eng=eng):
            c = clips[cid]
            t = norm(V[col][cid])
            ws = words_of(runs, col, cid)
            f = {
                "글자/초(클립)": len(t) / max(c["dur_s"], 0.1),
                "글자 수": len(t),
                "rms_dbfs": c["rms_dbfs"],
                "vad_prob_max": c.get("vad_prob_max", 0.0),
                "vad_frac_05": c.get("vad_frac_05", 0.0),
                "VAD 발화초/클립초": sum(e - s for s, e in c["vad_raw"]) / 1000 / c["dur_s"],
            }
            if ws:
                span = (ws[-1][2] - ws[0][1]) / 1000
                f["글자/초(단어 구간)"] = len(t) / max(span, 0.05)
                f["단어 평균 길이 ms"] = statistics.mean(w[2] - w[1] for w in ws)
                f["단어 구간/클립"] = span / c["dur_s"]
            if eng == "W-raw":
                r = wf.get(cid)
                segs = [s for call in r["calls"] for s in call["segments"]] if r else []
                if segs:
                    f["avg_logprob(min)"] = min(s["avg_logprob"] for s in segs)
                    probs = [w[3] for s in segs for w in s["words"] if w[3] is not None]
                    if probs:
                        f["단어확률 max"] = max(probs)
                        f["단어확률 mean"] = statistics.mean(probs)
            if cid in cstats:
                st = cstats[cid]["stats"]
                if st.get("n_words") is not None:
                    tot = st.get("n_words", 0) + st.get("n_unaligned", 0)
                    f["unaligned 비율"] = st.get("n_unaligned", 0) / tot if tot else 0.0
                calls = st.get("calls", [])
                if calls:
                    f["suspect 호출"] = float(any(x.get("suspect") for x in calls))
                    f["attempts"] = max(x.get("attempts", 1) for x in calls)
            if cid in probe:
                pr = probe[cid]
                for k in (
                    "tok_lp_mean",
                    "tok_lp_min",
                    "tok_p_max",
                    "ctc_nonblank",
                    "ctc_blank_mean",
                ):
                    if pr.get(k) is not None:
                        f[k] = pr[k]
                f["eos_lp0 − top_lp0"] = pr["eos_lp0"] - pr["top_lp0"]
            return f

        pos_ids = [i for i in ns_ids if i in V[col] and norm(V[col][i])]
        neg_ids = [
            i
            for i, c in clips.items()
            if c["group"] == "rec_speech" and i in V[col] and norm(V[col][i])
        ]
        P = [feats(i) for i in pos_ids]
        N = [feats(i) for i in neg_ids]
        keys = sorted({k for f in P + N for k in f})
        p(f"### {eng} — 양성 {len(P)}, 음성 {len(N)}\n")
        if len(P) < 10:
            p(f"양성이 {len(P)}개뿐이라 신호 비교는 참고용이다.\n")
        p("| 신호 | AUROC | 환각 쪽 | 양성 중앙값 | 음성 중앙값 | 잡힘@발화99% | 잡힘@발화100% |")
        p("|---|---|---|---|---|---|---|")
        for k in keys:
            a = [f[k] for f in P if k in f]
            b = [f[k] for f in N if k in f]
            au = auroc(a, b)
            if au is None:
                continue
            hi = au >= 0.5
            c99, _ = catch_at_keep(a, b, 0.99, hi)
            c100, _ = catch_at_keep(a, b, 1.0, hi)
            p(
                f"| {k} | {max(au, 1 - au):.3f} | {'높음' if hi else '낮음'} | "
                f"{statistics.median(a):.3g} | {statistics.median(b):.3g} | "
                f"{c99:.0%} | {c100:.0%} |"
            )
        p("")

    text = "\n".join(L)
    (out / "report.md").write_text(text)
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
