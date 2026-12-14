import { describe, expect, it } from "vitest";
import { countCalls, electronImports, srcFiles, stripComments } from "./source";

describe("stripComments", () => {
  it("주석은 지우고 문자열 속 //는 남긴다", () => {
    const out = stripComments('const u = "http://x"; // preload\n/* ipcMain */ f();');
    expect(out).toContain('"http://x"');
    expect(out).toContain("f()");
    expect(out).not.toContain("preload");
    expect(out).not.toContain("ipcMain");
  });

  it("템플릿 리터럴과 작은따옴표 속 주석 기호도 문자열로 본다", () => {
    const out = stripComments("const a = `/* x */ ${b}`; const c = '// y';");
    expect(out).toContain("`/* x */ ${b}`");
    expect(out).toContain("'// y'");
  });

  it("정규식 리터럴 속 따옴표가 뒤의 주석 판정을 망치지 않는다", () => {
    const out = stripComments("const re = /['\"]/g; // preload\nf();");
    expect(out).not.toContain("preload");
    expect(out).toContain("f()");
  });

  it("인자 자리의 주석도 지운다", () => {
    expect(stripComments("f(/* preload */);")).not.toContain("preload");
  });

  it("연속된 주석을 모두 지운다", () => {
    expect(stripComments("/* a */ /* b */ const x = 1;")).not.toMatch(/\/\*/);
    expect(stripComments("// a\n// b\nconst x = 1;")).not.toContain("// b");
  });

  it("주석 자리를 공백으로 바꿔 토큰을 붙이지 않고 줄바꿈을 남긴다", () => {
    expect(stripComments("foo/* x */bar();")).not.toContain("foobar");
    expect(stripComments("return/* x\ny */foo();")).toContain("\n");
  });

  it("JSDoc 블록을 지운다", () => {
    expect(stripComments("/**\n * preload\n */\nexport const x = 1;")).not.toContain("preload");
  });
});

describe("electronImports", () => {
  it("여러 줄 값 import를 찾는다", () => {
    expect(electronImports('import {\n  app,\n  BrowserWindow,\n} from "electron";')).toEqual([
      expect.objectContaining({ kind: "value" }),
    ]);
  });

  it("type과 값이 섞이면 값 import다", () => {
    expect(electronImports('import { session, shell, type BrowserWindow } from "electron";')).toEqual([
      expect.objectContaining({ kind: "value" }),
    ]);
  });

  it("이름이 모두 type이면 type import다", () => {
    expect(electronImports('import { type A, type B } from "electron";')).toEqual([
      expect.objectContaining({ kind: "type" }),
    ]);
    expect(electronImports('import type { A } from "electron";')).toEqual([expect.objectContaining({ kind: "type" })]);
  });

  it("주석 속 import는 세지 않는다", () => {
    expect(electronImports('// import { app } from "electron";')).toEqual([]);
  });

  it("electron을 다시 내보내거나 동적으로 불러오면 값으로 센다", () => {
    expect(electronImports('export { app } from "electron";')).toEqual([expect.objectContaining({ kind: "value" })]);
    expect(electronImports('const e = await import("electron");')).toEqual([expect.objectContaining({ kind: "value" })]);
  });

  it("electron 서브경로도 electron이다", () => {
    expect(electronImports('import { app } from "electron/main";')).toEqual([expect.objectContaining({ kind: "value" })]);
  });

  it("import = require와 감싼 인자도 값으로 센다", () => {
    for (const code of [
      'import e = require("electron");',
      "const e = require(`electron`);",
      'const e = require(("electron"));',
      'const e = require("electron" as string);',
      'const e = (require)("electron");',
      'const e = module.require("electron");',
    ]) {
      expect(electronImports(code), code).toEqual([expect.objectContaining({ kind: "value" })]);
    }
  });

  it("type만 다시 내보내면 type이다", () => {
    expect(electronImports('export { type BrowserWindow } from "electron";')).toEqual([
      expect.objectContaining({ kind: "type" }),
    ]);
    expect(electronImports('import type E = require("electron");')).toEqual([expect.objectContaining({ kind: "type" })]);
  });

  it("다른 모듈 import는 세지 않는다", () => {
    expect(electronImports('import { app } from "electron-store";\nimport * as fs from "fs";')).toEqual([]);
  });
});

describe("countCalls", () => {
  it("주석 밖의 등장만 센다", () => {
    expect(countCalls('a.onBeforeRequest(x); // onBeforeRequest(', "onBeforeRequest(")).toBe(1);
  });
});

describe("srcFiles", () => {
  it("src 기준 상대 경로를 돌려준다", () => {
    const files = srcFiles();
    expect(files).toContain("main.ts");
    expect(files).toContain("windows/menu.ts");
  });
});
