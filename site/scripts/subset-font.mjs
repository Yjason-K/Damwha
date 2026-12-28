// Wanted Sans의 한글 파일은 1.1 MB라 그대로 못 싣는다. 사이트 문구와 히어로 검색 발화에 나오는 글자만 남긴다.
// 빌드 때마다 다시 만든다(gitignore) — 문구를 고치면 글자도 따라간다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import subsetFont from "subset-font";

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = ["src/i18n/en.ts", "src/i18n/ko.ts", "src/data/sample.ts"];

export function hangulIn(texts) {
  return [...new Set(texts.join("").match(/\p{Script=Hangul}/gu) ?? [])].sort().join("");
}

export async function buildFonts(root = siteRoot) {
  const files = dirname(createRequire(import.meta.url).resolve("@fontsource-variable/wanted-sans/files/wanted-sans-latin-wght-normal.woff2"));
  const chars = hangulIn(SOURCES.map((f) => readFileSync(join(root, f), "utf8")));
  const korean = await subsetFont(readFileSync(join(files, "wanted-sans-korean-wght-normal.woff2")), chars, { targetFormat: "woff2" });
  const out = join(root, "src/styles/fonts");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "wanted-sans-ko.woff2"), korean);
  for (const n of ["latin", "extra"]) writeFileSync(join(out, `wanted-sans-${n}.woff2`), readFileSync(join(files, `wanted-sans-${n}-wght-normal.woff2`)));
  const range = [...chars].map((c) => `U+${c.codePointAt(0).toString(16)}`).join(",");
  const face = (file, unicode) =>
    `@font-face{font-family:"Wanted Sans Variable";font-style:normal;font-display:swap;font-weight:400 1000;src:url("./fonts/${file}.woff2") format("woff2");${unicode ? `unicode-range:${unicode};` : ""}}\n`;
  // 기호(→ ⌘ ∥)는 extra에 있다. 먼저 선언한 것이 나중 것에 밀리므로 extra가 가장 앞이다.
  writeFileSync(
    join(root, "src/styles/fonts.generated.css"),
    "/* 생성물 — site/scripts/subset-font.mjs. 고치지 말 것. */\n" +
      face("wanted-sans-extra", "U+2190-21FF,U+2200-22FF,U+2300-23FF") +
      face("wanted-sans-latin", "U+20-7E,U+A0-FF,U+2013-2014,U+2018-201E,U+2022,U+2026,U+2039-203A,U+20AC,U+2122") +
      face("wanted-sans-ko", range),
  );
  return { glyphs: chars.length, bytes: korean.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { glyphs, bytes } = await buildFonts();
  console.log(`subset-font: 한글 ${glyphs}자, ${Math.round(bytes / 1024)} KB`);
}
