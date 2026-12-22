# ruff: noqa: E501 — 내장 HTML 템플릿
"""엔진 간 불일치 구간을 사람 귀로 판정하기 위한 청취 세트를 만든다 (#186 도입 테스트).

클로바 기계 전사는 "누가 맞나"를 가려 주지 못한다. turbo·Cohere 2B·Nano의 출력이 갈리는
구간만 뽑아 오디오 클립과 함께 보여 주고, 사람이 맞는 쪽을 고르게 한다. 어느 보기가 어느
엔진인지는 페이지에 싣지 않는다(`key.json`에만 둔다).

  build  — 불일치 구간 추출·표본 → clips/*.m4a, index.html, key.json
  score  — 페이지에서 내려받은 results.json + key.json → 엔진·유형별 정답률

정렬은 2B 단어열을 축으로 한다: turbo↔2B, Nano↔2B를 각각 단어 단위로 맞추고, 어느 한쪽이라도
어긋난 2B 구간을 하나의 불일치로 묶는다. 띄어쓰기만 다른 구간은 버린다.

    cd be/worker
    uv run python -I scripts/bench_cohere_listen.py build \
        --audio-dir $B/audio --turbo-dir $B/out/main/runs --cohere-dir <2B runs> \
        --nano-dir <nano runs> --out $B/listen
    uv run python -I scripts/bench_cohere_listen.py score --dir $B/listen --results results.json
"""

from __future__ import annotations

import argparse
import difflib
import html
import json
import random
import subprocess
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ENGINES = ("turbo", "2b", "nano")
FILLERS = frozenset("뭐 막 이제 좀 그 어 음 아 에 으 흠 네 예 응 저 이".split())
CONTEXT_WORDS = 4  # 보기 앞뒤에 회색으로 붙이는 2B 단어 수 (위치 찾기용)
PAD_MS = 1500  # 클립 앞뒤 여유
MERGE_GAP = 2  # 불일치 사이 일치 단어가 이 이하이면 한 구간으로 묶는다
MAX_HUNK_MS = 12_000
QUOTA = {  # 유형별 표본 수
    "number": 20,
    "substitution": 45,
    "turbo_omits": 20,
    "cohere_omits": 10,
    "filler": 5,
    "nano_only": 20,
}


