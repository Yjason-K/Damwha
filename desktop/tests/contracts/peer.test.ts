import { describe, expect, it } from "vitest";
import { extractOne, readPeer } from "./peer";

describe("extractOne", () => {
  it("첫 캡처 그룹을 돌려준다", () => {
    expect(extractOne("A = 1", /A = (\d+)/, "A")).toBe("1");
  });

  it("못 찾으면 무엇을 찾았는지 담아 던진다 — 상대가 이름을 바꾸면 검사가 조용히 사라지지 않게", () => {
    expect(() => extractOne("B = 1", /A = (\d+)/, "상수 A")).toThrow(/상수 A/);
  });

  it("여러 개 찾으면 던진다 — 어느 것이 계약인지 모른다", () => {
    expect(() => extractOne("A = 1\nA = 2", /A = (\d+)/, "A")).toThrow(/A/);
  });
});

describe("readPeer", () => {
  it("저장소 루트 기준 경로를 읽는다", () => {
    expect(readPeer("desktop/package.json")).toContain('"damwha-desktop"');
  });

  it("없는 파일이면 경로를 담아 던진다", () => {
    expect(() => readPeer("no/such/file.ts")).toThrow(/no\/such\/file\.ts/);
  });
});
