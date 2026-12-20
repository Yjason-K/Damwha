import { describe, expect, it } from "vitest";
import { srcFiles } from "../structure/source";
import { FINISH_TIMEOUT_MS } from "../../src/app/detection-host";
import { APP_WORKER_PREFIX } from "../../src/config/config";
import { VITE_ORIGIN } from "../../src/dev/vite-origin";
import { CAUSES } from "../../src/diagnostics/causes";
import { STARTUP_FAILED } from "../../src/diagnostics/stderr";
import { UI_LANGUAGE_FILE } from "../../src/config/ui-language-store";
import { PACKAGED_PYTHON_IN_REPO } from "../../src/process/runtime-paths";
import { migrationCheckSkipped, pendingMigrations } from "../../src/services/api";
import { API_FILE_FIELDS, type ApiFile } from "../../src/services/api-file";
import { EMBED_WRITER, MODEL_READINESS_KEY, STALL_MS } from "../../src/services/model-readiness";
import { APP_ORIGIN } from "../../src/windows/origin";
import { parseReleaseTag } from "../../src/update/release-check";
import { releaseTagFor } from "../../scripts/lib/release-tag.mjs";
import ts from "typescript";
import { readSrc } from "../structure/source";
import { extractOne, readPeer, readPeerCode } from "./peer";

/**
 * main.ts createWindow의 `new BrowserWindow({…})`에 적힌 minWidth. 숫자 리터럴만 받는다 — 상수·식이면 소스로는
 * 값을 모르므로 던진다.
 */
function mainWindowMinWidth(): number {
  const sf = ts.createSourceFile("main.ts", readSrc("main.ts"), ts.ScriptTarget.Latest, true);
  const fn = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === "createWindow");
  if (fn?.body === undefined) throw new Error("main.ts에 createWindow가 없다");
  const news: ts.NewExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "BrowserWindow") news.push(n);
    ts.forEachChild(n, visit);
  };
  visit(fn.body);
  if (news.length !== 1) throw new Error(`createWindow의 new BrowserWindow가 ${news.length}개다`);
  const opts = news[0].arguments?.[0];
  if (opts === undefined || !ts.isObjectLiteralExpression(opts)) throw new Error("메인 창 옵션이 객체 리터럴이 아니다");
  // 펼친 객체가 뒤에서 minWidth를 덮을 수 있다 — 소스로 값을 읽으려면 옵션이 펼침 없이 적혀 있어야 한다.
  if (opts.properties.some(ts.isSpreadAssignment)) throw new Error("메인 창 옵션에 펼침(...)이 있다");
  const props = opts.properties.filter((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === "minWidth");
  if (props.length !== 1) throw new Error(`메인 창 옵션의 minWidth가 ${props.length}개다`);
  const p = props[0];
  if (!ts.isPropertyAssignment(p) || !ts.isNumericLiteral(p.initializer)) throw new Error("메인 창 minWidth가 숫자 리터럴이 아니다");
  return Number(p.initializer.text);
}

const num = (s: string) => Number(s.replace(/_/g, ""));
/** TS `export const NAME[: T] = "값";`(따옴표 종류 무관, 뒤에 연산이 붙으면 매치하지 않는다)의 문자열 값. */
const tsString = (text: string, name: string) =>
  extractOne(text, new RegExp(`(?:export\\s+)?const ${name}(?:\\s*:\\s*\\w+)?\\s*=\\s*["'\`]([^"'\`]+)["'\`]\\s*;`), name);
/** TS `export const NAME[: T] = 123_000;`의 숫자 값. */
const tsNumber = (text: string, name: string) =>
  num(extractOne(text, new RegExp(`(?:export\\s+)?const ${name}(?:\\s*:\\s*\\w+)?\\s*=\\s*([\\d_]+)\\s*;`), name));

