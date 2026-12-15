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

/** 함수 하나가 `new BrowserWindow({…})`에 넘기는 옵션 객체 — 정확히 하나여야 한다. */
function windowOptions(name: string): ts.ObjectLiteralExpression {
  const sf = ts.createSourceFile("shell-window.ts", source, ts.ScriptTarget.Latest, true);
  const fn = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  if (fn?.body === undefined) throw new Error(`${name} 선언이 없다`);
  const found: ts.NewExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "BrowserWindow") found.push(n);
    ts.forEachChild(n, visit);
  };
  visit(fn.body);
  expect(found).toHaveLength(1);
  const arg = found[0].arguments?.[0];
  if (arg === undefined || !ts.isObjectLiteralExpression(arg)) throw new Error(`${name}의 BrowserWindow 옵션이 객체 리터럴이 아니다`);
  return arg;
}

/** 옵션 객체에서 `key`의 값 — 정확히 한 번, `false` 리터럴이어야 통과한다. 그 뒤의 spread는 값을 덮을 수 있어 거부한다. */
function expectFalseOption(opts: ts.ObjectLiteralExpression, key: string): void {
  const props = opts.properties.filter((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === key);
  expect(props).toHaveLength(1);
  const p = props[0];
  expect(opts.properties.slice(opts.properties.indexOf(p) + 1).filter(ts.isSpreadAssignment)).toHaveLength(0);
  expect(ts.isPropertyAssignment(p) && p.initializer.kind === ts.SyntaxKind.FalseKeyword).toBe(true);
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
      // 생성 옵션의 show 기본값은 true다 — 빼면 만들자마자 앞으로 나와 포커스를 훔친다.
      expectFalseOption(windowOptions(name), "show");
    }
  });

  // 통화 중 알약을 눌러도 회의 앱의 포커스가 빠지지 않게(스펙 §3 실측).
  it("the pill window is not focusable", () => {
    expectFalseOption(windowOptions("createPillBrowserWindow"), "focusable");
    // 만든 뒤에 다시 켜는 길도 막는다 — 알약 창을 만지는 코드(생성·패널 뒷단·수명) 어디에도 없어야 한다.
    const pillLifecycle = stripComments(fs.readFileSync(path.join(__dirname, "..", "..", "src", "windows", "pill-window.ts"), "utf8"));
    for (const text of [bodyOf("createPillBrowserWindow"), bodyOf("floatPanel"), pillLifecycle]) {
      expect(text).not.toMatch(/\bsetFocusable\s*\(/);
      expect(text).not.toMatch(/\bfocusable\s*:\s*true\b/);
    }
  });
});
