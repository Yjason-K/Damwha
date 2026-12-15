import * as fs from "fs";
import * as path from "path";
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

// main.ts는 electron을 값으로 import해 vitest가 불러오지 못한다 — 구문 트리로 읽어 지킨다.
const mainSf = ts.createSourceFile("main.ts", readSrc("main.ts"), ts.ScriptTarget.Latest, true);

function findAll(root: ts.Node, pred: (n: ts.Node) => boolean): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if (pred(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
}

/** `obj.method(…)` 호출. */
const isCallOf = (obj: string, method: string) => (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  ts.isIdentifier(n.expression.expression) &&
  n.expression.expression.text === obj &&
  n.expression.name.text === method;

function callsOf(obj: string, method: string): ts.CallExpression[] {
  return findAll(mainSf, isCallOf(obj, method)) as ts.CallExpression[];
}

function functionDecl(name: string): ts.FunctionDeclaration {
  const found = mainSf.statements.filter((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name);
  expect(found).toHaveLength(1);
  return found[0];
}

describe("main.ts wiring", () => {
  // userData는 package.json의 name에서 나온다(productName이 없다) — 이름을 늦게 고정하면 dev와 packaged가
  // damwha-desktop/을 써서 기존 config.json·storage/·logs/가 사라진 것처럼 보인다.
  it("app.setName runs at module top level before anything reads userData or takes the single-instance lock", () => {
    const setName = callsOf("app", "setName");
    expect(setName).toHaveLength(1);
    expect(setName[0].arguments.map((a) => a.getText(mainSf))).toEqual(['"Damwha"']);
    const setNameStmt = setName[0].parent;
    expect(ts.isExpressionStatement(setNameStmt) && setNameStmt.parent === mainSf).toBe(true);
    const at = setName[0].getStart(mainSf);

    const lock = callsOf("app", "requestSingleInstanceLock");
    expect(lock).toHaveLength(1);
    expect(lock[0].getStart(mainSf)).toBeGreaterThan(at);
    for (const r of callsOf("app", "getPath")) expect(r.getStart(mainSf)).toBeGreaterThan(at);

    // logPathOf처럼 app.getPath를 부르는 함수도 userData를 읽는다 — 그런 함수 이름을 끝까지 모은다.
    const readers = new Set<string>();
    const decls = mainSf.statements.filter((st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && st.name !== undefined);
    const readsUserData = (n: ts.Node) =>
      findAll(n, (c) =>
        isCallOf("app", "getPath")(c) ||
        isCallOf("app", "requestSingleInstanceLock")(c) ||
        (ts.isCallExpression(c) && ts.isIdentifier(c.expression) && readers.has(c.expression.text)) ||
        (ts.isIdentifier(c) && readers.has(c.text)),
      ).length > 0;
    for (let grew = true; grew; ) {
      grew = false;
      for (const d of decls) {
        if (!readers.has(d.name!.text) && d.body !== undefined && readsUserData(d.body)) {
          readers.add(d.name!.text);
          grew = true;
        }
      }
    }
    expect(readers.has("logPathOf")).toBe(true);
    // setName 앞의 최상위 문(import와, 끌어올려지기만 하고 돌지 않는 함수 선언은 뺀다)은 그 무엇도 부르거나 넘기지 않는다.
    const before = mainSf.statements.slice(0, mainSf.statements.indexOf(setNameStmt as ts.Statement));
    const offenders = before
      .filter((st) => !ts.isImportDeclaration(st) && !ts.isFunctionDeclaration(st) && readsUserData(st)).map((st) => st.getText(mainSf));
    expect(offenders).toEqual([]);
  });

  // 종료·창 닫기의 catch 경로에서도 불린다 — 디스크가 차거나 권한이 없을 때 던지면 그 경로가 끊긴다.
  it("appendSupervisorLog is a single try whose catch swallows", () => {
    const body = functionDecl("appendSupervisorLog").body!.statements;
    expect(body).toHaveLength(1);
    const t = body[0];
    expect(ts.isTryStatement(t)).toBe(true);
    if (!ts.isTryStatement(t)) return;
    expect(t.catchClause).toBeDefined();
    expect(t.finallyBlock).toBeUndefined();
    // 비어 있어야 한다(주석은 된다) — 무엇이든 두면 그것이 다시 던질 수 있다.
    expect(t.catchClause!.block.statements).toHaveLength(0);
  });

  // before-quit이 아니다 — 종료 확인에서 "취소"하면 앱은 계속 사는데, 타이머가 죽어 있으면 자동 확인이 영영 돌지 않는다.
  it("the update timer is disposed only in the quit coordinator's cleanup", () => {
    const calls = callsOf("updates", "dispose");
    expect(calls).toHaveLength(1);
    // 조건 없이 도는 단계여야 한다 — cleanup이 곧바로 부르는 runEach의 단계 목록에 `[이름, () => updates.dispose()]`로
    // 들어 있다. runEach는 앞 단계가 던져도 모든 단계를 돈다(#189-6, quit-flow.test.ts).
    const step = calls[0].parent;
    expect(ts.isArrowFunction(step) && step.body === calls[0]).toBe(true);
    const tuple = step.parent;
    expect(ts.isArrayLiteralExpression(tuple)).toBe(true);
    const steps = tuple.parent;
    expect(ts.isArrayLiteralExpression(steps)).toBe(true);
    const run = steps.parent;
    expect(
      ts.isCallExpression(run) && ts.isIdentifier(run.expression) && run.expression.text === "runEach" && run.arguments[0] === steps,
    ).toBe(true);
    const fn = run.parent;
    expect(ts.isArrowFunction(fn) && fn.body === run).toBe(true);
    const prop = fn.parent;
    expect(ts.isPropertyAssignment(prop) && prop.name.getText(mainSf)).toBe("cleanup");
    // 그 cleanup은 createQuitCoordinator에 넘기는 deps 객체의 것이다.
    const deps = prop.parent;
    const call = deps.parent;
    expect(
      ts.isObjectLiteralExpression(deps) &&
        ts.isCallExpression(call) &&
        ts.isIdentifier(call.expression) &&
        call.expression.text === "createQuitCoordinator" &&
        call.arguments[0] === deps,
    ).toBe(true);
  });

  // "취소"면 다음 ⌘W가 다시 물어야 하고, 창을 실제로 닫았으면 ⌘Q가 먹어야 한다 — 래치는 종료 흐름과 공유라
  // 닫힌 창이 그것을 쥔 채 사라지면 앱을 영영 끌 수 없다.
  it("the ⌘W flow settles its latch unconditionally in finally", () => {
    const calls = callsOf("latch", "settle");
    expect(calls).toHaveLength(1);
    const stmt = calls[0].parent;
    expect(ts.isExpressionStatement(stmt)).toBe(true);
    const block = stmt.parent;
    expect(ts.isBlock(block)).toBe(true);
    // 첫 문이어야 한다 — 앞에 return·if가 오면 그 경로에서 래치가 풀리지 않는다.
    expect(ts.isBlock(block) && block.statements[0]).toBe(stmt);
    const fn = block.parent;
    expect(ts.isArrowFunction(fn)).toBe(true);
    const call = fn.parent;
    expect(
      ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text,
    ).toBe("finally");
  });

  // 로드 중에 들어온 상태 갱신이 방금 붙인 앱 화면을 준비 화면으로 되돌리지 않게 — 래치를 loadURL 바로 앞에 건다.
  // begin → await load → finish의 순서와 기다린 뒤의 재확인은 windows/main-window-controller의 attachRenderer가 지고
  // 거기서 테스트된다(#189-11). 여기서는 main.ts가 그것을 거치고, "아직 이 창인가"를 이 세대의 activeWindow로 묻는지만 본다.
  it("reattachWindow attaches only through attachRenderer, asking activeWindow(mine) whether the window is still current", () => {
    const calls = findAll(functionDecl("reattachWindow").body!, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "attachRenderer") as ts.CallExpression[];
    expect(calls).toHaveLength(1);
    const [ctrl, win, steps] = calls[0].arguments;
    expect([ctrl.getText(mainSf), win.getText(mainSf)]).toEqual(["mainWindow", "target"]);
    expect(ts.isObjectLiteralExpression(steps)).toBe(true);
    const still = (steps as ts.ObjectLiteralExpression).properties.find((p) => p.name?.getText(mainSf) === "stillCurrent");
    expect(still?.getText(mainSf).replace(/\s+/g, " ")).toBe("stillCurrent: () => lifecycle.activeWindow(mine) === target");
    expect(callsOf("mainWindow", "beginAttach")).toHaveLength(0);
    expect(callsOf("mainWindow", "finishAttach")).toHaveLength(0);
  });

  // window-flow는 onFailure의 거부를 삼키지 않는다 — .catch가 없으면 이중 실패가 main의 unhandled rejection이 되고 로그도 사라진다.
  it("every openWindowFlow call is the receiver of .catch", () => {
    const calls = findAll(mainSf, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "openWindowFlow");
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      const access = c.parent;
      expect(ts.isPropertyAccessExpression(access) && access.name.text === "catch" && ts.isCallExpression(access.parent)).toBe(true);
      // 거부 처리기는 사유를 supervisor.log에 남긴다 — 빈 .catch()·`() => {}`는 거부를 조용히 버린다.
      const handler = (access.parent as ts.CallExpression).arguments[0];
      expect(handler !== undefined && (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))).toBe(true);
      if (handler === undefined || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) continue;
      expect(handler.parameters.length).toBeGreaterThan(0);
      const logs = findAll(handler.body, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "appendSupervisorLog");
      expect(logs.length).toBeGreaterThan(0);
    }
  });

  // pg 클라이언트 같은 런타임 의존이 생기면 app.asar에 node_modules가 실린다. 패키징 단계의 check-bundle.mjs도 같은 것을 본다.
  it("desktop/package.json has no runtime dependencies", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8")) as { dependencies?: object };
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  });
});
