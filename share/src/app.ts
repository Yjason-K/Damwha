import { createHash, timingSafeEqual } from 'node:crypto';
import { isShareDurationDays } from '@damwha/contracts';
import { DELETE_TOKEN_RE, SHARE_ID_RE, SHARE_MAX_ENVELOPE_BYTES, shareIdDays } from '@damwha/share-format';
import { readLimited } from './body.js';
import type { ShareConfig } from './config.js';
import { json, withSecurityHeaders } from './http.js';
import { ClientDailyBudget, DailyBudget, WindowLimiter, clientKey } from './limits.js';
import { serveViewer } from './static.js';
import { type DiskStore, StorageFullError } from './store.js';

export interface AppDeps {
  store: DiskStore;
  config: ShareConfig;
  now: () => Date;
  viewerDir: string | null;
  /** 한 줄 로그. 본문과 Authorization·교체 토큰은 넘기지 않는다(spec selfhost-v2 §2.4). */
  log?: (line: string) => void;
}
export interface RequestInfo {
  ip: string;
}
type Client = string;

const DAY_MS = 86_400_000;
const API = /^\/api\/shares(?:\/([^/]+))?\/?$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createApp(deps: AppDeps) {
  const { store, config } = deps;
  const limiters = {
    upload: new WindowLimiter(config.limits.upload),
    read: new WindowLimiter(config.limits.read),
    delete: new WindowLimiter(config.limits.delete),
  };
  const daily = new DailyBudget(config.dailyMaxUploads, config.dailyMaxBytes);
  const clientDaily = new ClientDailyBudget(config.ipDailyMaxUploads, config.ipDailyMaxBytes);
  const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

  /** 로컬 Host로 가르는 이유: Tunnel을 거친 요청의 Host는 공개 도메인이다. */
  function ttlMs(req: Request, days: number): number {
    if (config.devExpirySeconds !== null && LOCAL_HOSTS.has(new URL(req.url).hostname)) return config.devExpirySeconds * 1000;
    return days * DAY_MS;
  }

  /** 같은 기존 링크의 교체는 하나씩 — 같은 토큰으로 동시에 통과한 두 요청이 새 링크 둘을 남기지 않게 한다. */
  const replacing = new Set<string>();
  /**
   * 저장 중인 id → 삭제 토큰 해시. 메타는 저장이 끝나야 생기므로, 그 사이 온 DELETE에 404를 주면 be는 철회
   * 완료로 확정하고 토큰을 지운다 — 뒤늦게 저장이 끝나 암호문이 남는다(이슈 78). 그래서 409로 답해 be가 나중에
   * 다시 지우게 한다. id별 생성·철회 프로토콜은 이슈 247.
   */
  const creating = new Map<string, string>();

  async function create(req: Request, now: Date, client: Client): Promise<Response> {
    if (!config.uploadsEnabled) return json(503, { code: 'UPLOADS_DISABLED' });
    const days = Number(req.headers.get('X-Share-Days'));
    if (!isShareDurationDays(days)) return json(400, { code: 'BAD_DURATION' });
    // id·토큰은 be가 만든다(spec selfhost-v2 §2.4) — be가 업로드 전에 저장해 두므로 응답을 잃어도 철회할 수 있다.
    const id = req.headers.get('X-Share-Id') ?? '';
    const deleteToken = req.headers.get('X-Delete-Token') ?? '';
    if (!SHARE_ID_RE.test(id) || shareIdDays(id) !== days || !DELETE_TOKEN_RE.test(deleteToken)) {
      return json(400, { code: 'BAD_ID' });
    }
    // 확인과 등록 사이에 await가 없어 이 프로세스 안에서는 원자적이다. 저장소를 보기 전에 등록한다 — 그 사이 온
    // DELETE도 진행 중으로 보아야 한다(이슈 261).
    if (creating.has(id)) return json(409, { code: 'CREATE_IN_PROGRESS' });
    creating.set(id, sha256(deleteToken));
    try {
      const existing = await store.head(id);
      if (existing) {
        if (sameHash(sha256(deleteToken), existing.token_hash)) {
          return json(200, { id, expires_at: existing.expires_at, replaced: false });
        }
        return json(409, { code: 'ID_TAKEN' });
      }
      return await createNew(req, now, client, id, deleteToken, days);
    } finally {
      creating.delete(id);
    }
  }

  async function createNew(req: Request, now: Date, client: Client, id: string, deleteToken: string, days: number): Promise<Response> {
    const replaceId = req.headers.get('X-Replace-Id');
    if (replaceId === null) return save(req, now, client, { id, deleteToken, days, replaceId: null });
    const replaceToken = req.headers.get('X-Replace-Token') ?? '';
    if (!SHARE_ID_RE.test(replaceId) || replaceToken === '') return json(400, { code: 'BAD_REPLACE' });
    // 확인과 등록 사이에 await가 없다 — 프로세스 하나에서 원자적이다.
    if (replacing.has(replaceId)) return json(409, { code: 'REPLACE_IN_PROGRESS' });
    replacing.add(replaceId);
    try {
      const old = await store.head(replaceId);
      // 기존 공유의 토큰이 맞는지 **먼저** 본다 — 틀리면 아무것도 만들지 않는다(spec selfhost-v2 §2.4).
      if (old && !sameHash(sha256(replaceToken), old.token_hash)) return json(403, { code: 'BAD_TOKEN' });
      return await save(req, now, client, { id, deleteToken, days, replaceId: old ? replaceId : null });
    } finally {
      replacing.delete(replaceId);
    }
  }

  async function save(
    req: Request,
    now: Date,
    client: Client,
    a: { id: string; deleteToken: string; days: number; replaceId: string | null },
  ): Promise<Response> {
    const body = await readLimited(req, SHARE_MAX_ENVELOPE_BYTES);
    if (body === 'too_large') return json(413, { code: 'TOO_LARGE' });
    if (body.byteLength === 0) return json(400, { code: 'EMPTY' });

    // 본문을 읽는 사이 자정을 넘길 수 있어 시각을 다시 읽는다 — 요청 시작 시각으로 예약하면 새 날 카운터가 비워진다.
    const reservedAt = deps.now();
    // 전역을 먼저 예약한다 — 클라이언트 쿼터 항목이 전역 상한 안에서만 생긴다.
    const ticket = daily.reserve(body.byteLength, reservedAt);
    if (!ticket) return json(503, { code: 'DAILY_CAP' });
    const clientTicket = clientDaily.reserve(client, body.byteLength, reservedAt);
    if (!clientTicket) {
      daily.release(ticket);
      return json(429, { code: 'DAILY_IP_CAP' });
    }
    const release = () => {
      daily.release(ticket);
      clientDaily.release(clientTicket);
    };

    const expiresAt = new Date(now.getTime() + ttlMs(req, a.days)).toISOString();
    try {
      await store.put(a.id, body, { expires_at: expiresAt, token_hash: sha256(a.deleteToken), size: body.byteLength, created_at: now.toISOString() });
    } catch (e) {
      release();
      if (e instanceof StorageFullError) return json(503, { code: 'STORAGE_FULL' });
      throw e;
    }
    if (a.replaceId !== null) {
      try {
        await store.delete(a.replaceId);
      } catch (e) {
        // 기존 공유를 못 지웠으면 새 공유도 남기지 않는다. 새 공유 삭제마저 실패하면 파일이 남으므로 쿼터를 돌려주지
        // 않는다. 이때 기존 링크도 이미 막혔을 수 있다 — 메타를 먼저 지우기 때문이다.
        // 실패는 "닫히는 쪽"이어야 한다(spec selfhost-v2 §2.4). 두 메타 삭제가 모두 실패하면 두 링크가 다 열려 있다.
        await store.delete(a.id).then(release, () => undefined);
        throw e;
      }
    }
    return json(201, { id: a.id, expires_at: expiresAt, replaced: a.replaceId !== null });
  }

  async function read(id: string, now: Date): Promise<Response> {
    if (!SHARE_ID_RE.test(id)) return json(404, { code: 'NOT_FOUND' });
    const found = await store.get(id);
    if (!found || Date.parse(found.meta.expires_at) <= now.getTime()) return json(410, { code: 'GONE' });
    return new Response(found.body, {
      headers: { 'Content-Type': 'application/octet-stream', 'X-Share-Expires-At': found.meta.expires_at },
    });
  }

  async function remove(req: Request, id: string): Promise<Response> {
    if (!SHARE_ID_RE.test(id)) return json(404, { code: 'NOT_FOUND' });
    const auth = req.headers.get('Authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
    const before = creating.get(id);
    const meta = await store.head(id);
    if (!meta) {
      // head 앞뒤로 본다 — 기다리는 사이 시작된 저장도, 그 사이 끝난 저장(head는 이미 "없음"을 읽었다)도 잡는다(이슈 261).
      const pending = creating.get(id) ?? before;
      if (pending === undefined) return json(404, { code: 'NOT_FOUND' });
      if (!token || !sameHash(sha256(token), pending)) return json(403, { code: 'BAD_TOKEN' });
      return json(409, { code: 'CREATE_IN_PROGRESS' });
    }
    if (!token || !sameHash(sha256(token), meta.token_hash)) return json(403, { code: 'BAD_TOKEN' });
    await store.delete(id);
    return new Response(null, { status: 204 });
  }

  async function route(req: Request, info: RequestInfo, now: Date): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/healthz' && req.method === 'GET') return json(200, { ok: true });
    const m = url.pathname.match(API);
    if (m) {
      const id = m[1];
      const t = now.getTime();
      const client = clientKey(info.ip);
      if (id === undefined && req.method === 'POST') {
        return limiters.upload.allow(client, t) ? create(req, now, client) : json(429, { code: 'RATE_LIMITED' });
      }
      if (id !== undefined && req.method === 'GET') {
        return limiters.read.allow(client, t) ? read(id, now) : json(429, { code: 'RATE_LIMITED' });
      }
      if (id !== undefined && req.method === 'DELETE') {
        // 삭제는 조회와 따로 센다 — 조회가 몰려도 "지금 중지"가 막히지 않는다.
        return limiters.delete.allow(client, t) ? remove(req, id) : json(429, { code: 'RATE_LIMITED' });
      }
      return json(405, { code: 'METHOD_NOT_ALLOWED' });
    }
    if (req.method === 'GET' && deps.viewerDir) {
      const page = await serveViewer(url.pathname, deps.viewerDir);
      if (page) return page;
    }
    return json(404, { code: 'NOT_FOUND' });
  }

  return {
    async fetch(req: Request, info: RequestInfo): Promise<Response> {
      const now = deps.now();
      const path = new URL(req.url).pathname;
      let res: Response;
      try {
        res = await route(req, info, now);
      } catch (e) {
        deps.log?.(`error ${req.method} ${path}: ${(e as Error).name}`);
        res = json(500, { code: 'INTERNAL' });
      }
      deps.log?.(`${req.method} ${path} ${res.status}`);
      return withSecurityHeaders(res);
    },
  };
}
