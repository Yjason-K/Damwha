import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractTokenBlocks, syncFromFe } from "./sync-from-fe.mjs";

const vars = (prefix, n) =>
  Array.from({ length: n }, (_, i) => `  --${prefix}-${i}: #${String(i).padStart(6, "0")};`).join("\n");
const css = (rootBody, darkBody) =>
  `@import "tailwindcss";\n\n:root {\n${rootBody}\n}\n\n.dark {\n${darkBody}\n}\n\n@theme inline {\n  --color-x: var(--a-0);\n}\n`;

describe("extractTokenBlocks", () => {
  it(":root와 .dark 블록만 원문 그대로 가져온다", () => {
    const out = extractTokenBlocks(css(vars("a", 45), vars("a", 41)));
    expect(out).toContain(":root {");
    expect(out).toContain(".dark {");
    expect(out).toContain("--a-44: #000044;");
    expect(out).not.toContain("@theme");
    expect(out).not.toContain("tailwindcss");
  });

  it(".dark 블록이 없으면 실패한다", () => {
    const src = `:root {\n${vars("a", 45)}\n}\n`;
    expect(() => extractTokenBlocks(src)).toThrow(/\.dark/);
  });

  it(":root 블록이 없으면 실패한다", () => {
    const src = `.dark {\n${vars("a", 45)}\n}\n`;
    expect(() => extractTokenBlocks(src)).toThrow(/:root/);
  });

  it("변수가 40개 미만이면 실패한다 — 조용히 빈 토큰으로 배포하지 않는다", () => {
    expect(() => extractTokenBlocks(css(vars("a", 39), vars("a", 41)))).toThrow(/40/);
    expect(() => extractTokenBlocks(css(vars("a", 45), vars("a", 39)))).toThrow(/40/);
  });

  it("실제 fe/src/index.css에서 추출된다", () => {
    const real = readFileSync(new URL("../../fe/src/index.css", import.meta.url), "utf8");
    const out = extractTokenBlocks(real);
    expect(out).toMatch(/--surface-app\s*:/);
    expect(out).toMatch(/--accent-solid\s*:/);
  });
});

describe("syncFromFe", () => {
  const dirs = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("토큰 CSS를 쓰고 마크 세 파일을 public에 복사한다", () => {
    const root = mkdtempSync(join(tmpdir(), "site-sync-"));
    dirs.push(root);
    mkdirSync(join(root, "fe/src"), { recursive: true });
    mkdirSync(join(root, "fe/public"), { recursive: true });
    mkdirSync(join(root, "site/src/styles"), { recursive: true });
    mkdirSync(join(root, "site/public"), { recursive: true });
    writeFileSync(join(root, "fe/src/index.css"), css(vars("a", 45), vars("a", 41)));
    for (const f of ["favicon.svg", "favicon.ico", "apple-touch-icon.png"]) {
      writeFileSync(join(root, "fe/public", f), f);
    }

    syncFromFe({ repoRoot: root, siteRoot: join(root, "site") });

    const tokens = readFileSync(join(root, "site/src/styles/tokens.generated.css"), "utf8");
    expect(tokens).toContain("--a-44");
    expect(tokens.startsWith("/* 생성물")).toBe(true);
    for (const f of ["favicon.svg", "favicon.ico", "apple-touch-icon.png"]) {
      expect(existsSync(join(root, "site/public", f))).toBe(true);
    }
  });
});

// 독립 파서: 블록 시작부터 중괄호 깊이를 센다. CSS 주석은 건너뛴다(주석 안 `}`에 끊기지 않는다).
function declsOf(css, selector) {
  // 같은 선택자 블록이 둘이면 뒤 블록이 앞을 덮는다. 하나만 있어야 비교가 뜻을 가진다.
  const opens = [...css.matchAll(new RegExp(`^\\s*${selector.replace(".", "\\.")}\\s*\\{`, "gm"))];
  expect(opens.length, `${selector} 블록 수`).toBe(1);
  const start = opens[0].index;
  let i = css.indexOf("{", start) + 1;
  let depth = 1;
  let body = "";
  while (depth > 0) {
    if (i >= css.length) throw new Error(`${selector} 블록이 닫히지 않는다`);
    if (css.startsWith("/*", i)) {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) throw new Error("닫히지 않은 주석");
      i = end + 2;
      continue;
    }
    const c = css[i++];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    if (depth > 0) body += c;
  }
  const out = new Map();
  // 블록 끝 선언은 세미콜론이 없어도 된다.
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)) {
    expect(out.has(m[1]), `${selector} ${m[1]} 중복`).toBe(false);
    out.set(m[1], m[2].trim());
  }
  return out;
}

describe("실제 fe 토큰과 사이트", () => {
  const real = () => readFileSync(new URL("../../fe/src/index.css", import.meta.url), "utf8");

  it.each([":root", ".dark"])("추출은 fe %s 블록의 선언을 빠짐없이 그대로 가져온다", (selector) => {
    const src = real();
    expect(declsOf(extractTokenBlocks(src), selector)).toEqual(declsOf(src, selector));
  });

  it("site.css @theme inline은 전부 fe :root 토큰 하나를 가리킨다", () => {
    const site = readFileSync(new URL("../src/styles/site.css", import.meta.url), "utf8");
    const theme = declsOf(site, "@theme inline");
    expect(Object.fromEntries(theme)).toEqual({
      "--color-app": "var(--surface-app)",
      "--color-card": "var(--surface-card)",
      "--color-sunken": "var(--surface-sunken)",
      "--color-ink": "var(--text-primary)",
      "--color-ink-2": "var(--text-secondary)",
      "--color-ink-3": "var(--text-muted)",
      "--color-line": "var(--border-subtle)",
      "--color-line-2": "var(--border-default)",
      "--color-solid": "var(--accent-solid)",
      "--color-solid-hover": "var(--accent-solid-hover)",
      "--color-on-solid": "var(--text-on-accent)",
      "--color-mint-bg": "var(--accent-bg)",
      "--color-mint-text": "var(--accent-text)",
      "--color-link": "var(--text-link)",
    });
    const root = declsOf(real(), ":root");
    for (const [name, value] of theme) {
      const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
      expect(ref, `${name}: ${value}`).not.toBeNull();
      expect(root.has(ref[1]), `${name} → ${ref[1]}`).toBe(true);
    }
  });
});
