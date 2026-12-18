import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";

// make-og.mjs는 playwright를 불러오므로 import하지 않고 TITLES 리터럴만 읽는다.
function ogTitles() {
  const src = readFileSync(new URL("./make-og.mjs", import.meta.url), "utf8");
  const m = [...src.matchAll(/^const TITLES = (\{[\s\S]*?\n\});$/gm)];
  expect(m).toHaveLength(1);
  return new Function(`return (${m[0][1]});`)();
}

describe("OG 이미지 제목", () => {
  it.each([
    ["en", en],
    ["ko", ko],
  ])("%s: make-og TITLES.title은 히어로 제목과 같고 OG alt에 들어 있다", (lang, dict) => {
    const titles = ogTitles();
    expect(Object.keys(titles).sort()).toEqual(["en", "ko"]);
    expect(titles[lang].title).toBe(dict.hero.title);
    expect(dict.meta.ogImageAlt).toContain(dict.hero.title);
  });
});
