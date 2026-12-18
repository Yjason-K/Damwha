// 문구는 src/i18n/en.ts·ko.ts에만 둔다(README). .astro에 사용자에게 보이는 단어를 직접 쓰면 한쪽 언어에만
// 나타난다. 템플릿은 TSX로, 프론트매터는 TS로 읽어 보이는 자리의 리터럴을 찾는다.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
/** 한글은 한 글자(`홈`)도 문구다. */
const WORD = /\p{Script=Hangul}|\p{L}{2,}/u;
/** 번역하지 않는 이름. */
const BRAND = ["Damwha", "담화"];
/** 프론트매터 객체에서 문구가 아닌 값의 키(JSON-LD 분류값, 앵커 id). */
const NON_COPY_KEYS = new Set(["id", "operatingSystem", "applicationCategory"]);
const VISIBLE_ATTRS = new Set(["aria-label", "alt", "title", "placeholder"]);

const isCopy = (s) => WORD.test(BRAND.reduce((acc, b) => acc.replaceAll(b, ""), s)) && !/^https?:\/\//.test(s);

function astroFiles(dir = SRC) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? astroFiles(p) : p.endsWith(".astro") ? [p] : [];
  });
}

function split(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const template = (m ? text.slice(m[0].length) : text)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "");
  return { frontmatter: m ? m[1] : "", template };
}

/** 식이 그대로 렌더될 때 화면에 나가는 리터럴(조건식 가지, &&·||·?? 피연산자, 괄호, 프론트매터 const를 거친 이름). */
function rendered(e, consts = new Map()) {
  const r = (x) => rendered(x, consts);
  if (ts.isIdentifier(e) && consts.has(e.text)) {
    const init = consts.get(e.text);
    consts.delete(e.text); // 자기 참조 순환을 막는다.
    try {
      return r(init);
    } finally {
      consts.set(e.text, init);
    }
  }
  if (ts.isParenthesizedExpression(e)) return r(e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isTemplateExpression(e)) {
    return [e.head.text, ...e.templateSpans.flatMap((s) => [...r(s.expression), s.literal.text])];
  }
  if (ts.isConditionalExpression(e)) return [...r(e.whenTrue), ...r(e.whenFalse)];
  const joins = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken];
  if (ts.isBinaryExpression(e) && joins.includes(e.operatorToken.kind)) {
    return [...r(e.left), ...r(e.right)];
  }
  return [];
}

/** 프론트매터 최상위 `const 이름 = 식`. 템플릿의 `{이름}`이 리터럴로 풀리는지 볼 때 쓴다. */
function constsOf(frontmatter) {
  const sf = ts.createSourceFile("f.ts", frontmatter, ts.ScriptTarget.Latest, true);
  const out = new Map();
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) out.set(d.name.text, d.initializer);
  }
  return out;
}

