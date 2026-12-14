import * as path from "path";
import { describe, expect, it } from "vitest";
import { electronImports, moduleImports, readSrc, srcFiles } from "./source";

/**
 * electron을 값으로 가져올 수 있는 파일. 나머지는 `import type`만 쓴다 — 그래야 vitest(평범한 Node)가 불러
 * 테스트할 수 있다. 판단을 이 다섯 밖의 모듈로 빼고, 이 다섯에는 electron 잎과 배선만 둔다.
 */
const ELECTRON_VALUE_ALLOWED = [
  "main.ts",
  "windows/menu.ts",
  "windows/migration-window.ts",
  "windows/permissions.ts",
  "windows/shell-window.ts",
];

describe("electron 값 import", () => {
  it("허용 목록 밖의 src는 electron을 type으로만 가져온다", () => {
    const offenders = srcFiles()
      .filter((f) => !ELECTRON_VALUE_ALLOWED.includes(f))
      .flatMap((f) =>
        electronImports(readSrc(f))
          .filter((i) => i.kind === "value")
          .map((i) => `${f}: ${i.text}`),
      );
    expect(offenders).toEqual([]);
  });

  it("허용 목록 밖의 src는 허용 목록의 파일을 type으로만 가져온다", () => {
    // 값으로 가져오면 그 파일의 electron import가 따라와 vitest가 이 모듈을 못 부른다.
    const offenders = srcFiles()
      .filter((f) => !ELECTRON_VALUE_ALLOWED.includes(f))
      .flatMap((f) =>
        moduleImports(readSrc(f))
          .filter((i) => i.kind === "value" && i.specifier.startsWith("."))
          // TS는 `./x.js`를 `./x.ts`로 해석한다 — 확장자를 떼고 비교한다.
          .filter((i) =>
            ELECTRON_VALUE_ALLOWED.includes(`${path.posix.join(path.posix.dirname(f), i.specifier).replace(/\.(js|ts)$/, "")}.ts`),
          )
          .map((i) => `${f}: ${i.text}`),
      );
    expect(offenders).toEqual([]);
  });

  it("src에는 .ts 말고 실행 파일이 없다 — 있으면 이 검사 밖으로 샌다", () => {
    expect(srcFiles({ allExtensions: true }).filter((f) => !f.endsWith(".ts"))).toEqual([]);
  });

  it("허용 목록의 파일은 실제로 있고 electron을 값으로 쓴다", () => {
    const files = srcFiles();
    for (const f of ELECTRON_VALUE_ALLOWED) {
      expect(files, f).toContain(f);
      expect(
        electronImports(readSrc(f)).some((i) => i.kind === "value"),
        f,
      ).toBe(true);
    }
  });
});
