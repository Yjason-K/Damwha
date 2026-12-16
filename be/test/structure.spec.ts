import { SHARE_DURATION_DAYS } from '@damwha/contracts';
import { CHUNK_BYTES } from '../src/live/live.service';
import { APP_WORKER_PREFIX } from '../src/jobs/worker-identity';
import { MEETING_STATUSES } from '../src/meetings/meeting-stages';
import { readdirSync } from 'fs';
import { join } from 'path';
import { REPO, extractOne, read, sqlWrites, srcFiles, stripComments } from './support/source';

// 주석으로만 적혀 있던 구조 규칙을 소스를 읽어 지킨다(#187). 주석 안의 글자에 걸리지 않게 stripComments를 거친다.
const code = (rel: string) => stripComments(read(rel));

describe('구조 규칙', () => {
  it('live 경로는 StorageService.save()를 부르지 않는다 — save는 writeFile(truncate)이라 녹음을 지운다', () => {
    const files = [...srcFiles('be/src/live'), 'be/src/storage/live-audio.service.ts'];
    expect(files.length).toBeGreaterThan(3);
    const offenders = files.filter((f) => /\.save\s*\(/.test(code(f)));
    expect(offenders).toEqual([]);
  });

  it('expireDue는 스위퍼(SharesService.sweep)만 부른다', () => {
    const calls = srcFiles().flatMap((f) =>
      [...code(f).matchAll(/\.expireDue\s*\(/g)].map(() => f));
    expect(calls).toEqual(['be/src/shares/shares.service.ts']);
    const sweep = extractOne(code('be/src/shares/shares.service.ts'), /async sweep\(\)[^{]*\{([\s\S]*?)\n {2}\}/);
    expect(sweep).toContain('.expireDue(');
  });

  it('app_setting을 쓰는 SQL은 settings.repository에만 있다 — 공유 키 셋은 worker가 유일한 writer다', () => {
    const writers = srcFiles().filter((f) => sqlWrites(code(f), 'app_setting') > 0);
    expect(writers).toEqual(['be/src/settings/settings.repository.ts']);
  });

  it('integrations는 클라이언트 설정 파일을 직접 쓰지 않는다 — 각 클라이언트 CLI만 부른다', () => {
    const files = srcFiles('be/src/integrations');
    const offenders = files.filter((f) =>
      /\b(writeFile|appendFile|createWriteStream|copyFile|open)(Sync)?\s*\(/.test(code(f)));
    expect(offenders).toEqual([]);
  });

  it('오래된 creating을 철회 대기로 돌릴 때 쓰는 기간은 공유 최장 기간과 같다', () => {
    const days = extractOne(code('be/src/shares/shares.repository.ts'),
      /status='revoke_pending', expires_at = created_at \+ interval '(\d+) days'/);
    expect(Number(days)).toBe(Math.max(...SHARE_DURATION_DAYS));
  });

  it('API 화자 목록은 worker persist의 provisional GC와 같은 참조 술어로 거른다', () => {
    // API는 "참조가 하나라도 있으면 남긴다"(OR EXISTS), worker는 "하나도 없으면 지운다"(AND NOT EXISTS) — 서로의 부정이다.
    const refs = (block: string, joiner: string) =>
      [...block.matchAll(new RegExp(`${joiner} \\((SELECT 1 FROM \\w+ WHERE \\w+ = s\\.id)\\)`, 'g'))].map((m) => m[1]).sort();
    const api = extractOne(code('be/src/speakers/speakers.repository.ts'),
      /async list\(exec: Queryable\)[\s\S]*?(WHERE s\.enrollment_status <> 'provisional'[\s\S]*?)ORDER BY/);
    const worker = extractOne(read('be/worker/damwha_worker/db/meetings.py'),
      /DELETE FROM speaker s\s+(WHERE s\.enrollment_status='provisional'[\s\S]*?)"""/);
    expect(refs(api, 'OR EXISTS')).toHaveLength(3);
    expect(refs(api, 'EXISTS')).toHaveLength(3);
    expect(refs(worker, 'AND NOT EXISTS')).toEqual(refs(api, 'OR EXISTS'));
    expect(refs(worker, 'EXISTS')).toHaveLength(3);
  });
});

describe('DB와 같은 값', () => {
  it('MEETING_STATUSES는 마지막 마이그레이션의 meeting_status_check와 같다', () => {
    const dir = 'be/src/database/migrations';
    // 001의 CHECK는 이름 없이 인라인이다. 022부터 이름 붙은 제약을 갈아 끼우므로 그중 마지막을 본다.
    const files = readdirSync(join(REPO, dir)).filter((f) => f.endsWith('.sql')).sort();
    // 그 제약을 마지막으로 건드린 파일에서 읽어야 한다 — 모르는 모양으로 바꿨으면 여기서 throw한다.
    const last = files.filter((f) => /meeting_status_check/i.test(read(`${dir}/${f}`))).pop()!;
    const list = extractOne(read(`${dir}/${last}`), /CONSTRAINT meeting_status_check\s+CHECK \(status IN \(([^)]*)\)\)/g);
    const latest = [...list.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    expect([...MEETING_STATUSES].sort()).toEqual(latest);
  });
});

describe('fe와 같은 값', () => {
  const pcm = read('fe/src/features/meeting/lib/pcm-convert.ts');

  it('청크 크기는 fe pcm-convert와 같다', () => {
    const samples = Number(extractOne(pcm, /export const CHUNK_SAMPLES = (\d+);/));
    extractOne(pcm, /export const CHUNK_BYTES = (CHUNK_SAMPLES \* 2);/);
    expect(CHUNK_BYTES).toBe(samples * 2);
  });

  it('be가 capture_error에 쓰는 코드는 fe CaptureErrorCode가 전부 안다', () => {
    const feBlock = extractOne(read('fe/src/features/meeting/api/types.ts'),
      /export type CaptureErrorCode =([\s\S]*?);/);
    const fe = new Set([...feBlock.matchAll(/"(\w+)"/g)].map((m) => m[1]));
    const live = code('be/src/live/live.service.ts');
    const browserBlock = extractOne(live, /const CAPTURE_FAILURES: Record<string, string> = \{([\s\S]*?)\};/);
    const browser = [...browserBlock.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
    expect(browser.length).toBeGreaterThan(0);
    // 브라우저가 보내는 코드 밖은 서버가 직접 쓰는 코드다. 각각 be/src/live에 리터럴로 있어야 한다.
    const server = [...fe].filter((c) => !browser.includes(c)).sort();
    expect(server).toEqual(['capture_failed', 'capture_gap', 'preview_worker_lost', 'producer_abandoned']);
    const liveCode = srcFiles('be/src/live').map(code).join('\n');
    for (const c of server) expect(liveCode).toContain(`code: '${c}'`);
    for (const c of browser) expect(fe.has(c)).toBe(true);
    // 거꾸로, be가 capture_error에 직접 쓰는 코드는 모두 fe가 안다.
    const written = [...liveCode.matchAll(/setCaptureError(?:IfUnset)?\(\s*\w+,\s*[\w.]+,\s*\{\s*code: '(\w+)'/g)].map((m) => m[1]);
    const folded = [...extractOne(live, /private captureFailure\([^)]*\)[^{]*\{([\s\S]*?)\n {2}\}/).matchAll(/code: '(\w+)'/g)].map((m) => m[1]);
    expect(written.length).toBeGreaterThan(0);
    // 리터럴로 못 읽는 호출은 captureFailure 결과를 넘기는 한 곳뿐이다 — 다른 모양의 호출이 생기면 여기서 걸린다.
    const calls = [...liveCode.matchAll(/\.setCaptureError(?:IfUnset)?\(/g)].length;
    expect(liveCode.match(/setCaptureError\(\s*\w+,\s*[\w.]+,\s*captureError\s*\)/g)).toHaveLength(1);
    expect(calls).toBe(written.length + 1);
    expect(folded).toEqual(['capture_failed']);
    for (const c of [...written, ...folded]) expect(fe.has(c)).toBe(true);
  });

  it('공유 스냅샷의 speaker_key는 fe mappers의 화자 식별 키와 같은 식이다', () => {
    const mappers = code('fe/src/features/meeting/api/mappers.ts');
    const fe = extractOne(mappers, /const identityKey = \(u: WireUtterance\) => (u\.\w+ \?\? u\.\w+);/);
    // 화자 번호를 매기는 곳이 이 키를 쓰는지 — 선언만 남고 다른 키로 묶으면 여기서 걸린다
    extractOne(mappers, /(const key = identityKey\(u\);\s*if \(!spkOf\.has\(key\)\) spkOf\.set\(key,)/);
    const be = extractOne(code('be/src/shares/share-snapshot.ts'), /COALESCE\((u\.\w+, u\.\w+)\) AS speaker_key/);
    const fields = (s: string) => [...s.matchAll(/u\.(\w+)/g)].map((m) => m[1]);
    expect(fields(fe)).toEqual(['speaker_id', 'diar_label']);
    expect(fields(be)).toEqual(fields(fe));
  });
});

describe('desktop·worker와 같은 값', () => {
  it('앱이 띄운 worker의 신분 접두사는 desktop config와 같다', () => {
    const desktop = extractOne(code('desktop/src/config/config.ts'), /export const APP_WORKER_PREFIX = "([^"]+)";/);
    expect(APP_WORKER_PREFIX).toBe(desktop);
    // desktop이 그 접두사로 RUN_WORKER_ID를 만든다
    extractOne(code('desktop/src/config/config.ts'), /(const RUN_WORKER_ID = `\$\{APP_WORKER_PREFIX\}\$\{randomUUID\(\)\}`;)/);
    // 그리고 그 값을 자식 env의 WORKER_ID로 넘긴다
    extractOne(code('desktop/src/config/config.ts'), /(WORKER_ID: RUN_WORKER_ID \})/);
  });

  it('라이브 stop의 markUploaded는 워커 finalize_live_session과 같은 SET을 쓴다(capture_error는 둘 다 건드리지 않는다)', () => {
    const set = (sql: string) => sql.replace(/\$\d+|%s/g, '?').replace(/\s+/g, ' ').trim();
    // 자리표시자는 번호까지 본다 — duration_ms가 $2(durationMs)에 묶여 있어야 한다
    const raw = extractOne(code('be/src/meetings/meetings.repository.ts'),
      /async markUploaded[\s\S]*?(`UPDATE meeting SET [^`]*`,\s*\[[^\]]*\])/);
    expect(raw.replace(/\s+/g, ' ')).toBe("`UPDATE meeting SET status='uploaded', duration_ms=$2, error=NULL WHERE id=$1 AND status='recording'`, [id, durationMs]");
    const be = extractOne(raw, /SET ([^`]*?) WHERE id=/);
    const worker = extractOne(read('be/worker/damwha_worker/db/live.py'),
      /def finalize_live_session[\s\S]*?UPDATE meeting SET ([\s\S]*?)\s+WHERE id=%s AND status='recording'/);
    expect(set(be)).toBe("status='uploaded', duration_ms=?, error=NULL");
    expect(set(worker)).toBe(set(be));
  });
});
