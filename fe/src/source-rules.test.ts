import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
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
    expect(recorder).not.toMatch(/\.sealed(ByServer)?\s*=[^=]/);
    const keys = [
      ...recorder.matchAll(/^\s+(sealed(?:ByServer)?)(?::[^;\n]*)?,\s*$/gm),
    ];
    const init = one(
      recorder,
      /\n {2}status: RecorderStatus = \{([\s\S]*?)\n {2}\};/,
      "status 초기값",
    );
    const setter = one(
      recorder,
      /\n {2}private setSealed\([^)]*\) \{([\s\S]*?)\n {2}\}/,
      "setSealed",
    );
    const inside = (body: string) =>
      [...body.matchAll(/^\s+(sealed(?:ByServer)?)(?::[^;\n]*)?,\s*$/gm)]
        .length;
    expect(inside(init)).toBe(2);
    expect(inside(setter)).toBe(2);
    expect(keys).toHaveLength(4);
  });

  it("레코더의 onStatus 슬롯은 live-session이 한 번만 세운다", () => {
    const files = walk(join(FE, "src")).map((f) => f.slice(FE.length + 1));
    expect(files.length).toBeGreaterThan(100);
    const hits = files.flatMap((f) =>
      [...code(f).matchAll(/\.onStatus\s*=[^=]/g)].map(() => f),
    );
    expect(hits).toEqual(["src/features/meeting/lib/live-session.ts"]);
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
  const shapes = (svg: string) =>
    [...svg.matchAll(/<(rect|path|g)\b([^>]*?)\/?>/g)].map((m) => {
      const attrs = Object.fromEntries(
        [...m[2].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]),
      );
      return [m[1], attrs] as const;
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
    const a = shapes(jsx);
    expect(a.filter(([t]) => t === "rect")).toHaveLength(6);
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
