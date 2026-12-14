import * as fs from "fs";
import * as path from "path";
import ts from "typescript";

const SRC = path.join(__dirname, "..", "..", "src");

/** `desktop/src` 아래 `*.ts`의 src 기준 상대 경로(`/` 구분), 정렬. */
export function srcFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.includes(".test.")) {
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
 * `//`·`/* *\/` 주석을 지운 코드. TypeScript 파서로 토큰 사이의 주석 범위를 모아 지우므로 문자열·템플릿·정규식
 * 리터럴 안의 주석 기호는 그대로 남는다.
 */
export function stripComments(text: string): string {
  const sf = parse(text);
  const ranges = new Map<number, number>();
  const add = (pos: number, end: number) => ranges.set(pos, end);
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
    out += text.slice(at, pos);
    at = end;
  }
  return out + text.slice(at);
}

export interface ElectronImport {
  kind: "value" | "type";
  text: string;
}

const isElectron = (n: ts.Expression | undefined): boolean => n !== undefined && ts.isStringLiteral(n) && n.text === "electron";

/**
 * `electron`을 가져오는 문을 찾아 값·type으로 가른다 — `import`, `export … from`, `import("electron")`, `require("electron")`.
 * 이름이 전부 `type`이거나 `import type`이면 type, 그 밖은 값이다.
 */
export function electronImports(code: string): ElectronImport[] {
  const sf = parse(code);
  const found: ElectronImport[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && isElectron(node.moduleSpecifier)) {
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
      found.push({ kind: typeOnly ? "type" : "value", text: node.getText(sf) });
    } else if (ts.isExportDeclaration(node) && isElectron(node.moduleSpecifier)) {
      found.push({ kind: node.isTypeOnly ? "type" : "value", text: node.getText(sf) });
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      isElectron(node.arguments[0])
    ) {
      found.push({ kind: "value", text: node.getText(sf) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** 주석 밖에서 `needle`이 나오는 횟수. */
export function countCalls(code: string, needle: string): number {
  return stripComments(code).split(needle).length - 1;
}
