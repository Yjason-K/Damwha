import pytest

from tests.source_helpers import (
    REPO,
    WORKER_PKG,
    extract_one,
    py_files,
    strip_py_comments,
    strip_ts_comments,
)


def test_paths_point_at_the_repo():
    assert (REPO / "be" / "worker" / "pyproject.toml").is_file()
    assert WORKER_PKG.name == "damwha_worker"
    assert WORKER_PKG / "__main__.py" in py_files()


def test_strip_py_comments_drops_comments_and_docstrings_but_keeps_strings():
    src = (
        '"""doc write_x("""\n'
        'q = "SELECT 1 -- k"  # write_x(\n\n\n'
        'def f():\n    """write_x("""\n    return q\n'
    )
    out = strip_py_comments(src)
    assert "SELECT 1 -- k" in out
    assert "return q" in out
    assert "write_x(" not in out


def test_strip_ts_comments_keeps_string_contents():
    out = strip_ts_comments('const a = "//x"; // B\n/* C */ b(`t // u`);')
    assert '"//x"' in out
    assert "b(`t // u`)" in out
    assert "B" not in out.replace("b(", "")
    assert "C" not in out


@pytest.mark.parametrize("text", ["a=1 a=2", ""])
def test_extract_one_requires_exactly_one_match(text):
    with pytest.raises(AssertionError, match=r"a=\(\\d\)"):
        extract_one(text, r"a=(\d)")


def test_extract_one_returns_the_group():
    assert extract_one("x a=7 y", r"a=(\d)") == "7"
