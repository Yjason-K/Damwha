import { readFileSync } from 'node:fs';
import { render, screen, within } from '@testing-library/react';
import type { SharePayloadV1 } from '@damwha/share-format';
import { ShareDocument } from './share-document';

const full = (): SharePayloadV1 => ({
  v: 1,
  created_at: '2026-10-09T00:00:00.000Z',
  ui_language: 'ko',
  meeting: { title: '주간 회의', recorded_at: '2026-10-08T01:00:00.000Z', duration_ms: 3_725_000 },
  speakers: [{ ref: 's1', name: '김담화' }, { ref: 's2', name: null }],
  summary: { topics: ['배포 일정'], segments: [{ title: '배포 논의', bullets: ['화요일 배포'], start_ms: 65_000, end_ms: 120_000 }] },
  lenses: [
    { kind: 'decision', text: '화요일에 배포한다', done: false, due_at: null, assignee_ref: null, start_ms: 65_000, linkable: true },
    { kind: 'action', text: '릴리스 노트', done: true, due_at: '2026-10-14', assignee_ref: 's1', start_ms: 70_000, linkable: false },
  ],
  transcript: [
    { speaker_ref: 's1', start_ms: 65_000, end_ms: 69_000, text: '화요일에 하죠' },
    { speaker_ref: 's2', start_ms: 70_000, end_ms: 72_000, text: '좋아요' },
  ],
  note: { body_md: '본문\n<img src=x onerror="alert(1)">\n[링크](javascript:alert(1)) [안전](https://example.com)\n![추적](https://tracker.example/p.png)' },
});

it('모든 섹션을 그린다', () => {
  render(<ShareDocument payload={full()} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  expect(screen.getByRole('heading', { level: 1, name: '주간 회의' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '요약' })).toBeInTheDocument();
  expect(screen.getByText('배포 일정')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '결정' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '할 일' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '발화 기록' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '메모' })).toBeInTheDocument();
});

it('없는 섹션은 제목도 그리지 않는다', () => {
  const { summary, lenses, transcript, note, ...bare } = full();
  render(<ShareDocument payload={bare} lang="ko" expiresAt={null} />);
  for (const name of ['요약', '결정', '할 일', '약속', '발화 기록', '메모']) {
    expect(screen.queryByRole('heading', { name })).toBeNull();
  }
});

it('렌즈 0개·요약 세그먼트 0개도 빈 제목을 남기지 않는다', () => {
  render(<ShareDocument payload={{ ...full(), lenses: [], summary: { topics: [], segments: [] }, transcript: [] }} lang="ko" expiresAt={null} />);
  expect(screen.queryByRole('heading', { name: '결정' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '요약' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '발화 기록' })).toBeNull();
});

it('공백뿐인 메모는 빈 "메모" 제목을 남기지 않는다', () => {
  render(<ShareDocument payload={{ ...full(), note: { body_md: '  \n\t ' } }} lang="ko" expiresAt={null} />);
  expect(screen.queryByRole('heading', { name: '메모' })).toBeNull();
});

