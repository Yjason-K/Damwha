"""구조·대조 테스트가 소스를 읽을 때 쓰는 헬퍼.

주석과 docstring은 걷어내고 읽는다 — 규칙을 설명하는 글자가 규칙 위반이나 준수로
세어지지 않게. 문자열(SQL 포함)은 남긴다.
"""

from __future__ import annotations

import ast
import io
import re
import tokenize
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
WORKER_PKG = REPO / "be" / "worker" / "damwha_worker"


def py_files() -> list[Path]:
    return sorted(WORKER_PKG.rglob("*.py"))


def read(rel: str) -> str:
    return (REPO / rel).read_text(encoding="utf-8")


def _docstring_lines(src: str) -> set[int]:
    lines: set[int] = set()
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                lines.update(range(body[0].lineno, body[0].end_lineno + 1))
    return lines


def strip_py_comments(src: str) -> str:
    doc = _docstring_lines(src)
    comments: dict[int, int] = {}
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type == tokenize.COMMENT:
            comments[tok.start[0]] = tok.start[1]
    out = []
    for no, line in enumerate(src.splitlines(), start=1):
        if no in doc:
            out.append("")
        elif no in comments:
            out.append(line[: comments[no]].rstrip())
        else:
            out.append(line)
    return "\n".join(out)


def strip_ts_comments(src: str) -> str:
    out: list[str] = []
    i, n = 0, len(src)
    quote: str | None = None
    while i < n:
        c = src[i]
        if quote:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(src[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
        elif c in "'\"`":
            quote = c
            out.append(c)
            i += 1
        elif src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j == -1 else j
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            i = n if j == -1 else j + 2
        else:
            out.append(c)
            i += 1
    return "".join(out)


def extract_one(text: str, pattern: str) -> str:
    found = re.findall(pattern, text)
    assert len(found) == 1, f"pattern {pattern}: {len(found)} matches (want exactly 1)"
    return found[0]
