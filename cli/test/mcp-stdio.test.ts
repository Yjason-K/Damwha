import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types.js';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// MCP stdio에서 stdout은 프로토콜 프레임 전용이다. 한 줄이라도 다른 것이 섞이면 클라이언트가 연결을 끊는다.
const bundle = fileURLToPath(new URL('../dist/damwha.cjs', import.meta.url));
const SRC = fileURLToPath(new URL('../src', import.meta.url));

describe('damwha mcp over stdio', () => {
  let child: ChildProcess | undefined;
  beforeAll(() => {
    if (!existsSync(bundle)) throw new Error(`${bundle}이 없다 — 먼저 \`pnpm cli build\``);
  });
  const homes: string[] = [];
  afterEach(() => {
    child?.kill('SIGKILL');
    child = undefined;
    for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
  });

  it('writes only JSON-RPC frames to stdout through initialize, tools/list and a tool call', async () => {
    // 앱이 없는 HOME — 도구 호출은 연결 실패 결과를 돌려준다.
    const home = mkdtempSync(join(tmpdir(), 'damwha-mcp-'));
    homes.push(home);
    const proc = spawn(process.execPath, [bundle, 'mcp'], { env: { PATH: process.env.PATH, HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] });
    child = proc;
    let buf = '';
    const lines: string[] = [];
    const waiters: { id: number; resolve: (m: any) => void }[] = [];
    proc.stdout!.setEncoding('utf8');
    proc.stdout!.on('data', (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        lines.push(line);
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        for (const w of waiters.filter((x) => x.id === msg.id)) w.resolve(msg);
      }
    });
    const send = (m: unknown) => proc.stdin!.write(`${JSON.stringify(m)}\n`);
    const reply = (id: number) => new Promise<any>((resolve) => waiters.push({ id, resolve }));
    // 'exit'는 stdout이 다 비워지기 전에 올 수 있다. 'close'는 stdio가 닫힌 뒤다.
    const exited = new Promise<number | null>((resolve) => proc.on('close', (code) => resolve(code)));

    const init = reply(1);
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: { elicitation: { form: {} } }, clientInfo: { name: 't', version: '0' } },
    });
    expect((await init).result).toBeDefined();
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });

    // complete_lens는 initialized 뒤에 등록되므로 보일 때까지 다시 묻는다.
    let names: string[] = [];
    for (let id = 2; id < 40 && !names.includes('complete_lens'); id++) {
      const list = reply(id);
      send({ jsonrpc: '2.0', id, method: 'tools/list' });
      names = ((await list).result?.tools ?? []).map((t: { name: string }) => t.name);
    }
    expect(names).toContain('complete_lens');

    const called = reply(100);
    send({ jsonrpc: '2.0', id: 100, method: 'tools/call', params: { name: 'list_meetings', arguments: {} } });
    expect((await called).result?.isError).toBe(true);

    proc.stdin!.end();
    expect(await exited).toBe(0);
    if (buf) lines.push(buf);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(JSONRPCMessageSchema.safeParse(JSON.parse(line)).success, line).toBe(true);
    }
  }, 10_000);
});

/** cli/src의 .ts 파일(재귀). */
function sources(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
const where = (sf: ts.SourceFile, n: ts.Node) =>
  `${relative(SRC, sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
const CONSOLE_OK = new Set(['error', 'warn']);

/** console은 stderr로 가는 이름 접근만, process.stdout은 아예 금지. */
function stdoutWriters(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n.text === 'console') {
      const p = n.parent;
      const named = ts.isPropertyAccessExpression(p) && p.expression === n;
      if (!named || !CONSOLE_OK.has(p.name.text)) found.push(`${where(sf, n)} ${p.getText()}`);
    }
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'stdout' && n.expression.getText() === 'process') {
      found.push(`${where(sf, n)} process.stdout`);
    }
    // `import { stdout } from 'node:process'`, `import { log } from 'node:console'` 같은 우회도 막는다.
    if (ts.isImportDeclaration(n) && /^(node:)?(process|console)$/.test((n.moduleSpecifier as ts.StringLiteral).text)) {
      found.push(`${where(sf, n)} import from ${(n.moduleSpecifier as ts.StringLiteral).text}`);
    }
    // `const { stdout } = process`
    if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer?.getText() === 'process') {
      found.push(`${where(sf, n)} destructure process`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** `io.stdout`·`ctx.io.stdout` 접근. MCP가 닿는 코드에서만 금지한다(일반 명령은 stdout에 쓴다). */
function ioStdout(node: ts.Node, sf: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'stdout' && /(^|\.)io$/.test(n.expression.getText())) {
      found.push(`${where(sf, n)} ${n.getText()}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

describe('stdout guard (MCP stdout is frames only)', () => {
  it('cli/src (except main.ts) writes to stdout only through io, and console only to stderr', () => {
    const files = sources().filter((f) => relative(SRC, f) !== 'main.ts');
    expect(files.length).toBeGreaterThan(10);
    expect(files.flatMap((f) => stdoutWriters(parse(f)))).toEqual([]);
  });

  it('code MCP reaches (mcp/**, client.ts, connection.ts, the mcp action in run.ts) never touches io.stdout', () => {
    const mcpFiles = sources().filter((f) => /^(mcp\/|client\.ts$|connection\.ts$)/.test(relative(SRC, f)));
    expect(mcpFiles.length).toBeGreaterThanOrEqual(5);
    const found = mcpFiles.flatMap((f) => {
      const sf = parse(f);
      return ioStdout(sf, sf);
    });
    const run = parse(join(SRC, 'run.ts'));
    const actions: ts.Node[] = [];
    const visit = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === 'action' &&
        /\.command\('mcp'\)/.test(n.expression.expression.getText())
      ) {
        actions.push(n.arguments[0]);
      }
      ts.forEachChild(n, visit);
    };
    visit(run);
    expect(actions).toHaveLength(1);
    found.push(...ioStdout(actions[0], run));
    expect(found).toEqual([]);
  });

  it('guard itself catches unlisted console methods, aliases, computed access and process.stdout', () => {
    const src = [
      "console.log('x');",
      "console.group('x');",
      'const c = console; c.log(1);',
      "console['log'](1);",
      "process.stdout.write('x');",
      "import { stdout } from 'node:process';",
      "import * as p from 'process';",
      "import { log } from 'node:console';",
      'const { stdout: out } = process;',
      "console.error('ok'); console.warn('ok');",
    ].join('\n');
    const hits = stdoutWriters(ts.createSourceFile(join(SRC, 'x.ts'), src, ts.ScriptTarget.Latest, true));
    expect(hits).toHaveLength(9);
  });
});
