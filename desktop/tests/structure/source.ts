import * as fs from "fs";
import * as path from "path";
import ts from "typescript";

const SRC = path.join(__dirname, "..", "..", "src");

const RUNNABLE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/**
 * `desktop/src` 아래 `*.ts`의 src 기준 상대 경로(`/` 구분), 정렬. 이름에 `.test.`가 들어 있어도 빼지 않는다 —
 * src 안의 것은 모두 앱 코드다. `allExtensions`면 `.ts` 밖의 실행 파일(js·tsx·mts 등)도 모은다.
 */
export function srcFiles(opts: { allExtensions?: boolean } = {}): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (opts.allExtensions === true ? RUNNABLE.test(entry.name) : entry.name.endsWith(".ts")) {
        out.push(path.relative(SRC, full).split(path.sep).join("/"));
      }
    }
  };
  walk(SRC);
  return out.sort();
}

export function readSrc(rel: string): string {
  return fs.readFileSync(path.join(SRC, rel), "utf8");
}

function parse(text: string): ts.SourceFile {
  return ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/**
 * `//`·`/* *\/` 주석을 공백으로 바꾼 코드(줄바꿈은 남긴다 — 토큰이 붙거나 줄이 합쳐지지 않는다). TypeScript 파서로
 * 토큰 사이의 주석 범위를 모으므로 문자열·템플릿·정규식 리터럴 안의 주석 기호는 그대로 남는다.
 */
export function stripComments(text: string): string {
  const sf = parse(text);
  const ranges = new Map<number, number>();
  // 반환값이 없어야 한다 — forEach…CommentRange는 콜백이 truthy를 돌려주면 거기서 멈춘다.
  const add = (pos: number, end: number): void => {
    ranges.set(pos, end);
  };
  const visit = (node: ts.Node) => {
    ts.forEachLeadingCommentRange(text, node.getFullStart(), add);
    ts.forEachTrailingCommentRange(text, node.getEnd(), add);
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  let out = "";
  let at = 0;
  for (const [pos, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (pos < at) continue;
    out += text.slice(at, pos) + text.slice(pos, end).replace(/[^\r\n]/g, " ");
    at = end;
  }
  return out + text.slice(at);
}

export interface ModuleImport {
  specifier: string;
  kind: "value" | "type";
  text: string;
}

function unwrap(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isTypeAssertionExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e)
  ) {
    e = e.expression;
  }
  return e;
}

function staticString(e: ts.Expression | undefined): string | null {
  if (e === undefined) return null;
  const u = unwrap(e);
  return ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u) ? u.text : null;
}

/** `import(…)`, `require(…)`, `module.require(…)` — 감싼 괄호·단언을 벗기고 본다. */
function isLoader(callee: ts.Expression): boolean {
  const u = unwrap(callee);
  if (u.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (ts.isIdentifier(u)) return u.text === "require";
  return ts.isPropertyAccessExpression(u) && ts.isIdentifier(u.expression) && u.expression.text === "module" && u.name.text === "require";
}

/**
 * 모듈을 가져오는 모든 문 — `import`, `export … from`, `import x = require(…)`, `import(…)`, `require(…)`, `module.require(…)`.
 * 이름이 전부 `type`이거나 문 자체가 `type`이면 type, 그 밖은 값이다.
 */
export function moduleImports(code: string): ModuleImport[] {
  const sf = parse(code);
  const found: ModuleImport[] = [];
  const push = (specifier: string | null, typeOnly: boolean, node: ts.Node) => {
    if (specifier !== null) found.push({ specifier, kind: typeOnly ? "type" : "value", text: node.getText(sf) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      const typeOnly =
        clause !== undefined &&
        (clause.isTypeOnly ||
          (clause.name === undefined &&
            named !== undefined &&
            ts.isNamedImports(named) &&
            named.elements.length > 0 &&
            named.elements.every((e) => e.isTypeOnly)));
      push(staticString(node.moduleSpecifier), typeOnly, node);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      const named = node.exportClause;
      const typeOnly =
        node.isTypeOnly ||
        (named !== undefined && ts.isNamedExports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly));
      push(staticString(node.moduleSpecifier), typeOnly, node);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      push(staticString(node.moduleReference.expression), node.isTypeOnly, node);
    } else if (ts.isCallExpression(node) && isLoader(node.expression)) {
      push(staticString(node.arguments[0]), false, node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** `electron`과 그 서브경로(`electron/main` 등)를 가져오는 문. */
export function electronImports(code: string): ModuleImport[] {
  return moduleImports(code).filter((i) => i.specifier === "electron" || i.specifier.startsWith("electron/"));
}

/** 주석 밖에서 `needle`이 나오는 횟수. */
export function countCalls(code: string, needle: string): number {
  return stripComments(code).split(needle).length - 1;
}
