import { fromBase64Url, toBase64Url } from './base64url.js';
import { SHARE_LIMITS } from './constants.js';
import { ShareFormatError } from './errors.js';
import { checkSharePayload, isSharePayloadV1, type SharePayloadV1 } from './payload.js';

export const SHARE_FORMAT_VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const TAG_BYTES = 16;

/** 공유마다 새 키. 서버·레포·env에 두지 않는다 — 링크의 `#` 뒤와 로컬 DB에만 있다. */
export function generateShareKey(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

async function importKey(keyB64: string): Promise<CryptoKey> {
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64Url(keyB64);
  } catch {
    throw new ShareFormatError('bad_key', 'key is not base64url');
  }
  if (raw.length !== KEY_BYTES) throw new ShareFormatError('bad_key', `key must be ${KEY_BYTES} bytes`);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function through(bytes: Uint8Array<ArrayBuffer>, t: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(t);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** gzip을 풀되 `max`바이트를 넘는 순간 멈춘다 — 끝까지 풀어 탭 메모리를 다 쓰는 gzip 폭탄을 막는다. 넘으면 null. */
async function gunzipAtMost(bytes: Uint8Array<ArrayBuffer>, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * 봉투 = [버전 1바이트][IV 12바이트][암호문+태그]. 평문은 gzip(JSON). 뷰어가 거절할 공유본은 만들지 않는다 —
 * 직렬화한 그대로를 decryptShare와 같은 검사에 넣는다(한도 초과 `too_large`, 모양 오류 `bad_payload`).
 */
export async function encryptShare(payload: SharePayloadV1, keyB64: string): Promise<Uint8Array<ArrayBuffer>> {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  if (json.length > SHARE_LIMITS.plainBytes) {
    throw new ShareFormatError('too_large', `payload is ${json.length} bytes, over the ${SHARE_LIMITS.plainBytes}-byte limit`);
  }
  const verdict = checkSharePayload(JSON.parse(new TextDecoder().decode(json)));
  if (verdict === 'too_large') throw new ShareFormatError('too_large', 'payload exceeds a share item limit');
  if (verdict === 'bad') throw new ShareFormatError('bad_payload', 'payload would not pass the viewer check');
  const key = await importKey(keyB64);
  const plain = await through(json, new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(1 + IV_BYTES + sealed.length);
  out[0] = SHARE_FORMAT_VERSION;
  out.set(iv, 1);
  out.set(sealed, 1 + IV_BYTES);
  return out;
}

export async function decryptShare(envelope: Uint8Array<ArrayBuffer>, keyB64: string): Promise<SharePayloadV1> {
  if (envelope.length < 1 + IV_BYTES + TAG_BYTES) throw new ShareFormatError('bad_envelope', 'envelope too short');
  if (envelope[0] !== SHARE_FORMAT_VERSION) {
    throw new ShareFormatError('unsupported_version', `envelope version ${envelope[0]}`);
  }
  const key = await importKey(keyB64);
  let plain: Uint8Array<ArrayBuffer>;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: envelope.slice(1, 1 + IV_BYTES) },
        key,
        envelope.slice(1 + IV_BYTES),
      ),
    );
  } catch {
    throw new ShareFormatError('bad_key', 'decryption failed — wrong key or tampered envelope');
  }
  let parsed: unknown;
  try {
    const json = await gunzipAtMost(plain, SHARE_LIMITS.plainBytes);
    if (json === null) throw new ShareFormatError('bad_payload', `payload inflates past ${SHARE_LIMITS.plainBytes} bytes`);
    parsed = JSON.parse(new TextDecoder().decode(json));
  } catch (e) {
    if (e instanceof ShareFormatError) throw e;
    throw new ShareFormatError('bad_payload', 'payload is not gzip JSON');
  }
  if (!isSharePayloadV1(parsed)) throw new ShareFormatError('bad_payload', 'payload is not v1');
  return parsed;
}
