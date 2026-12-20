import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

/** 레포 루트 절대 경로. 구조·대조 테스트는 다른 패키지(fe·worker) 파일도 읽는다. */
export const REPO = join(__dirname, '..', '..', '..');

export function srcFiles(dir = 'be/src'): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const p = join(abs, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) out.push(relative(REPO, p));
    }
  };
  walk(join(REPO, dir));
  return out.sort();
}

export function read(rel: string): string {
  return readFileSync(join(REPO, rel), 'utf8');
}

/**
 * `//`·`/* *\/` 주석을 지운 코드. 문자열·템플릿 리터럴의 내용은 그대로 둔다 — SQL은 템플릿 안에 있고,
 * 그 안의 `--` 주석은 SQL의 일부라 검사 대상이다. 템플릿의 `${}` 안은 다시 코드로 본다.
 */
export function stripComments(text: string): string {
  let out = '';
  // 'code' 프레임은 `${` 로 들어간 템플릿 표현식이면 열린 중괄호 수를 센다.
  const stack: Array<{ mode: 'code'; depth: number } | { mode: 'tpl' }> = [{ mode: 'code', depth: 0 }];
  let i = 0;
  while (i < text.length) {
    const top = stack[stack.length - 1];
    const c = text[i];
    if (top.mode === 'tpl') {
      if (c === '\\') { out += text.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { out += c; stack.pop(); i++; continue; }
      if (c === '$' && text[i + 1] === '{') { out += '${'; stack.push({ mode: 'code', depth: 0 }); i += 2; continue; }
      out += c; i++; continue;
    }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '`') { out += c; stack.push({ mode: 'tpl' }); i++; continue; }
    if (c === '{') top.depth++;
    if (c === '}') {
      if (top.depth === 0 && stack.length > 1) { out += c; stack.pop(); i++; continue; }
      top.depth--;
    }
    out += c; i++;
  }
  return out;
}

/** 정규식의 첫 캡처 그룹. 0개나 2개 이상이면 던진다 — "못 찾음"이 통과면 상대가 이름을 바꿨을 때 검사가 사라진다. */
export function extractOne(text: string, re: RegExp): string {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  const hits = [...text.matchAll(g)];
  if (hits.length !== 1) throw new Error(`expected exactly one match of ${re} but found ${hits.length}`);
  return hits[0][1];
}

/** 테이블에 쓰는 SQL(INSERT INTO·UPDATE·DELETE FROM)의 수. 대소문자·공백·줄바꿈 무시. */
export function sqlWrites(code: string, table: string): number {
  const re = new RegExp(`\\b(?:insert\\s+into|update|delete\\s+from)\\s+${table}\\b`, 'gi');
  return [...code.matchAll(re)].length;
}
