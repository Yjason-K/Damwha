import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { NAMESPACES } from "@/shared/i18n/create-i18n";
import { en } from "@/shared/i18n/locales/en";
import { ko } from "@/shared/i18n/locales/ko";

/**
 * 주석으로만 적혀 있던 fe 안의 구조 규칙을 소스를 읽어 지킨다(#187). 런타임을 넘는 대조는
 * 상대 패키지의 구조 테스트(be structure.spec, desktop peers.test, worker test_structure)에 있다.
 */
const FE = join(import.meta.dirname, "..");
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}
const read = (rel: string) => readFileSync(join(FE, rel), "utf8");

/** `/* *\/` 블록과 줄 앞에서 시작하는 `//` 주석을 지운다 — 아래 검사들이 주석 속 예시에 걸리지 않게. */
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/**
 * 이름이 `names`인 프로퍼티에 값을 쓰는 자리를 TypeScript AST로 모은다: `x.name = …`·`x["name"] = …`,
 * 객체 리터럴의 `name: …`·`{ name }`, 클래스 필드 선언. 읽기와 타입 선언은 세지 않는다.
 * 각 자리는 `<이름>@<가장 가까운 함수·메서드·필드·변수 이름>`으로 돌려준다.
 */
function propertyWrites(rel: string, names: string[]): string[] {
  const sf = ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true);
  const want = new Set(names);
  const owner = (node: ts.Node): string => {
    for (let n = node.parent; n; n = n.parent) {
      if (
        (ts.isMethodDeclaration(n) ||
          ts.isFunctionDeclaration(n) ||
          ts.isPropertyDeclaration(n) ||
          ts.isVariableDeclaration(n)) &&
        n.name &&
        ts.isIdentifier(n.name)
      )
        return n.name.text;
    }
    return "(top)";
  };
  const keyOf = (n: ts.Node): string | null =>
    ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : null;
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    let name: string | null = null;
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const l = n.left;
      if (ts.isPropertyAccessExpression(l)) name = l.name.text;
      else if (ts.isElementAccessExpression(l))
        name = keyOf(l.argumentExpression);
    } else if (ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) {
      name = keyOf(n.name);
    } else if (ts.isShorthandPropertyAssignment(n)) {
      name = n.name.text;
    }
    if (name !== null && want.has(name)) {
      // 클래스 필드는 자기 이름이 owner가 되지 않게 부모에서 찾는다
      out.push(`${name}@${ts.isPropertyDeclaration(n) ? "(field)" : owner(n)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function one(text: string, re: RegExp, what: string): string {
  const all = [
    ...text.matchAll(new RegExp(re.source, `${re.flags.replace("g", "")}g`)),
  ];
  if (all.length !== 1)
    throw new Error(`${what}: 매치 ${all.length}개 — ${re}`);
  return all[0][1];
}

describe("라이브 녹음 레코더", () => {
  const recorder = code("src/features/meeting/lib/live-recorder.ts");

  it("status.sealed·sealedByServer는 생성자 초기값과 setSealed에서만 정한다", () => {
    expect(
      propertyWrites("src/features/meeting/lib/live-recorder.ts", [
        "sealed",
        "sealedByServer",
      ]).sort(),
    ).toEqual([
      "sealed@setSealed",
      "sealed@status",
      "sealedByServer@setSealed",
      "sealedByServer@status",
    ]);
    // 초기값: 사유 없음 = 서버가 닫지 않음
    const init = one(
      recorder,
      /\n {2}status: RecorderStatus = \{([\s\S]*?)\n {2}\};/,
      "status 초기값",
    );
    expect(init).toMatch(/^\s+sealed: null,$/m);
    expect(init).toMatch(/^\s+sealedByServer: false,$/m);
    // 파생 관계: 서버가 닫았는가 = 사유가 있는가
    const setter = one(
      recorder,
      /\n {2}private setSealed\([^)]*\) \{([\s\S]*?)\n {2}\}/,
      "setSealed",
    );
    expect(setter).toMatch(/^\s+sealedByServer: sealed !== null,$/m);
  });

  it("레코더의 onStatus 슬롯은 live-session이 한 번만 세운다", () => {
    const files = walk(join(FE, "src")).map((f) => f.slice(FE.length + 1));
    expect(files.length).toBeGreaterThan(100);
    const writes = files
      .flatMap((f) => propertyWrites(f, ["onStatus"]).map((w) => `${f} ${w}`))
      .sort(); // readdir 순서는 파일시스템마다 다르다
    // 레코더 클래스의 필드 선언과 prepareLiveRecorder의 대입 하나. 객체 리터럴·Object.assign·
    // 대괄호로 덮는 것도 여기 걸린다.
    expect(writes).toEqual([
      "src/features/meeting/lib/live-recorder.ts onStatus@(field)",
      "src/features/meeting/lib/live-session.ts onStatus@prepareLiveRecorder",
    ]);
  });

  it("회의 생성 POST 상한은 녹음 요청 상한과 같다", () => {
    const n = (s: string) => Number(s.replace(/_/g, ""));
    expect(
      n(
        one(
          code("src/features/meeting/lib/start-live.ts"),
          /export const CREATE_MEETING_TIMEOUT_MS = ([\d_]+);/,
          "CREATE",
        ),
      ),
    ).toBe(
      n(
        one(
          code("src/features/meeting/api/live.ts"),
          /const REQUEST_TIMEOUT_MS = ([\d_]+);/,
          "REQUEST",
        ),
      ),
    );
  });
});

describe("앱 마크", () => {
  // brand-mark.tsx와 favicon.svg는 같은 128×128 도형이다(DESIGN·fe/CLAUDE.md "여섯 군데"). 래스터는 여기서 못 본다.
  // 여는·닫는 태그를 순서대로 모두 본다(요소 종류 무관, 그룹 경계 포함). <svg>의 속성은 두 파일의
  // 쓰임이 달라(className·aria 등) 빼고, viewBox만 따로 비교한다.
  const shapes = (svg: string) =>
    [...svg.matchAll(/<(\/?)(\w+)\b([^>]*?)(\/?)>/g)].map((m) => {
      const tag = `${m[1]}${m[2]}${m[4]}`;
      if (m[2] === "svg") return [tag, {}] as const;
      const attrs = Object.fromEntries(
        [...m[3].matchAll(/([\w-]+)=(?:"([^"]*)"|\{([^}]*)\})/g)].map((a) => [
          a[1],
          a[2] ?? `{${a[3]}}`,
        ]),
      );
      return [tag, attrs] as const;
    });

  it("brand-mark.tsx의 도형·색은 favicon.svg와 같다", () => {
    const tsx = read("src/shared/ui/brand-mark.tsx");
    const consts = Object.fromEntries(
      [...tsx.matchAll(/^const (\w+) = "(#[0-9A-Fa-f]{6})";/gm)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    const jsx = one(tsx, /(<svg[\s\S]*?<\/svg>)/, "brand-mark svg").replace(
      /\{(\w+)\}/g,
      (_, k: string) => {
        if (!(k in consts)) return `{${k}}`;
        return `"${consts[k]}"`;
      },
    );
    const ico = read("public/favicon.svg");
    expect(one(jsx, /viewBox="([^"]+)"/, "tsx viewBox")).toBe(
      one(ico, /viewBox="([^"]+)"/, "svg viewBox"),
    );
    // 두 루트 <svg>에는 그림을 바꾸는 속성(transform·fill 등)이 없다 — 비교에서 빼는 대신 여기서 묶는다
    const rootAttrs = (svg: string, what: string) =>
      [...one(svg, /<svg\b([^>]*)>/, what).matchAll(/([\w-]+)=/g)]
        .map((m) => m[1])
        .sort();
    expect(rootAttrs(ico, "favicon <svg>")).toEqual([
      "aria-label",
      "role",
      "viewBox",
      "xmlns",
    ]);
    expect(rootAttrs(jsx, "brand-mark <svg>")).toEqual([
      "aria-hidden",
      "className",
      "height",
      "viewBox",
      "width",
    ]);
    const a = shapes(jsx);
    expect(a.filter(([t]) => t === "rect/")).toHaveLength(6);
    expect(a).toEqual(shapes(ico));
  });
});

describe("i18n", () => {
  // 새 네임스페이스는 ko·en 사전과 NAMESPACES 셋에 함께 더한다 — 한쪽만 더하면 런타임에 키가 그대로 나온다.
  it("ko·en 최상위 키와 NAMESPACES는 같은 집합이다", () => {
    const sorted = (xs: Iterable<string>) => [...xs].sort();
    expect(sorted(Object.keys(en))).toEqual(sorted(Object.keys(ko)));
    expect(sorted(NAMESPACES)).toEqual(sorted(Object.keys(ko)));
  });
});
