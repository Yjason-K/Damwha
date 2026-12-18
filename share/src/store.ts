import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SHARE_ID_RE } from '@damwha/share-format';

export interface ShareMeta {
  expires_at: string;
  /** 삭제 토큰의 SHA-256(hex). 원문은 저장하지 않는다. */
  token_hash: string;
  size: number;
  created_at: string;
}

const ORPHAN_AGE_MS = 3_600_000;

/** 총 용량 상한에 닿아 저장하지 않았다 (이슈 106 DCS-2). */
export class StorageFullError extends Error {
  constructor() {
    super('share storage is full');
    this.name = 'StorageFullError';
  }
}
const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * 공유본 하나 = `shares/<id>.bin`(봉투) + `shares/<id>.json`(메타). 봉투를 먼저 쓰고 메타를 나중에 쓰며(둘 다
 * 임시 파일 → rename), 지울 때는 메타를 먼저 지운다. 그래서 쓰다 죽거나 지우다 죽어도 읽기 경로에 반쯤 된 공유가
 * 보이지 않는다. 파일 이름은 SHARE_ID_RE를 통과한 id만 쓴다(경로 탈출 차단).
 *
 * 총 용량은 봉투(`.bin`) 바이트로 센다 — 메타는 수백 바이트라 뺀다. 프로세스 하나가 유일한 쓰는 쪽이라는 전제다.
 */
export class DiskStore {
  private readonly dir: string;
  private usedBytes = 0;
  private readonly removing = new Set<string>();
  constructor(dataDir: string, private readonly maxBytes = Infinity) {
    this.dir = join(dataDir, 'shares');
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    this.usedBytes = 0;
    for (const name of await readdir(this.dir)) {
      if (name.endsWith('.bin')) this.usedBytes += (await stat(join(this.dir, name))).size;
    }
  }

  private path(id: string, ext: 'bin' | 'json'): string {
    if (!SHARE_ID_RE.test(id)) throw new Error('invalid share id');
    return join(this.dir, `${id}.${ext}`);
  }

  async put(id: string, body: Uint8Array, meta: ShareMeta): Promise<void> {
    const bin = this.path(id, 'bin');
    const json = this.path(id, 'json');
    // 확인과 차감 사이에 await가 없다 — 동시 저장이 몰려도 상한을 넘지 않는다.
    if (this.usedBytes + body.byteLength > this.maxBytes) throw new StorageFullError();
    this.usedBytes += body.byteLength;
    try {
      await writeFile(`${bin}.tmp`, body);
      await rename(`${bin}.tmp`, bin);
    } catch (e) {
      this.usedBytes -= body.byteLength;
      throw e;
    }
    try {
      await writeFile(`${json}.tmp`, JSON.stringify(meta));
      await rename(`${json}.tmp`, json);
    } catch (e) {
      // 메타가 없으니 공유는 없다 — 봉투를 남기면 같은 id의 재시도가 용량을 두 번 센다.
      await this.removeBin(bin).catch(() => undefined);
      throw e;
    }
  }

  /**
   * 해석할 수 없는 메타는 쓰는 중인 메타가 아니다 — 메타는 임시 파일 → rename으로만 생긴다(이슈 106). 그 쌍을 지우는
   * 것은 id별 작업을 직렬화하지 않아 다른 세대의 파일에 닿을 수 있다(이슈 247).
   */
  private async readMeta(id: string): Promise<ShareMeta | null | 'corrupt'> {
    let text: string;
    try {
      text = await readFile(this.path(id, 'json'), 'utf8');
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
    const meta = parseMeta(text);
    if (meta) return meta;
    await this.removePair(id);
    return 'corrupt';
  }

  async head(id: string): Promise<ShareMeta | null> {
    const meta = await this.readMeta(id);
    return meta === 'corrupt' ? null : meta;
  }

  async get(id: string): Promise<{ body: Uint8Array<ArrayBuffer>; meta: ShareMeta } | null> {
    const meta = await this.head(id);
    if (!meta) return null;
    try {
      return { body: new Uint8Array(await readFile(this.path(id, 'bin'))), meta };
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  async delete(id: string): Promise<boolean> {
    const existed = (await this.head(id)) !== null;
    await this.removePair(id);
    return existed;
  }

  private async removePair(id: string): Promise<void> {
    await rm(this.path(id, 'json'), { force: true });
    await this.removeBin(this.path(id, 'bin'));
  }

  /**
   * 같은 봉투를 동시에 지우면 둘 다 크기를 읽을 수 있다(macOS에서는 동시 unlink도 둘 다 성공한다) — 그래서 먼저 온
   * 쪽만 지우고 돌려준다. 봉투 삭제만 직렬화하고 id별 생성·교체·청소는 직렬화하지 않는다(이슈 247).
   */
  private async removeBin(full: string): Promise<void> {
    // 확인과 등록 사이에 await가 없다 — 프로세스 하나에서 원자적이다.
    if (this.removing.has(full)) return;
    this.removing.add(full);
    try {
      const { size } = await stat(full);
      await rm(full, { force: true });
      this.usedBytes = Math.max(0, this.usedBytes - size);
    } catch (e) {
      if (!isMissing(e)) throw e;
    } finally {
      this.removing.delete(full);
    }
  }

  /** 메타 없는 봉투·임시 파일은 쓰는 중일 수 있어 1시간을 기다린다. */
  async sweep(now: Date): Promise<number> {
    let removed = 0;
    let failure: unknown = null;
    for (const name of await readdir(this.dir)) {
      try {
        if (await this.sweepEntry(name, now)) removed++;
      } catch (e) {
        failure ??= e;
      }
    }
    if (failure !== null) throw failure;
    return removed;
  }

  private async sweepEntry(name: string, now: Date): Promise<boolean> {
    const full = join(this.dir, name);
    if (name.endsWith('.json')) {
      const id = name.slice(0, -'.json'.length);
      if (!SHARE_ID_RE.test(id)) return false;
      const meta = await this.readMeta(id);
      if (meta === 'corrupt') return true;
      if (meta && Date.parse(meta.expires_at) <= now.getTime()) {
        await this.delete(id);
        return true;
      }
      return false;
    }
    const isTmp = name.endsWith('.tmp');
    const binId = name.endsWith('.bin') ? name.slice(0, -'.bin'.length) : null;
    let orphan = isTmp;
    if (binId !== null && SHARE_ID_RE.test(binId)) {
      const meta = await this.readMeta(binId);
      if (meta === 'corrupt') return true;
      orphan = meta === null;
    }
    if (!orphan) return false;
    // 이 목록을 만든 뒤 같은 쌍의 다른 파일을 지우면서 이 파일도 사라졌을 수 있다 — 이미 된 일이다.
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(full)).mtimeMs;
    } catch (e) {
      if (isMissing(e)) return false;
      throw e;
    }
    if (now.getTime() - mtimeMs <= ORPHAN_AGE_MS) return false;
    if (isTmp) await rm(full, { force: true });
    else await this.removeBin(full);
    return true;
  }
}

/** 만료 시각을 못 읽는 메타를 통과시키면 영원히 서빙된다 — NaN은 비교가 늘 거짓이다. */
function parseMeta(text: string): ShareMeta | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Partial<ShareMeta>;
  if (typeof m.expires_at !== 'string' || !Number.isFinite(Date.parse(m.expires_at))) return null;
  if (typeof m.token_hash !== 'string') return null;
  return m as ShareMeta;
}