describe("be·fe·cli·빌드 설정과 맞춰야 하는 값", () => {
  // BE의 기동 회수가 이 접두로 경계를 긋는다 — 한쪽만 바꾸면 회수가 조용히 아무것도 하지 않는다.
  it("앱 worker 신분 접두", () => {
    expect(APP_WORKER_PREFIX).toBe(tsString(readPeer("be/src/jobs/worker-identity.ts"), "APP_WORKER_PREFIX"));
  });

  it("모델 다운로드 무진행 판정 시간은 fe와 같다", () => {
    expect(STALL_MS).toBe(tsNumber(readPeer("fe/src/features/settings/lib/model-readiness.ts"), "MODEL_STALL_MS"));
  });

  it("model_readiness 행의 key·embed writer 이름은 be·fe 사본과 같다", () => {
    expect(MODEL_READINESS_KEY).toBe(tsString(readPeer("be/src/system/model-readiness.ts"), "MODEL_READINESS_KEY"));
    expect(EMBED_WRITER).toBe(tsString(readPeer("fe/src/features/settings/lib/model-readiness.ts"), "EMBED_WRITER"));
  });

  // 데스크톱의 마이그레이션 게이트가 API stdout의 이 두 경고로 판정한다(api.ts) — 문구가 바뀌면 게이트가 발화하지 않는다.
  it("be가 찍는 마이그레이션 경고 두 줄을 앱이 읽는다", () => {
    const db = readPeer("be/src/database/database.service.ts");
    const pending = extractOne(db, /logger\.warn\(\s*`(\$\{pending\.length\} pending migration[^`]*)`/, "pending 경고");
    const line = pending.replace("${pending.length}", "2").replace("${pending.join(', ')}", "028_x.sql, 029_y.sql");
    expect(pendingMigrations(line)).toEqual({ count: 2, names: "028_x.sql, 029_y.sql" });
    const skipped = extractOne(db, /logger\.warn\(\s*`(pending migration check skipped[^`]*)`/, "skipped 경고");
    expect(migrationCheckSkipped(skipped.replace("${reason}", "boom"))).toBe(true);
  });

  it("packaged 화면 origin은 be가 CORS로 받는 그 origin이다", () => {
    expect(APP_ORIGIN).toBe(tsString(readPeer("be/src/access/access-policy.ts"), "DESKTOP_APP_ORIGIN"));
  });

  it("api.json 필드는 CLI가 읽는 모양과 같다", () => {
    const body = extractOne(readPeer("cli/src/connection.ts"), /export interface ApiFile \{([^}]*)\}/, "cli ApiFile");
    // 이름만 맞고 타입이 다르면(예: port를 string으로 읽기) CLI가 앱이 쓴 파일을 거부한다 — 이름·타입을 같이 본다.
    const cli = Object.fromEntries([...body.matchAll(/(\w+)\s*:\s*(\w+)\s*;/g)].map((m) => [m[1], m[2]]));
    const sample: ApiFile = { port: 1, app_pid: 1, instance: "i", version: "v" };
    const desktop = Object.fromEntries(API_FILE_FIELDS.map((k) => [k, typeof sample[k]]));
    expect(cli).toEqual(desktop);
    expect(Object.keys(sample).sort()).toEqual([...API_FILE_FIELDS].sort());
  });

  it("CLI는 앱이 쓰는 화면 언어 파일을 같은 이름으로 읽는다", () => {
    const name = extractOne(readPeerCode("cli/src/messages.ts"), /readFile\(join\(userDataDir, '([^']+)'\)/, "cli 언어 파일");
    expect(name).toBe(UI_LANGUAGE_FILE);
  });

  it("fe의 업로드 디스크 부족 문구를 앱의 diskFull 원인이 알아본다", () => {
    // 문구를 고를 때 계약 대상인 앞부분으로 고르면 그 앞부분이 바뀐 문구를 놓친다 — 함수 본문의 원인 문장을 모두 본다.
    const body = extractOne(
      readPeer("fe/src/shared/api/client.ts"),
      /function diskFullMessage\([^)]*\): string \{([\s\S]*?)\n\}/,
      "fe diskFullMessage",
    );
    const phrases = [...body.matchAll(/`([^`]*남은 용량[^`]*)`/g)].map((m) => m[1]);
    expect(phrases).toHaveLength(2); // 필요 용량을 알 때·모를 때
    for (const p of phrases) expect(CAUSES.diskFull.match.test(p)).toBe(true);
  });

  it("API 부팅 실패 줄의 접두는 be/src/main.ts가 찍는 것과 같다", () => {
    const be = extractOne(readPeer("be/src/main.ts"), /Logger\.error\(`([a-z ]+:) \$\{/, "startup failed 로그");
    expect(STARTUP_FAILED).toBe(be);
  });

  it("dev 렌더러 origin의 포트는 fe Vite가 strictPort로 고정한 포트다", () => {
    const server = extractOne(readPeer("fe/vite.config.ts"), /\bserver:\s*\{([^}]*)\}/, "fe vite server");
    expect(new URL(VITE_ORIGIN).port).toBe(extractOne(server, /\bport:\s*(\d+)/, "server.port"));
    expect(extractOne(server, /\bstrictPort:\s*(\w+)/, "server.strictPort")).toBe("true");
  });

  it("감지 녹음의 finish 상한은 fe의 flush·drain·POST 상한의 합보다 길다", () => {
    const recorder = readPeer("fe/src/features/meeting/lib/live-recorder.ts");
    const flush = tsNumber(recorder, "FLUSH_ACK_TIMEOUT_MS");
    const drain = tsNumber(recorder, "DRAIN_TIMEOUT_MS");
    const post = tsNumber(readPeer("fe/src/features/meeting/api/live.ts"), "REQUEST_TIMEOUT_MS");
    expect(FINISH_TIMEOUT_MS).toBeGreaterThan(flush + drain + post);
  });

  // stop POST가 409면 fe가 빈 stop을 한 번 더 POST한다 — 최악 2+60+10+10=82초다 (#189-15).
  it("감지 녹음의 finish 상한은 409 재POST 경로까지 덮는다 (#189-15)", () => {
    const recorder = readPeer("fe/src/features/meeting/lib/live-recorder.ts");
    const post = tsNumber(readPeer("fe/src/features/meeting/api/live.ts"), "REQUEST_TIMEOUT_MS");
    expect(FINISH_TIMEOUT_MS).toBeGreaterThan(
      tsNumber(recorder, "FLUSH_ACK_TIMEOUT_MS") + tsNumber(recorder, "DRAIN_TIMEOUT_MS") + 2 * post,
    );
  });

  it("앱의 새 버전 조회는 릴리스 스크립트가 만드는 태그를 읽는다", () => {
    expect(parseReleaseTag(releaseTagFor("1.2.3"))).toEqual([1, 2, 3]);
  });

  it("저장소 안 packaged python 자리는 electron-builder 출력 자리다", () => {
    const yml = readPeer("desktop/electron-builder.yml");
    expect(extractOne(yml, /^\s+output:\s*["']?([^"'\s]+)["']?\s*$/m, "directories.output")).toBe(PACKAGED_PYTHON_IN_REPO[1]);
    expect(extractOne(yml, /^mac:\n\s+target:\s*["']?([^"'\s]+)["']?\s*$/m, "mac.target")).toBe("dir");
    expect(extractOne(yml, /^productName:\s*["']?([^"'\s]+)["']?\s*$/m, "productName")).toBe(PACKAGED_PYTHON_IN_REPO[3].replace(/\.app$/, ""));
    expect(PACKAGED_PYTHON_IN_REPO.slice(0, 3)).toEqual(["desktop", "out", "mac-arm64"]);
  });

  // 창이 AppShell보다 좁아지면 창 안에 가로 스크롤이 생긴다. main.ts는 electron을 값으로 import해 소스 글자로 읽는다.
  it("main window minWidth equals the fe AppShell min-w", () => {
    const fe = extractOne(readPeer("fe/src/app/app-shell.tsx"), /\bmin-w-\[(\d+)px\]/, "AppShell min-w");
    expect(mainWindowMinWidth()).toBe(Number(fe));
  });
});

/** `interface NAME { … }`의 필드 → 타입(주석을 걷어낸 코드, 공백 정규화). `?`는 키 끝에 남긴다. */
function interfaceFields(code: string, name: string): Map<string, string> {
  const body = extractOne(code, new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`), name);
  const out = new Map<string, string>();
  // 본문의 줄은 모두 `name: type;` 한 줄 필드여야 한다 — readonly·따옴표 키·여러 줄 타입이 섞이면
  // 그 필드만 조용히 빠지지 않게 멈춘다.
  for (const line of body.split("\n").filter((l) => l.trim() !== "")) {
    const m = /^\s*(\w+\??):\s*([^;]+);\s*$/.exec(line);
    if (!m) throw new Error(`${name}: 읽지 못한 줄 — ${line.trim()}`);
    out.set(m[1], m[2].replace(/\s+/g, " ").trim());
  }
  if (out.size === 0) throw new Error(`${name}: 필드를 못 읽었다`);
  return out;
}

describe("fe 렌더러와 맞춰야 하는 이름·모양", () => {
  it("readPeerCode는 주석만 걷어내고 문자열은 남긴다", () => {
    expect(stripCommentsProbe()).toEqual({ keepsString: true, dropsComment: true });
  });

  // 데스크톱 카드가 fe 세션 스냅숏을 executeJavaScript로 받는다 — 필드가 갈리면 카드가 조용히 틀린다.
  it("RecordingSnapshot 필드는 fe live-session과 같다(systemAudioStalled만 desktop에서 선택)", () => {
    const feCode = readPeerCode("fe/src/features/meeting/lib/live-session.ts");
    const endAlias = extractOne(feCode, /export type RecordingEnd = ([^;]+);/, "RecordingEnd").replace(/\s+/g, " ").trim();
    const fe = interfaceFields(feCode, "RecordingSnapshot");
    fe.set("end", fe.get("end")!.replace("RecordingEnd", endAlias));
    const desktop = interfaceFields(readPeerCode("desktop/src/app/meeting-detection.ts"), "RecordingSnapshot");
    // 옛 화면의 답에는 이 필드가 없다 — desktop만 선택으로 받는 것은 의도다(meeting-detection.test.ts의 옛 응답 케이스).
    const OPTIONAL_ON_DESKTOP = ["systemAudioStalled"];
    for (const k of OPTIONAL_ON_DESKTOP) {
      expect(desktop.has(`${k}?`)).toBe(true);
      desktop.set(k, desktop.get(`${k}?`)!);
      desktop.delete(`${k}?`);
    }
    expect(Object.fromEntries([...desktop].sort())).toEqual(Object.fromEntries([...fe].sort()));
  });

  // desktop이 문자열로 부르는 메서드는 fe가 window.__damwha_desktop에 걸어 둔 것이어야 한다 — 이름이 갈리면 조용히 건너뛴다.
  it("desktop이 부르는 __damwha_desktop 메서드는 fe가 노출한다", () => {
    // 이 이름을 코드(주석 밖)에 쓰는 desktop 파일 전부를 읽는다 — 새 파일이 부르기 시작해도 빠지지 않게.
    const files = srcFiles()
      .map((rel) => `desktop/src/${rel}`)
      .filter((rel) => readPeerCode(rel).includes("__damwha_desktop"));
    expect(files.length).toBeGreaterThanOrEqual(3);
    const callers = files.map(readPeerCode).join("\n");
    // 모든 언급이 `.name`/`?.name` 꼴이어야 한다 — 대괄호 호출은 이름을 못 읽는다.
    const mentions = [...callers.matchAll(/__damwha_desktop/g)].length;
    const calls = [...callers.matchAll(/__damwha_desktop(?:\?)?\.(\w+)/g)];
    expect(calls.length).toBe(mentions);
    const called = new Set(calls.map((m) => m[1]));
    expect(called.size).toBeGreaterThanOrEqual(8);
    const feBridge = readPeerCode("fe/src/features/meeting/lib/desktop-bridge.ts");
    const literal = extractOne(feBridge, /w\.__damwha_desktop = \{([\s\S]*?)\n {2}\};/, "installDesktopBridge 객체");
    const exposed = new Set([...literal.matchAll(/^ {4}(?:async )?(\w+)(?:\(|:)/gm)].map((m) => m[1]));
    expect([...called].filter((n) => !exposed.has(n))).toEqual([]);
    // 화면 언어 다리의 두 번째 단계(uiLanguage.next/show)도 fe 인터페이스에 있어야 한다.
    const langCalls = new Set([...callers.matchAll(/uiLanguage(?:\?)?\.(\w+)/g)].map((m) => m[1]));
    expect(langCalls.size).toBe(2);
    const langIface = interfaceFields(readPeerCode("fe/src/shared/i18n/language-store.ts").replace(/^\s*(\w+)\(([^)]*)\):/gm, "$1: ($2) =>"), "UiLanguageBridge");
    expect([...langCalls].filter((n) => !langIface.has(n))).toEqual([]);
  });
});

function stripCommentsProbe() {
  const out = readPeerCode("desktop/tests/contracts/peer.ts");
  return { keepsString: out.includes("`계약 상대 파일이 없다: ${repoRel}`"), dropsComment: !out.includes("저장소 루트 기준 경로의 파일") };
}
