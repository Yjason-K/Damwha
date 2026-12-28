import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 사이트 토큰은 site.css가 원본이다. 글자로 쓰는 짝은 두 테마 모두 WCAG AA(4.5:1)를 지킨다.
const css = readFileSync(new URL("../src/styles/site.css", import.meta.url), "utf8");
const block = (sel) => Object.fromEntries([...new RegExp(`^${sel}\\s*\\{([^}]*)\\}`, "m").exec(css)[1].matchAll(/--site-([a-z0-9-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const THEMES = { light: block(":root"), dark: block("\\.dark") };
const TEXT_ON = [
  ["ink", "ground"], ["ink", "panel"], ["ink", "zone"],
  ["ink-2", "ground"], ["ink-2", "panel"],
  ["on-tunnel", "tunnel"], ["on-tunnel-2", "tunnel"],
  ["on-mint", "mint"], ["on-mint", "mint-hover"],
  ["ground", "line"], ["panel", "line"], // 고른 역의 시각, 재생 버튼 hover
];

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("명도 대비", () => {
  it("다크는 라이트와 같은 토큰을 모두 다시 정한다", () => {
    expect(Object.keys(THEMES.dark)).toEqual(Object.keys(THEMES.light));
  });
  it.each(Object.keys(THEMES).flatMap((t) => TEXT_ON.map(([fg, bg]) => [t, fg, bg])))("%s: %s / %s ≥ 4.5", (t, fg, bg) => {
    expect(ratio(THEMES[t][fg], THEMES[t][bg])).toBeGreaterThanOrEqual(4.5);
  });
});
