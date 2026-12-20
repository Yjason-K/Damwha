// contracts는 be(Nest CJS)·fe(Vite ESM)·desktop·브라우저가 함께 쓴다. 의존성이 하나라도 생기면 그쪽 번들과
// 브라우저 이식성이 깨진다. 매니페스트와 소스의 모듈 참조를 모두 막고, 두 진입점이 각자의 빌드를 가리키는지 본다.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join, relative } = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");

const root = join(__dirname, "..");

test("package.json에 런타임 의존성이 없다", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
    assert.deepEqual(Object.keys(pkg[field] ?? {}), [], field);
  }
});

/** src 아래 .ts·.mts·.cts 전부(재귀) — tsconfig가 src 트리 전체를 빌드한다. */
const tsFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(join(dir, e.name)) : /\.[cm]?ts$/.test(e.name) ? [join(dir, e.name)] : [],
  );

test("src는 어떤 모듈도 참조하지 않는다(Node 내장 포함)", () => {
  const src = join(root, "src");
  const found = [];
  for (const file of tsFiles(src)) {
    const name = relative(src, file);
    const sf = ts.createSourceFile(name, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      const at = `${name}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) found.push(`${at} import`);
      else if (ts.isExportDeclaration(node) && node.moduleSpecifier) found.push(`${at} export from`);
      else if (ts.isImportTypeNode(node)) found.push(`${at} typeof import()`);
      else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push(`${at} import()`);
        else if (ts.isIdentifier(node.expression) && node.expression.text === "require") found.push(`${at} require()`);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(found, []);
});

test("require는 dist/cjs, import는 dist/esm으로 풀리고 둘 다 같은 값을 내놓는다", async () => {
  const cjsPath = require.resolve("@damwha/contracts");
  assert.ok(cjsPath.endsWith(join("dist", "cjs", "index.js")), cjsPath);
  const { resolveFromEsm } = await import(pathToFileURL(join(__dirname, "resolve-esm.mjs")).href);
  const esmUrl = resolveFromEsm("@damwha/contracts");
  assert.ok(esmUrl.endsWith("/dist/esm/index.js"), esmUrl);

  const cjs = require("@damwha/contracts");
  const esm = await import("@damwha/contracts");
  for (const mod of [cjs, esm]) {
    assert.deepEqual([...mod.SHARE_DURATION_DAYS], [...cjs.SHARE_DURATION_DAYS]);
    assert.equal(typeof mod.pickUiLanguage, "function");
  }
});
