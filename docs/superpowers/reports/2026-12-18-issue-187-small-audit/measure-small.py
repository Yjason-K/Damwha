import re, subprocess, sys

ROOTS = ["cli/", "share/", "packages/", "site/"]
EXT = re.compile(r"\.(ts|tsx|mts|js|mjs|css|astro)$")
SKIP = re.compile(r"\.(test|spec)\.|/tests?/|/dist/")

def measure(rev):
    files = subprocess.run(["git", "ls-tree", "-r", "--name-only", rev, *ROOTS],
                           capture_output=True, text=True, check=True).stdout.split()
    files = [f for f in files if EXT.search(f) and not SKIP.search(f)]
    per = {}
    for f in files:
        src = subprocess.run(["git", "show", f"{rev}:{f}"], capture_output=True, text=True, check=True).stdout
        c = 0
        in_block = False
        lines = src.splitlines()
        for line in lines:
            s = line.strip()
            if in_block:
                c += 1
                in_block = "*/" not in s and "-->" not in s
            elif s.startswith("//"):
                c += 1
            elif s.startswith("/*") or s.startswith("{/*") or s.startswith("<!--"):
                c += 1
                in_block = "*/" not in s and "-->" not in s
        key = f.split("/")[0] if not f.startswith("packages/") else "/".join(f.split("/")[:2])
        n, cc, t = per.get(key, (0, 0, 0))
        per[key] = (n + 1, cc + c, t + len(lines))
    return per

for rev in sys.argv[1:]:
    per = measure(rev)
    tn = tc = tt = 0
    for k in sorted(per):
        n, c, t = per[k]
        tn, tc, tt = tn + n, tc + c, tt + t
        print(f"{rev}\t{k}\t{n} files\t{c} / {t}\t{c / t:.1%}")
    print(f"{rev}\ttotal\t{tn} files\t{tc:,} / {tt:,}\t{tc / tt:.1%}")