function templateHits(template, consts = new Map()) {
  const rendered_ = (e) => rendered(e, consts);
  const sf = ts.createSourceFile("t.tsx", `<>${template}</>`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // 이 검사기는 템플릿을 TSX로 읽는다. Astro에선 되지만 TSX에선 안 되는 글자(텍스트 속 `>`·`{`)는 `&gt;`·`{"{"}`로 쓴다.
  expect(sf.parseDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")), "템플릿을 TSX로 읽지 못했다").toEqual([]);
  const hits = [];
  const visit = (n) => {
    if (ts.isJsxText(n) && isCopy(n.text)) hits.push(`text ${n.text.trim()}`);
    if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      for (const s of rendered_(n.expression)) if (isCopy(s)) hits.push(`{${s}}`);
    }
    if (ts.isJsxAttribute(n) && VISIBLE_ATTRS.has(n.name.getText(sf)) && n.initializer) {
      const init = n.initializer;
      const values = ts.isStringLiteral(init) ? [init.text] : init.expression ? rendered_(init.expression) : [];
      for (const s of values) if (isCopy(s)) hits.push(`${n.name.getText(sf)}="${s}"`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

/** 사전 값을 담는 배열·객체(원소나 속성 값에 사전 참조가 있는 것)의 문자열 리터럴. 사전 변수는 이름으로 찾지 않고 흐름으로 찾는다. */
function frontmatterHits(frontmatter) {
  const sf = ts.createSourceFile("f.ts", frontmatter, ts.ScriptTarget.Latest, true);
  const dict = new Set();
  const rootOf = (e) => {
    while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) e = e.expression;
    return ts.isIdentifier(e) ? e.text : null;
  };
  const fromDict = (e) => {
    if (!e) return false;
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "getDictionary") return true;
    if (ts.isObjectLiteralExpression(e)) return e.properties.some((p) => ts.isSpreadAssignment(p) && fromDict(p.expression));
    return dict.has(rootOf(e));
  };
  // Props의 Dictionary 타입 멤버(`t: Dictionary`)는 Astro.props에서 구조 분해된다.
  const typed = new Set();
  const collect = (n) => {
    if (ts.isPropertySignature(n) && n.type?.getText(sf) === "Dictionary") typed.add(n.name.getText(sf));
    if (ts.isVariableDeclaration(n)) {
      if (ts.isIdentifier(n.name) && fromDict(n.initializer)) dict.add(n.name.text);
      if (ts.isObjectBindingPattern(n.name) && n.initializer?.getText(sf) === "Astro.props") {
        for (const el of n.name.elements) if (typed.has(el.name.getText(sf))) dict.add(el.name.getText(sf));
      }
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);
  collect(sf); // 선언 순서와 무관하게 별칭 사슬을 한 번 더 푼다.

  const holds = (n) =>
    (ts.isArrayLiteralExpression(n) && n.elements.some((e) => fromDict(e))) ||
    (ts.isObjectLiteralExpression(n) && n.properties.some((p) => ts.isPropertyAssignment(p) && fromDict(p.initializer)));
  // 표의 한 행을 통째로 리터럴로 바꿔도 옆 행이 사전을 담으면 같은 표다.
  const checked = (n) => holds(n) || (ts.isArrayLiteralExpression(n.parent) && n.parent.elements.some(holds));
  const hits = [];
  const visit = (n) => {
    if (ts.isArrayLiteralExpression(n) && checked(n)) {
      for (const e of n.elements) for (const s of rendered(e)) if (isCopy(s)) hits.push(`[${s}]`);
    }
    if (ts.isObjectLiteralExpression(n) && checked(n)) {
      for (const p of n.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const key = p.name.getText(sf).replace(/^["']|["']$/g, "");
        if (NON_COPY_KEYS.has(key) || key.startsWith("@")) continue;
        for (const s of rendered(p.initializer)) if (isCopy(s)) hits.push(`${key}: ${s}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { hits, dict: [...dict] };
}

describe(".astro에 사용자에게 보이는 리터럴 문구가 없다", () => {
  const files = astroFiles();

  it("site/src의 .astro를 모두 훑는다", () => {
    expect(files.length).toBeGreaterThanOrEqual(20);
  });

  it.each(files.map((f) => [relative(SRC, f), f]))("%s", (_, f) => {
    const { frontmatter, template } = split(readFileSync(f, "utf8"));
    expect([...templateHits(template, constsOf(frontmatter)), ...frontmatterHits(frontmatter).hits]).toEqual([]);
  });

  it("검사기는 태그 텍스트·보이는 속성·식·사전 배열 리터럴을 잡고 브랜드명·URL·클래스는 넘긴다", () => {
    expect(templateHits(`<p>Install now</p><a aria-label="Home">{t.x}</a><b>{ok ? "Yes" : t.no}</b><i class="text-sm">Damwha ·</i>`)).toEqual([
      "text Install now",
      'aria-label="Home"',
      "{Yes}",
    ]);
    const consts = constsOf(`const heading = "Install manually";\nconst label = ok ? t.a : "홈";\nconst n = 3;`);
    expect(templateHits(`<h2>{heading}</h2><a title={label}>{n}</a>`, consts)).toEqual(["{Install manually}", 'title="홈"']);
    const fm = `import { getDictionary } from "../i18n";\nconst t = getDictionary(lang);\nconst c = t.cliPage;\nconst rows = [[c.a, "https://x.dev"], ["Install manually", c.b], ["Source", "https://y.dev"], [\`Install now\`, c.d], [lang === "en" ? c.e : "Get it", c.f], [c.g + " (recommended)", c.h], [\`\${ok ? c.i : "Try it"}\`, c.j]];\nconst o = { id: "faq", title: c.t, lede: "Read this" };`;
    const r = frontmatterHits(fm);
    expect(r.dict.sort()).toEqual(["c", "t"]);
    expect(r.hits).toEqual(["[Install manually]", "[Source]", "[Install now]", "[Get it]", "[ (recommended)]", "[Try it]", "lede: Read this"]);
  });
});
