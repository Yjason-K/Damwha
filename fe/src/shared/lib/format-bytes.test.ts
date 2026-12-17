import { expect, test } from "vitest";
import { formatBytes } from "./format-bytes";
// worker tests/test_disk.py가 같은 표를 읽는다 — 두 구현의 대조. 반올림 경계(x.x5)는 넣지 않는다:
// JS toFixed와 Python .1f가 그 자리에서 다르게 반올림한다(fe C 이슈).
import casesJson from "./format-bytes.cases.json?raw";

test("1000 기준, 소수 한 자리 — worker disk.py format_bytes와 같은 규칙", () => {
  expect(formatBytes(999)).toBe("999 B");
  expect(formatBytes(1000)).toBe("1.0 KB");
  expect(formatBytes(486_212_372)).toBe("486.2 MB");
  expect(formatBytes(1_613_979_758)).toBe("1.6 GB");
  expect(formatBytes(29_528_168_817)).toBe("29.5 GB");
});

test("worker format_bytes와 같은 입력표에서 같은 출력", () => {
  const cases = JSON.parse(casesJson) as [number, string][];
  expect(cases.length).toBeGreaterThan(5);
  for (const [n, want] of cases) expect([n, formatBytes(n)]).toEqual([n, want]);
});