def norm(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKC", text).lower() if c.isalnum())


def load_words(path: Path) -> list[tuple[str, int, int]]:
    words = json.loads(path.read_text())["words"]
    return [(w[0].strip(), int(w[1]), int(w[2])) for w in words if norm(w[0])]


def boundary_maps(a: list[str], c: list[str]) -> tuple[list[int], list[int], list[bool]]:
    """c의 경계 j(0..len(c))에 대응하는 a의 위치 (lo, hi)와, c 단어별 불일치 여부.

    삽입(c 쪽이 빈 블록)은 경계 하나에 a 구간이 통째로 걸린다 — lo는 그 시작, hi는 끝이다.
    """
    sm = difflib.SequenceMatcher(None, a, c, autojunk=False)
    lo = [0] * (len(c) + 1)
    hi = [0] * (len(c) + 1)
    seen = [False] * (len(c) + 1)
    disputed = [False] * len(c)
    points: set[int] = set()  # 길이 0 불일치(a에만 있는 단어)가 걸린 c 경계

    def put(j: int, i: int) -> None:
        if not seen[j]:
            lo[j] = hi[j] = i
            seen[j] = True
        else:
            lo[j], hi[j] = min(lo[j], i), max(hi[j], i)

    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(j2 - j1 + 1):
                put(j1 + k, i1 + k)
            continue
        put(j1, i1)
        put(j2, i2)
        for j in range(j1 + 1, j2):
            put(j, i1)
        for j in range(j1, j2):
            disputed[j] = True
        if j1 == j2:
            points.add(j1)
    return lo, hi, disputed, points  # type: ignore[return-value]


def intervals(n: int, disputed: list[bool], points: set[int]) -> list[tuple[int, int]]:
    raw: list[tuple[int, int]] = []
    j = 0
    while j < n:
        if disputed[j]:
            k = j
            while k < n and disputed[k]:
                k += 1
            raw.append((j, k))
            j = k
        else:
            j += 1
    raw.extend((p, p) for p in points)
    raw.sort()
    merged: list[tuple[int, int]] = []
    for a, b in raw:
        if merged and a - merged[-1][1] <= MERGE_GAP:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged


def classify(texts: dict[str, str]) -> str | None:
    n = {e: norm(t) for e, t in texts.items()}
    if len(set(n.values())) == 1:
        return None  # 띄어쓰기·문장부호만 다르다
    if n["turbo"] == n["2b"]:
        return "nano_only"
    if any(c.isdigit() for t in n.values() for c in t):
        return "number"
    if not n["turbo"] or len(n["turbo"]) < 0.3 * len(n["2b"]):
        extra = [w for w in texts["2b"].split() if norm(w)]
        if all(norm(w) in FILLERS for w in extra):
            return "filler"
        return "turbo_omits" if len(n["2b"]) >= 4 else "filler"
    if not n["2b"] or len(n["2b"]) < 0.3 * len(n["turbo"]):
        return "cohere_omits" if len(n["turbo"]) >= 4 else None
    return "substitution"


def find_items(rec: str, words: dict[str, list[tuple[str, int, int]]]) -> list[dict]:
    c = words["2b"]
    cn = [norm(w[0]) for w in c]
    maps = {}
    disputed = [False] * len(c)
    points: set[int] = set()
    for e in ("turbo", "nano"):
        lo, hi, d, p = boundary_maps([norm(w[0]) for w in words[e]], cn)
        maps[e] = (lo, hi)
        disputed = [x or y for x, y in zip(disputed, d, strict=True)]
        points |= p
    items = []
    for j0, j1 in intervals(len(c), disputed, points):
        rng = {"2b": (j0, j1)}
        for e in ("turbo", "nano"):
            lo, hi = maps[e]
            rng[e] = (lo[j0], hi[j1])
        texts = {e: " ".join(w[0] for w in words[e][a:b]) for e, (a, b) in rng.items()}
        kind = classify(texts)
        if kind is None:
            continue
        # 구간 시각: 각 엔진의 단어 시각, 비면 2B 이웃 단어의 경계
        starts = [words[e][a][1] for e, (a, b) in rng.items() if b > a]
        ends = [words[e][b - 1][2] for e, (a, b) in rng.items() if b > a]
        starts.append(c[j0 - 1][2] if j0 > 0 else 0)
        ends.append(c[j1][1] if j1 < len(c) else c[-1][2])
        t0, t1 = min(starts), max(ends)
        if t1 - t0 > MAX_HUNK_MS or t1 <= t0:
            continue
        items.append(
            {
                "rec": rec,
                "kind": kind,
                "t0": t0,
                "t1": t1,
                "before": " ".join(w[0] for w in c[max(0, j0 - CONTEXT_WORDS) : j0]),
                "after": " ".join(w[0] for w in c[j1 : j1 + CONTEXT_WORDS]),
                "texts": texts,
            }
        )
    return items


def sample(items: list[dict], rng: random.Random) -> list[dict]:
    picked: list[dict] = []
    by_kind: dict[str, list[dict]] = defaultdict(list)
    for it in items:
        by_kind[it["kind"]].append(it)
    for kind, quota in QUOTA.items():
        pool = by_kind.get(kind, [])
        by_rec: dict[str, list[dict]] = defaultdict(list)
        for it in pool:
            by_rec[it["rec"]].append(it)
        for lst in by_rec.values():
            rng.shuffle(lst)
        recs = sorted(by_rec)
        got: list[dict] = []
        while len(got) < quota and any(by_rec[r] for r in recs):  # 녹음을 돌아가며 뽑는다
            for r in recs:
                if by_rec[r] and len(got) < quota:
                    got.append(by_rec[r].pop())
        picked.extend(got)
    rng.shuffle(picked)
    return picked


def cut_clip(wav: Path, start_ms: int, end_ms: int, out: Path) -> None:
    subprocess.run(
        [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-y",
            "-ss", f"{start_ms / 1000:.3f}", "-t", f"{(end_ms - start_ms) / 1000:.3f}",
            "-i", str(wav), "-c:a", "aac", "-b:a", "64k", str(out),
        ],
        check=True,
    )  # fmt: skip


PAGE = """<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>STT 불일치 구간 청취 판정</title>
<style>
:root{color-scheme:light dark;--line:color-mix(in srgb,currentColor 18%,transparent);--dim:color-mix(in srgb,currentColor 55%,transparent)}
body{font:16px/1.6 -apple-system,"Apple SD Gothic Neo",sans-serif;max-width:860px;margin:0 auto;padding:16px 20px 120px}
h1{font-size:20px;margin:8px 0}.help{color:var(--dim);font-size:14px}
.item{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:16px 0}
.item.done{border-color:#3a8f5c}.meta{font-size:13px;color:var(--dim);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
audio{width:100%;margin:8px 0}.opt{display:flex;gap:10px;align-items:flex-start;padding:8px 10px;border-radius:8px;cursor:pointer}
.opt:hover{background:color-mix(in srgb,currentColor 6%,transparent)}.opt input{margin-top:7px;flex:none}
.ctx{color:var(--dim)}.hunk{font-weight:600}.empty{font-style:italic;color:var(--dim);font-weight:400}
.other{display:flex;gap:16px;margin-top:6px;font-size:14px;flex-wrap:wrap}input[type=text]{flex:1;min-width:200px;font:inherit;padding:2px 6px}
.bar{position:fixed;left:0;right:0;bottom:0;padding:10px 20px;background:Canvas;border-top:1px solid var(--line);display:flex;gap:16px;align-items:center;justify-content:center}
button{font:inherit;padding:6px 14px;border-radius:8px;border:1px solid var(--line);background:transparent;cursor:pointer}
</style>
<h1>STT 불일치 구간 청취 판정</h1>
<p class="help">클립을 듣고 <b>들린 말과 맞는 보기</b>를 모두 고르세요. 굵은 글씨가 엔진마다 갈린 부분이고, 회색은 앞뒤 문맥입니다.
보기 순서는 구간마다 섞여 있고 어느 엔진인지는 표시하지 않습니다. 선택은 이 브라우저에 자동 저장됩니다.
띄어쓰기·문장부호 차이는 무시하고, 숫자 표기(5일 / 오일)는 뜻이 같으면 둘 다 맞는 것으로 고르세요.</p>
<div id="list"></div>
<div class="bar"><span id="progress"></span><button id="export">결과 내보내기 (results.json)</button></div>
<script>
const ITEMS = __ITEMS__;
const KEY = "stt-listen-" + __SEED__;
const state = JSON.parse(localStorage.getItem(KEY) || "{}");
const esc = s => s.replace(/[&<>]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
function save(){ localStorage.setItem(KEY, JSON.stringify(state)); refresh(); }
function answered(a){ return a && ((a.correct && a.correct.length) || a.none || a.unsure); }
function refresh(){
  let n = 0;
  for (const it of ITEMS){ const ok = answered(state[it.id]); if (ok) n++; document.getElementById("i"+it.id).classList.toggle("done", !!ok); }
  document.getElementById("progress").textContent = n + " / " + ITEMS.length + " 판정";
}
const list = document.getElementById("list");
for (const it of ITEMS){
  const a = state[it.id] || (state[it.id] = {correct: [], none: false, unsure: false, note: ""});
  const div = document.createElement("div"); div.className = "item"; div.id = "i" + it.id;
  let h = `<div class="meta"><b>#${it.id}</b><span>${it.rec} · ${it.at}</span></div><audio controls preload="none" src="clips/${it.id}.m4a"></audio>`;
  it.options.forEach((t, k) => {
    const hunk = t ? `<span class="hunk">${esc(t)}</span>` : `<span class="hunk empty">(이 부분 없음)</span>`;
    h += `<label class="opt"><input type="checkbox" data-k="${k}" ${a.correct.includes(k) ? "checked" : ""}><span><span class="ctx">${esc(it.before)}</span> ${hunk} <span class="ctx">${esc(it.after)}</span></span></label>`;
  });
  h += `<div class="other"><label><input type="checkbox" data-f="none" ${a.none ? "checked" : ""}> 모두 틀림</label><label><input type="checkbox" data-f="unsure" ${a.unsure ? "checked" : ""}> 판단 불가</label><input type="text" placeholder="실제로 들린 말 (선택)" value="${esc(a.note || "").replace(/"/g, "&quot;")}"></div>`;
  div.innerHTML = h;
  div.addEventListener("change", e => {
    const el = e.target;
    if (el.dataset.k !== undefined){ const k = +el.dataset.k; a.correct = a.correct.filter(x => x !== k); if (el.checked) a.correct.push(k); }
    else if (el.dataset.f) a[el.dataset.f] = el.checked;
    else if (el.type === "text") a.note = el.value;
    save();
  });
  list.appendChild(div);
}
document.getElementById("export").onclick = () => {
  const blob = new Blob([JSON.stringify({seed: __SEED__, answers: state}, null, 1)], {type: "application/json"});
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "results.json"; a.click();
};
refresh();
</script></html>
"""


def cmd_build(args) -> int:
    rng = random.Random(args.seed)
    dirs = {"turbo": args.turbo_dir, "2b": args.cohere_dir, "nano": args.nano_dir}
    names = {
        "turbo": "rec{r}__turbo.json",
        "2b": "rec{r}__cohere-split.json",
        "nano": "rec{r}__nano.json",
    }
    found: list[dict] = []
    for r in range(1, 6):
        words = {e: load_words(Path(dirs[e]) / names[e].format(r=r)) for e in ENGINES}
        items = find_items(f"rec{r}", words)
        print(f"rec{r}: 불일치 {len(items)}", dict(Counter(i["kind"] for i in items)))
        found.extend(items)
    picked = sample(found, rng)

    out = Path(args.out)
    (out / "clips").mkdir(parents=True, exist_ok=True)
    page_items, key = [], {}
    for n, it in enumerate(picked, 1):
        wav = Path(args.audio_dir) / f"{it['rec']}.wav"
        start = max(0, it["t0"] - PAD_MS)
        cut_clip(wav, start, it["t1"] + PAD_MS, out / "clips" / f"{n}.m4a")
        groups: dict[str, list[str]] = {}  # 정규화 텍스트 → 엔진들 (같은 출력은 보기 하나로)
        shown: dict[str, str] = {}
        for e in ENGINES:
            k = norm(it["texts"][e])
            groups.setdefault(k, []).append(e)
            shown.setdefault(k, it["texts"][e])
        order = list(groups)
        rng.shuffle(order)
        m, s = divmod(it["t0"] // 1000, 60)
        page_items.append(
            {
                "id": n,
                "rec": it["rec"],
                "at": f"{m}:{s:02d}",
                "before": it["before"],
                "after": it["after"],
                "options": [shown[k] for k in order],
            }
        )
        key[str(n)] = {
            "rec": it["rec"],
            "kind": it["kind"],
            "t0": it["t0"],
            "t1": it["t1"],
            "options": [groups[k] for k in order],
            "texts": it["texts"],
        }
    page = PAGE.replace(
        "__ITEMS__", json.dumps(page_items, ensure_ascii=False).replace("</", "<\\/")
    )
    (out / "index.html").write_text(page.replace("__SEED__", str(args.seed)))
    (out / "key.json").write_text(json.dumps(key, ensure_ascii=False, indent=1))
    print(
        f"표본 {len(picked)}", dict(Counter(i["kind"] for i in picked)), "→", html.escape(str(out))
    )
    return 0


def cmd_score(args) -> int:
    d = Path(args.dir)
    key = json.loads((d / "key.json").read_text())
    answers = json.loads(Path(args.results).read_text())["answers"]
    right: dict[str, Counter] = defaultdict(Counter)
    total: Counter = Counter()
    skipped = Counter()
    for n, k in key.items():
        a = answers.get(n)
        if not a or not (a.get("correct") or a.get("none")):
            skipped["판단 불가" if a and a.get("unsure") else "미판정"] += 1
            continue
        for scope in ("all", k["kind"]):
            total[scope] += 1
            for idx in a.get("correct", []):
                for e in k["options"][idx]:
                    right[scope][e] += 1
    print(f"판정 {total['all']} / {len(key)}", dict(skipped))
    print(f"{'유형':14s} {'n':>4s}  " + "  ".join(f"{e:>7s}" for e in ENGINES))
    for scope in ("all", *QUOTA):
        if total[scope]:
            cells = "  ".join(f"{right[scope][e] / total[scope] * 100:6.1f}%" for e in ENGINES)
            print(f"{scope:14s} {total[scope]:4d}  {cells}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    for name in ("audio-dir", "turbo-dir", "cohere-dir", "nano-dir", "out"):
        b.add_argument(f"--{name}", required=True)
    b.add_argument("--seed", type=int, default=186)
    b.set_defaults(fn=cmd_build)
    s = sub.add_parser("score")
    s.add_argument("--dir", required=True)
    s.add_argument("--results", required=True)
    s.set_defaults(fn=cmd_score)
    args = p.parse_args()
    return args.fn(args)


if __name__ == "__main__":
    raise SystemExit(main())
