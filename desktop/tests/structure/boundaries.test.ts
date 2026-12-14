import ts from "typescript";
import { describe, expect, it } from "vitest";
import { moduleImports, readSrc, srcFiles, stripComments } from "./source";

describe("import 경계", () => {
  // 감독자는 DB·`ps`에 닿는 방법을 모른다 — 그 배선은 main.ts가 deps(readModelReadiness·reapOwnOnce)로 준다.
  it("services/supervisor.ts는 진단·실패·준비도·타입만 가져온다", () => {
    const allowed = ["../diagnostics/causes", "../diagnostics/stderr", "./failure", "./model-readiness", "./types"];
    const specifiers = moduleImports(readSrc("services/supervisor.ts")).map((i) => i.specifier);
    expect(specifiers.filter((s) => !allowed.includes(s))).toEqual([]);
    // 문자열을 조합하거나 별칭을 거친 로더는 위 목록이 못 본다 — 감독자에는 로더 자체가 없어야 한다.
    expect(stripComments(readSrc("services/supervisor.ts"))).not.toMatch(/\brequire\b|\bimport\s*\(|\bcreateRequire\b/);
  });

  // 자식 env의 합성 순서가 계약이다. 런처가 조각을 직접 합치면 순서가 갈린다(config.ts의 childEnv 주석).
  it("sanitizeChildEnv·appOwnedChildEnv는 config/config.ts 밖에서 부르지 않는다", () => {
    // 호출뿐 아니라 이름이 나오는 것 자체를 막는다 — `import { sanitizeChildEnv as clean }`·콜백 전달도 같은 합성이다.
    const offenders = srcFiles()
      .filter((f) => f !== "config/config.ts")
      .filter((f) => /\b(sanitizeChildEnv|appOwnedChildEnv)\b/.test(stripComments(readSrc(f))));
    expect(offenders).toEqual([]);
  });

  it("회의 감지 상태 기계는 시간을 deps(setTimer·now)로만 쓴다", () => {
    expect(stripComments(readSrc("app/meeting-detection.ts"))).not.toMatch(
      /\b(setTimeout|setInterval|setImmediate|hrtime)\b|\bDate\s*\.\s*now\b|\bnew\s+Date\b|\bperformance\s*\.\s*now\b|\bAbortSignal\s*\.\s*timeout\b/,
    );
  });
});

const SECURITY_KEYS = [
  "nodeIntegration",
  "nodeIntegrationInWorker",
  "nodeIntegrationInSubFrames",
  "sandbox",
  "contextIsolation",
  "webSecurity",
] as const;
/** 렌더러 격리를 푸는 값. 이 키들은 안전한 boolean 리터럴만 허용한다. */
const UNSAFE: Record<(typeof SECURITY_KEYS)[number], string> = {
  nodeIntegration: "true",
  nodeIntegrationInWorker: "true",
  nodeIntegrationInSubFrames: "true",
  sandbox: "false",
  contextIsolation: "false",
  webSecurity: "false",
};

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) {
    e = e.expression;
  }
  return e;
}

/**
 * `new BrowserWindow(…)`마다 렌더러 격리를 검사할 수 없거나 푸는 이유. 빈 배열이면 안전하다.
 * 옵션과 `webPreferences`는 직접 쓴 객체 리터럴이어야 하고, `webPreferences` 안에 spread·shorthand·계산된 키·접근자가
 * 없어야 하며, 바깥 spread는 그 뒤의 `webPreferences`가 덮어야 하고 바깥 계산된 키가 없어야 한다 — 그래야 값을
 * 정적으로 읽을 수 있다.
 */
function windowProblems(): { at: string; problems: string[] }[] {
  const out: { at: string; problems: string[] }[] = [];
  for (const file of srcFiles()) {
    const sf = ts.createSourceFile(file, readSrc(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "BrowserWindow") {
        const at = `${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
        const problems: string[] = [];
        const arg = node.arguments?.[0] === undefined ? undefined : unwrap(node.arguments[0]);
        if (arg === undefined || !ts.isObjectLiteralExpression(arg)) {
          problems.push("옵션이 객체 리터럴이 아니다");
        } else {
          // 바깥 spread는 그 뒤에 직접 쓴 webPreferences가 덮을 때만 허용한다(위치·크기 spread가 그렇다).
          // 계산된 키는 무엇을 넣는지 읽을 수 없다.
          const props = [...arg.properties];
          const isPrefs = (p: ts.ObjectLiteralElementLike) =>
            p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "webPreferences";
          props.forEach((p, i) => {
            if (ts.isSpreadAssignment(p) && !props.slice(i + 1).some(isPrefs)) problems.push(`덮이지 않는 spread: ${p.getText(sf)}`);
            if (p.name !== undefined && ts.isComputedPropertyName(p.name)) problems.push(`계산된 키: ${p.getText(sf)}`);
          });
          for (const p of props) {
            if (!isPrefs(p)) continue;
            const init = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : undefined;
            if (init === undefined || !ts.isObjectLiteralExpression(init)) {
              problems.push("webPreferences가 직접 쓴 객체 리터럴이 아니다");
              continue;
            }
            for (const q of init.properties) {
              if (!ts.isPropertyAssignment(q) || !(ts.isIdentifier(q.name) || ts.isStringLiteral(q.name))) {
                problems.push(`webPreferences에 읽을 수 없는 속성: ${q.getText(sf)}`);
                continue;
              }
              const key = q.name.text;
              const value = unwrap(q.initializer).getText(sf);
              if (key === "preload") problems.push("preload");
              if ((SECURITY_KEYS as readonly string[]).includes(key)) {
                if (value !== "true" && value !== "false") problems.push(`${key}가 boolean 리터럴이 아니다: ${value}`);
                else if (value === UNSAFE[key as (typeof SECURITY_KEYS)[number]]) problems.push(`${key}: ${value}`);
              }
            }
          }
        }
        out.push({ at, problems });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

describe("창 옵션", () => {
  // 렌더러는 Node·main에 닿지 않는다 — preload·IPC가 없고, 경계는 Electron 기본값(sandbox·contextIsolation 켬)이다.
  it("어떤 창도 렌더러 격리를 풀지 않고, 그 사실을 정적으로 읽을 수 있다", () => {
    const windows = windowProblems();
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.filter((w) => w.problems.length > 0)).toEqual([]);
  });
});
