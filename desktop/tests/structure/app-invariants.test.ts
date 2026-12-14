import { describe, expect, it } from "vitest";
import { readSrc, srcFiles, stripComments } from "./source";

const code = new Map(srcFiles().map((f) => [f, stripComments(readSrc(f))]));

/** 주석 밖에서 `re`가 나오는 곳 — `파일: 횟수`. 함수 선언은 `(?<!function )`으로 뺀다. */
function occurrences(re: RegExp): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [f, text] of code) {
    const n = (text.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`)) ?? []).length;
    if (n > 0) out[f] = n;
  }
  return out;
}

describe("앱 구조 불변식", () => {
  // 렌더러 → main 경로는 커스텀 스킴 둘(damwha-audio://, damwha://app/__api)뿐이다(desktop/CLAUDE.md, 스펙 §6.11).
  it("preload·IPC가 없다", () => {
    expect(occurrences(/\bpreload\s*:|\bipcMain\b|\bipcRenderer\b|\bcontextBridge\b/)).toEqual({});
  });

  it("webRequest.onBeforeRequest는 한 곳에서만 건다 — 세션당 리스너가 하나라 다른 곳에서 걸면 시스템 오디오 관문이 조용히 덮인다", () => {
    expect(occurrences(/\.onBeforeRequest\(/)).toEqual({ "main.ts": 1 });
  });

  it("⌘Q·⌘W 흐름 래치는 main.ts 모듈 전역에서 한 번 만든다", () => {
    expect(occurrences(/(?<!function )\bcreateFlowLatch\(\)/)).toEqual({ "main.ts": 1 });
    // 들여쓰기 없는 최상위 const여야 한다 — 핸들러 안에서 만들면 흐름마다 따로 된 래치를 든다.
    expect(code.get("main.ts")).toMatch(/^const flows = createFlowLatch\(\);$/m);
  });

  it("종료 통과 래치는 quit-coordinator에서만 올린다", () => {
    expect(occurrences(/\.quit\.allow\(\)/)).toEqual({ "app/quit-coordinator.ts": 1 });
  });

  it("유예 초과 질문은 한 곳에서만 띄운다 — 어댑터가 또 띄우면 같은 질문을 두 번 받는다", () => {
    expect(occurrences(/(?<!function )\bgraceExpiryPrompt\(/)).toEqual({ "main.ts": 1 });
  });

  it("BrowserWindow는 main.ts·shell-window·migration-window만 만든다", () => {
    expect(Object.keys(occurrences(/\bnew BrowserWindow\(/)).sort()).toEqual([
      "main.ts",
      "windows/migration-window.ts",
      "windows/shell-window.ts",
    ]);
    // 메인 창은 createWindow의 한 자리에서 만들고, openWindow만 mainWindow.open을 부른다 — whenReady와 activate가
    // 각자 창을 만들던 때 한쪽만 고치는 사고가 났다(리뷰 Important-3).
    expect(occurrences(/\bnew BrowserWindow\(/)["main.ts"]).toBe(1);
    expect(occurrences(/\bmainWindow\.open\(/)).toEqual({ "main.ts": 1 });
  });
});