it('이름이 없는 화자는 "화자 N"으로 — N은 ref 번호다', () => {
  render(<ShareDocument payload={full()} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  const transcript = screen.getByRole('region', { name: '발화 기록' });
  expect(within(transcript).getByText('김담화')).toBeInTheDocument();
  expect(within(transcript).getByText('화자 2')).toBeInTheDocument();
});

it('메모의 raw HTML과 javascript: 링크는 살아나지 않는다', () => {
  const { container } = render(<ShareDocument payload={full()} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  expect(container.querySelector('img')).toBeNull();
  const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
  expect(links).toEqual(['https://example.com']);
  expect(container.querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
});

it('메모 링크는 http(s)만 살린다 — react-markdown 기본 변환이 통과시키는 mailto:·상대 경로도 링크가 아니다', () => {
  const payload = { ...full(), note: { body_md: '[메일](mailto:a@example.com) [상대](/s/x) [보안](https://example.com) [평문](http://example.org)' } };
  const { container } = render(<ShareDocument payload={payload} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://example.com', 'http://example.org']);
  expect(screen.getByText('메일').tagName).toBe('SPAN');
});

it('linkable이고 발화 기록이 있을 때만 시각이 버튼이다', () => {
  render(<ShareDocument payload={full()} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  const decisions = screen.getByRole('region', { name: '결정' });
  expect(within(decisions).getByRole('button', { name: /1:05/ })).toBeInTheDocument();
  const actions = screen.getByRole('region', { name: '할 일' });
  expect(within(actions).queryByRole('button')).toBeNull();
  expect(within(actions).getByText('1:10')).toBeInTheDocument();
});

it('발화 기록이 없으면 linkable이어도 시각은 글자다', () => {
  const { transcript, ...p } = full();
  render(<ShareDocument payload={p} lang="ko" expiresAt={null} />);
  expect(within(screen.getByRole('region', { name: '결정' })).queryByRole('button')).toBeNull();
});

it('영어 문구', () => {
  render(<ShareDocument payload={full()} lang="en" expiresAt="2026-10-16T00:00:00.000Z" />);
  expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Transcript' })).toBeInTheDocument();
  expect(screen.getByText('Speaker 2')).toBeInTheDocument();
});

it('만료 시각이 있으면 하단에 표시, 없으면 만료 문구를 빼고 스냅샷 안내만', () => {
  const { unmount } = render(<ShareDocument payload={full()} lang="ko" expiresAt="2026-10-16T00:00:00.000Z" />);
  expect(screen.getByText(/링크 만료/)).toBeInTheDocument();
  unmount();
  render(<ShareDocument payload={full()} lang="ko" expiresAt={null} />);
  expect(screen.queryByText(/링크 만료/)).toBeNull();
  expect(screen.getByText(/담화로 만든 공유본/)).toBeInTheDocument();
});

it('제목이 없으면 대체 제목, 하단에 스냅샷 안내', () => {
  render(<ShareDocument payload={{ ...full(), meeting: { ...full().meeting, title: null } }} lang="ko" expiresAt={null} />);
  expect(screen.getByRole('heading', { level: 1, name: '제목 없는 대화' })).toBeInTheDocument();
  expect(screen.getByText('보낸 사람이 공유한 시점의 내용이에요.')).toBeInTheDocument();
});

// 뷰어는 fe CSS를 import할 수 없어 색을 옮겨 적는다. 옮긴 값이 fe 토큰과 같은지, 그 색을 실제로 쓰는지 본다.
describe('styles.css 색은 fe 의미 토큰과 같다', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const viewer = read('./styles.css');
  const fe = read('../../../fe/src/index.css');

  /** `open`으로 시작하는 블록의 본문. 중괄호 깊이를 세고, 정확히 하나여야 한다. */
  const block = (css: string, open: string): string => {
    const at = css.indexOf(open);
    expect(at, open).toBeGreaterThanOrEqual(0);
    expect(css.indexOf(open, at + 1), `${open} 중복`).toBe(-1);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i);
    }
    throw new Error(`${open} 블록이 닫히지 않는다`);
  };
  const props = (body: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      expect(out[m[1]], `${m[1]} 중복`).toBeUndefined();
      out[m[1]] = m[2].trim();
    }
    return out;
  };
  const resolve = (vars: Record<string, string>, value: string, depth = 0): string => {
    expect(depth, value).toBeLessThan(10);
    return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      expect(vars[name], name).toBeDefined();
      return resolve(vars, vars[name], depth + 1);
    });
  };

  const ROLES: Record<string, string> = {
    '--sv-bg': '--surface-card',
    '--sv-fg': '--text-primary',
    '--sv-muted': '--text-secondary',
    '--sv-border': '--border-default',
    '--sv-chip': '--surface-sunken',
    '--sv-accent': '--accent-text',
    '--sv-accent-bg': '--accent-bg',
    '--sv-focus': '--focus-ring',
  };
  const MEDIA = '@media (prefers-color-scheme: dark) {';
  const themes = () => {
    const media = block(viewer, MEDIA);
    const feLight = props(block(fe, ':root {'));
    return {
      // 라이트 .sv-root는 다크 미디어 블록을 걷어낸 나머지에서 찾는다.
      light: { sv: props(block(viewer.replace(media, ''), '.sv-root {')), fe: feLight },
      // 다크는 원시 척도만 덮고 의미 별칭은 :root에서 물려받는다.
      dark: { sv: props(block(media, '.sv-root {')), fe: { ...feLight, ...props(block(fe, '.dark {')) } },
    };
  };

  it.each(['light', 'dark'] as const)('%s: --sv-* 여덟 역할이 fe 토큰을 끝까지 푼 값과 같다', (theme) => {
    const { sv, fe: feVars } = themes()[theme];
    expect(Object.keys(sv).sort()).toEqual(Object.keys(ROLES).sort());
    for (const [role, token] of Object.entries(ROLES)) {
      expect(sv[role], role).toBe(resolve(feVars, `var(${token})`));
    }
  });

  /**
   * 팔레트 밖의 색 문제. 선택자가 정확히 `.sv-root`인 블록(라이트·다크 팔레트)만 `--sv-*`를 정의한다. 그 밖의 선언은
   * 여덟 역할의 var()만 색으로 쓴다 — 리터럴 색(jsdom이 color로 받는 값)과 역할 밖 변수는 hit다. 끝 세미콜론이 없는
   * 선언도 읽는다. 색이 아닌 값(`underline wavy`, `center`, `--chip-padding: 10px`)은 보지 않는다.
   */
  const PALETTE = /(^|[}\s;])\.sv-root\s*\{[^{}]*\}/g;
  const COLOR_PROP = /(^|-)color$|^background$|^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?$|^outline$|^box-shadow$|^fill$|^stroke$|^text-decoration$|^column-rule$/;
  const COLOR_KEYWORD = new Set(['currentcolor', 'transparent', 'inherit', 'initial', 'unset', 'revert']);
  const probe = document.createElement('div');
  const isColor = (token: string) => {
    probe.style.color = '';
    probe.style.color = token;
    return probe.style.color !== '' && !COLOR_KEYWORD.has(token.toLowerCase());
  };
  const literalColors = (css: string) => {
    const outside = css.replace(PALETTE, (m) => m.replace(/--[\w-]+\s*:\s*[^;{}]+;?/g, ''));
    const hits: string[] = [];
    for (const [, prop, value] of outside.matchAll(/([\w-]+)\s*:\s*([^;{}]+?)\s*(?=;|\})/g)) {
      const bad = [...value.matchAll(/[\w-]+\((?:[^()]|\([^()]*\))*\)|#[\da-f]+|[a-z][\w-]*/gi)].some(([t]) => {
        const v = /^var\((--[\w-]+)/.exec(t);
        if (v) return !(v[1] in ROLES) && (v[1].startsWith('--sv-') || COLOR_PROP.test(prop));
        return isColor(t);
      });
      if (bad || prop.startsWith('--sv-')) hits.push(`${prop}: ${value}`);
    }
    return hits;
  };

  it('팔레트 블록은 라이트·다크 둘뿐이고 링크·시각은 --sv-accent를 쓴다', () => {
    expect(viewer.match(PALETTE)).toHaveLength(2);
    for (const sel of ['.sv-link', '.sv-time-link']) {
      expect(block(viewer, `${sel} {`), sel).toMatch(/(^|[\s;])color:\s*var\(--sv-accent\)/);
    }
  });

  it('팔레트 정의 밖의 색 선언은 --sv-* 변수만 쓴다(라이트·다크 모두)', () => {
    expect(literalColors(viewer)).toEqual([]);
  });

  it('검사기는 16진수·색 이름·다른 변수·다크 블록 안 덮어쓰기를 잡고 색이 아닌 값은 넘긴다', () => {
    const css = `.sv-root { --sv-fg: #000; } .a { color: red; } .b { border-top: 1px solid #fff; } .c { background: var(--other); }
      @media (prefers-color-scheme: dark) { .sv-root { --sv-fg: #fff; } .sv-root .sv-link { color: rgb(1, 2, 3); } }
      .d { color: red } .e { color: var(--sv-link); } .f { border-inline-start: 1px solid red; } .g { --sv-accent: red; }
      .sv-root{ --sv-accent: blue; } .h { --chip-bg: #eee; } .i { box-shadow: 0 0 0 2px color-mix(in srgb, red, blue); }
      .ok { border: 0; background: none; outline: none; box-shadow: var(--sv-focus); border-radius: 4px; color: var(--sv-fg) }
      .ok2 { text-decoration: underline wavy; background-position: center; background-size: cover; color-scheme: light dark;
        --chip-padding: 10px; padding: var(--chip-padding); background-image: url(x.png); border-color: currentcolor }`;
    expect(literalColors(css)).toEqual([
      'color: red',
      'border-top: 1px solid #fff',
      'background: var(--other)',
      'color: rgb(1, 2, 3)',
      'color: red',
      'color: var(--sv-link)',
      'border-inline-start: 1px solid red',
      '--sv-accent: red',
      '--chip-bg: #eee',
      'box-shadow: 0 0 0 2px color-mix(in srgb, red, blue)',
    ]);
    expect(css.match(PALETTE)).toHaveLength(3);
  });
});
