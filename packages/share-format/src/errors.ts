export type ShareFormatErrorCode = 'bad_key' | 'bad_envelope' | 'unsupported_version' | 'bad_payload' | 'too_large';

/**
 * be는 code로 HTTP 상태를 고른다(`too_large` → 413). 뷰어는 code를 보지 않고 복호화 실패를 하나로 다룬다.
 * 메시지는 개발자용이다.
 */
export class ShareFormatError extends Error {
  readonly code: ShareFormatErrorCode;
  constructor(code: ShareFormatErrorCode, message: string) {
    super(message);
    this.name = 'ShareFormatError';
    this.code = code;
  }
}
