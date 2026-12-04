import { Component, type ReactNode } from 'react';

/**
 * 공유본을 그리다 예외가 나면 빈 화면 대신 fallback을 보인다 (#129). 페이로드 검사가 렌더러가 읽는 모양을 다 보지만,
 * Markdown 파서처럼 검사 밖에서 던질 수 있는 곳이 남는다. 멈추거나 메모리가 다한 탭은 못 살린다 — 그건 한도의 몫이다.
 */
export class RenderGuard extends Component<{ fallback: ReactNode; children?: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
