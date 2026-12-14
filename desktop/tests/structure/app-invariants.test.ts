import ts from "typescript";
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
    expect(
      occurrences(/\bpreload\s*:|\bipcMain\b|\bipcRenderer\b|\bcontextBridge\b|\bsetPreloads\b|\bregisterPreloadScript\b/),
    ).toEqual({});
  });

  it("커스텀 스킴 처리기는 main.ts의 둘(시스템 오디오·앱 화면)뿐이다", () => {
    const schemes = [...(code.get("main.ts") ?? "").matchAll(/\bprotocol\s*\.\s*handle\s*\(\s*(\w+)/g)].map((m) => m[1]);
    expect(schemes.sort()).toEqual(["APP_SCHEME", "SYSTEM_AUDIO_SCHEME"]);
    expect(occurrences(/\bprotocol\s*\.\s*handle\b/)).toEqual({ "main.ts": 2 });
  });

  it("원격·앱 화면을 띄우는 창(메인 창·이전용 숨은 창)은 새 창을 거부한다", () => {
    expect(occurrences(/\baction\s*:\s*["'`]allow["'`]/)).toEqual({});
    // 거부 핸들러가 빠지면 Electron 기본값대로 렌더러가 새 창을 연다.
    expect(code.get("windows/permissions.ts")).toMatch(/setWindowOpenHandler\(/);
    expect(code.get("main.ts")).toMatch(/\bapplyNavigationBoundary\s*\(\s*created\b/);
    expect(code.get("windows/migration-window.ts")).toMatch(/setWindowOpenHandler\(\s*\(\)\s*=>\s*\(\{\s*action:\s*"deny"/);
  });

  it("webRequest.onBeforeRequest는 한 곳에서만 건다 — 세션당 리스너가 하나라 다른 곳에서 걸면 시스템 오디오 관문이 조용히 덮인다", () => {
    expect(occurrences(/\bonBeforeRequest\b/)).toEqual({ "main.ts": 1 });
  });

  it("⌘Q·⌘W 흐름 래치는 main.ts 모듈 전역에서 한 번 만든다", () => {
    // 이름이 나오는 곳 자체를 센다 — 별칭(`const make = createFlowLatch`)도 한 번으로 잡힌다.
    expect(occurrences(/\bcreateFlowLatch\b/)).toEqual({ "app/quit-flow.ts": 1, "main.ts": 2 }); // 선언 / import + 호출
    // 그 호출은 main.ts 최상위 변수 선언이어야 한다 — 핸들러 안에서 만들면 흐름마다 따로 된 래치를 든다.
    const sf = ts.createSourceFile("main.ts", readSrc("main.ts"), ts.ScriptTarget.Latest, true);
    const calls: ts.Node[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "createFlowLatch") calls.push(n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(calls).toHaveLength(1);
    expect(calls[0].parent.parent.parent.parent?.kind).toBe(ts.SyntaxKind.SourceFile);
  });

  it("종료 통과 래치는 quit-coordinator에서만 올린다", () => {
    expect(occurrences(/\.\s*quit\s*\.\s*allow\s*\(/)).toEqual({ "app/quit-coordinator.ts": 1 });
    // 종료 래치 자체를 다른 곳이 쥐지 않는다 — 구조 분해·대괄호·별칭으로 allow에 닿는 길을 막는다.
    expect(occurrences(/\bflows\s*(\?\.|\.)\s*quit\b|\bflows\s*\[|=\s*flows\b(?!\s*\??\.)/)).toEqual({ "app/quit-coordinator.ts": 3 });
  });

  it("유예 초과 질문은 한 곳에서만 띄운다 — 어댑터가 또 띄우면 같은 질문을 두 번 받는다", () => {
    // 이름이 나오는 곳 자체를 센다 — 별칭으로 두 번째 질문을 만들어도 잡힌다.
    expect(occurrences(/\bgraceExpiryPrompt\b/)).toEqual({ "app/quit-flow.ts": 1, "main.ts": 2 }); // 선언 / import + 호출
    // 대화상자를 띄우는 함수도 선언 하나와 넘기는 자리 하나뿐이다 — 콜백 안에서 두 번 부르면 같은 질문을 두 번 받는다.
    expect(occurrences(/\baskGraceExpired\b/)["main.ts"]).toBe(3); // 선언 / deps 키 / 그 값의 호출
    expect(code.get("main.ts")).toMatch(/^\s*askGraceExpired: \(\) => askGraceExpired\(\),$/m);
  });

  it("BrowserWindow는 main.ts·shell-window·migration-window만 만든다", () => {
    // 별칭으로 가져오면 아래 검사(이름 기준)를 모두 비켜 간다.
    expect(occurrences(/\bBrowserWindow\s+as\b/)).toEqual({});
    expect(Object.keys(occurrences(/\bnew\s+BrowserWindow\s*\(/)).sort()).toEqual([
      "main.ts",
      "windows/migration-window.ts",
      "windows/shell-window.ts",
    ]);
    // 메인 창은 createWindow의 한 자리에서 만들고, openWindow만 mainWindow.open을 부른다 — whenReady와 activate가
    // 각자 창을 만들던 때 한쪽만 고치는 사고가 났다(리뷰 Important-3).
    expect(occurrences(/\bnew\s+BrowserWindow\s*\(/)["main.ts"]).toBe(1);
    expect(occurrences(/\bmainWindow\s*\.\s*open\b/)).toEqual({ "main.ts": 1 });
  });
});
