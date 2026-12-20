import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RenderGuard } from '../src/render-guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function Thrower(): never {
  throw new RangeError('Invalid time value');
}

it('공유본을 그리다 예외가 나면 빈 화면 대신 fallback을 보인다 (#129)', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const host = document.body.appendChild(document.createElement('div'));
  act(() => {
    createRoot(host).render(
      createElement(RenderGuard, { fallback: createElement('p', { role: 'alert' }, '링크가 올바르지 않아요.') }, createElement(Thrower)),
    );
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('링크가 올바르지 않아요.');
});

it('예외가 없으면 자식을 그대로 그린다', () => {
  const host = document.body.appendChild(document.createElement('div'));
  act(() => {
    createRoot(host).render(createElement(RenderGuard, { fallback: 'x' }, createElement('h1', null, '회의')));
  });
  expect(host.textContent).toBe('회의');
});
