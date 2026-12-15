import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { stripComments } from "../structure/source";

// shell-window.ts는 electron을 값으로 import해 vitest가 못 불러온다 — 소스 글자를 읽어 지킨다.
const source = fs.readFileSync(path.join(__dirname, "..", "..", "src", "windows", "shell-window.ts"), "utf8");

/** 주석을 뺀 함수 선언 하나의 본문 글자. 이름이 바뀌어 못 찾으면 던진다 — 검사가 조용히 비지 않게. */
function bodyOf(name: string): string {
  const sf = ts.createSourceFile("shell-window.ts", stripComments(source), ts.ScriptTarget.Latest, true);
  const fn = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  if (fn?.body === undefined) throw new Error(`${name} 선언이 없다`);
  return fn.body.getText(sf);
}

describe("회의 감지 카드 창", () => {
  // 이 옵션이 없으면 Electron이 앱을 UIElement로 바꿔 담화가 Dock에서 사라진다
  // (Electron 44.3 실측: 호출 뒤 app.dock.isVisible()이 false).
  it("setVisibleOnAllWorkspaces가 프로세스 타입을 바꾸지 않는다", () => {
    const calls = source.match(/setVisibleOnAllWorkspaces\([^)]*\)/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toContain("skipTransformProcessType: true");
  });

  // 회의 중 카드·알약이 뜰 때 포커스를 훔치면 회의 앱의 입력이 끊긴다. 상태 창(createServicesWindow)은
  // 메뉴로 열면 앞으로 와야 하므로 정당하게 show()를 쓴다 — 범위를 패널 셋으로 좁힌다.
  it("panel windows only ever show inactive", () => {
    for (const name of ["floatPanel", "createDetectBrowserWindow", "createPillBrowserWindow"]) {
      expect(bodyOf(name)).not.toMatch(/\.show\s*\(/);
      expect(bodyOf(name)).not.toMatch(/\bshow\s*:\s*true\b/);
    }
    expect(bodyOf("floatPanel")).toMatch(/\.showInactive\s*\(/);
    for (const name of ["createDetectBrowserWindow", "createPillBrowserWindow"]) {
      expect(bodyOf(name)).toMatch(/\bfloatPanel\s*\(/);
    }
  });

  // 통화 중 알약을 눌러도 회의 앱의 포커스가 빠지지 않게(스펙 §3 실측).
  it("the pill window is not focusable", () => {
    expect(bodyOf("createPillBrowserWindow")).toMatch(/\bfocusable\s*:\s*false\b/);
  });
});
