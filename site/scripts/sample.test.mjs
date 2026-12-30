import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONVERSATIONS, FIRST, QUERIES, clock } from "../src/data/sample";
import { excerpt } from "../src/lib/excerpt";
import { hangulIn } from "./subset-font.mjs";

const lines = CONVERSATIONS.flatMap((c) => c.utterances);
const peaks = JSON.parse(readFileSync(new URL("../src/data/sample-peaks.json", import.meta.url), "utf8"));

describe("히어로 검색 데이터", () => {
  it.each(lines.map((u) => [u.id]))("%s의 음성과 파형이 있다", (id) => {
    expect(existsSync(new URL(`../public/media/sample/${id}.m4a`, import.meta.url))).toBe(true);
    expect(peaks[id]).toHaveLength(120);
  });
  it("발화는 시간순이다", () => {
    for (const c of CONVERSATIONS) c.utterances.forEach((u, i) => i && expect(u.start).toBeGreaterThanOrEqual(c.utterances[i - 1].end));
  });
  it.each(["ko", "en"])("%s 추천 검색어는 모두 결과가 있고, 첫 검색어는 처음 보이는 발화를 찾는다", (lang) => {
    const hits = (q) => lines.filter((u) => u[lang].toLowerCase().includes(q));
    for (const q of QUERIES[lang]) expect(hits(q).length, q).toBeGreaterThan(1);
    expect(hits(QUERIES[lang][0]).map((u) => u.id)).toContain(FIRST);
  });
  it("처음 보이는 발화는 영상이 도착하는 05:05다", () => {
    expect(clock(lines.find((u) => u.id === FIRST).start)).toBe("05:05");
  });
});

it("서브셋 글자는 문구의 한글을 중복 없이 모은다", () => {
  expect(hangulIn(["담화 Damwha", "화자"])).toBe("담자화");
});

it("결과 발췌는 원문 그대로이고, 뒤쪽에 있는 말도 앞부분에 보인다", () => {
  const text = "one two three four five six seven eight nine ten system end";
  const [a, hit, z] = excerpt(text, "system");
  expect(hit).toBe("system");
  expect(a.length).toBeLessThan(30);
  expect(text.endsWith(a.slice(1) + hit + z)).toBe(true);
  expect(excerpt("none", "zzz")).toEqual(["none", "", ""]);
});
