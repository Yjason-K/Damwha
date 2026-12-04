/** `too_large`는 생성 쪽(encryptShare)만 던진다 — 뷰어가 거절할 크기의 공유본을 만들지 않게. */
export type ShareFormatErrorCode = 'bad_key' | 'bad_envelope' | 'unsupported_version' | 'bad_payload' | 'too_large';

/** 복호화 실패의 종류. 뷰어는 code로 안내 문구를 고르고, 메시지는 개발자용이다. */
export class ShareFormatError extends Error {
  readonly code: ShareFormatErrorCode;
  constructor(code: ShareFormatErrorCode, message: string) {
    super(message);
    this.name = 'ShareFormatError';
    this.code = code;
  }
}
