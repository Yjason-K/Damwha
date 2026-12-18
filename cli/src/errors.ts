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

export class UsageError extends Error {
  constructor(
    message: string,
    readonly option?: string,
    readonly allowed?: readonly string[],
  ) {
    super(message);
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
