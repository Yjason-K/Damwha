import { msg, type MessageKey } from './messages';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** 입력 오류. 사용자에게는 key·params를 UI 언어로 번역해 보인다. `message`는 영어 고정이라 화면에 쓰지 않는다. */
export class UsageError extends Error {
  constructor(
    readonly key: MessageKey,
    readonly params: Record<string, string | number> = {},
  ) {
    super(msg('en', key, params));
    this.name = 'UsageError';
  }
}

export class NotConnectedError extends Error {
  constructor(readonly kind: 'not_running' | 'starting') {
    super(kind);
    this.name = 'NotConnectedError';
  }
}

export class FileNotReadableError extends Error {
  constructor(readonly path: string) {
    super(`cannot read ${path}`);
    this.name = 'FileNotReadableError';
  }
}
