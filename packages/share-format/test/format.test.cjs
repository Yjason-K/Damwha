const { test } = require("node:test");
const assert = require("node:assert/strict");
const f = require("../dist/cjs/index.js");
const { SHARE_DURATION_DAYS } = require("@damwha/contracts");

const payload = () => ({
  v: 1,
  created_at: "2026-10-09T00:00:00.000Z",
  ui_language: "ko",
  meeting: { title: "주간 회의 🗓️", recorded_at: "2026-10-08T01:00:00.000Z", duration_ms: 3_600_000 },
  speakers: [{ ref: "s1", name: "김담화" }, { ref: "s2", name: null }],
  summary: { topics: ["배포 일정"], segments: [{ title: "배포", bullets: ["다음 주 화요일 🚀"], start_ms: 0, end_ms: 60_000 }] },
  lenses: [{ kind: "action", text: "릴리스 노트 쓰기", done: false, due_at: "2026-10-14", assignee_ref: "s1", start_ms: 1000, linkable: true }],
  transcript: [{ speaker_ref: "s1", start_ms: 1000, end_ms: 4000, text: "가".repeat(10_000) }],
  note: { body_md: "## 메모\n- 확인 ✅" },
});

test("왕복 — 한글·이모지·긴 문자열이 그대로 돌아온다", async () => {
  const key = f.generateShareKey();
  const env = await f.encryptShare(payload(), key);
  assert.equal(env[0], f.SHARE_FORMAT_VERSION);
  assert.deepEqual(await f.decryptShare(env, key), payload());
});

test("같은 페이로드도 매번 다른 봉투다 (IV)", async () => {
  const key = f.generateShareKey();
  const a = await f.encryptShare(payload(), key);
  const b = await f.encryptShare(payload(), key);
  assert.notDeepEqual(Buffer.from(a), Buffer.from(b));
});

test("키는 32바이트 base64url (43자)", () => {
  const key = f.generateShareKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(f.fromBase64Url(key).length, 32);
});

const rejects = (p, code) => assert.rejects(p, (e) => e instanceof f.ShareFormatError && e.code === code);

test("다른 키 → bad_key", async () => {
  const env = await f.encryptShare(payload(), f.generateShareKey());
  await rejects(f.decryptShare(env, f.generateShareKey()), "bad_key");
});

test("암호문 한 바이트 변조 → bad_key (GCM 태그)", async () => {
  const key = f.generateShareKey();
  const env = await f.encryptShare(payload(), key);
  env[env.length - 1] ^= 0x01;
  await rejects(f.decryptShare(env, key), "bad_key");
});

test("버전 바이트가 다르면 unsupported_version", async () => {
  const key = f.generateShareKey();
  const env = await f.encryptShare(payload(), key);
  env[0] = 2;
  await rejects(f.decryptShare(env, key), "unsupported_version");
});

test("너무 짧은 봉투 → bad_envelope", async () => {
  await rejects(f.decryptShare(new Uint8Array(10), f.generateShareKey()), "bad_envelope");
});

test("키 형식이 틀리면 bad_key", async () => {
  const env = await f.encryptShare(payload(), f.generateShareKey());
  await rejects(f.decryptShare(env, "not base64url!"), "bad_key");
  await rejects(f.decryptShare(env, f.toBase64Url(new Uint8Array(16))), "bad_key");
});

test("16바이트 키로는 암호화도 거절한다 (AES-128로 조용히 내려가지 않는다)", async () => {
  await rejects(f.encryptShare(payload(), f.toBase64Url(new Uint8Array(16))), "bad_key");
});

test("v1 모양이 아니면 bad_payload — 생성도 복호화도", async () => {
  const key = f.generateShareKey();
  await rejects(f.encryptShare({ v: 2 }, key), "bad_payload");
  await rejects(f.decryptShare(await sealJson(JSON.stringify({ v: 2 }), key), key), "bad_payload");
});

test("isSharePayloadV1 — 선택 섹션은 없어도 되고, 있으면 모양이 맞아야 한다", () => {
  const p = payload();
  assert.equal(f.isSharePayloadV1(p), true);
  const { summary, lenses, transcript, note, ...bare } = p;
  assert.equal(f.isSharePayloadV1(bare), true);
  assert.equal(f.isSharePayloadV1({ ...bare, note: { body_md: 3 } }), false);
  assert.equal(f.isSharePayloadV1({ ...bare, lenses: {} }), false);
  assert.equal(f.isSharePayloadV1({ ...bare, ui_language: "ja" }), false);
  assert.equal(f.isSharePayloadV1(null), false);
});

test("공유 id 규칙과 기간", () => {
  assert.match("7-AAAAAAAAAAAAAAAAAAAAAA", f.SHARE_ID_RE);
  assert.match("30-abcdefghijklmnopqrstu_", f.SHARE_ID_RE);
  for (const bad of ["2-AAAAAAAAAAAAAAAAAAAAAA", "0-AAAAAAAAAAAAAAAAAAAAAA", "7-AAAA", "7_AAAAAAAAAAAAAAAAAAAAAA", "../d7/x"]) {
    assert.doesNotMatch(bad, f.SHARE_ID_RE);
  }
  // 목록 밖의 기간은 어떤 숫자든 통과하지 않는다.
  for (let d = 0; d <= 400; d++) {
    if (!SHARE_DURATION_DAYS.includes(d)) assert.doesNotMatch(`${d}-AAAAAAAAAAAAAAAAAAAAAA`, f.SHARE_ID_RE, String(d));
  }
  assert.equal(f.shareIdDays("1-AAAAAAAAAAAAAAAAAAAAAA"), 1);
});

test("be가 만드는 id·삭제 토큰", () => {
  for (const d of SHARE_DURATION_DAYS) {
    const id = f.newShareId(d);
    assert.match(id, f.SHARE_ID_RE);
    assert.equal(f.SHARE_ID_RE.exec(id)?.[1], String(d));
    assert.equal(f.shareIdDays(id), d);
  }
  assert.notEqual(f.newShareId(7), f.newShareId(7));
  assert.match(f.newDeleteToken(), f.DELETE_TOKEN_RE);
  assert.notEqual(f.newDeleteToken(), f.newDeleteToken());
});

test("봉투 상한은 5MiB", () => {
  assert.equal(f.SHARE_MAX_ENVELOPE_BYTES, 5 * 1024 * 1024);
});

// ── #129: 복호화한 내용의 크기와 모양 ─────────────────────────────────────────────

const zlib = require("node:zlib");

/** encryptShare를 거치지 않고 임의의 평문(이미 gzip된 바이트)으로 봉투를 만든다 — 조작된 링크 흉내. */
async function sealRaw(gz, keyB64) {
  const key = await crypto.subtle.importKey("raw", f.fromBase64Url(keyB64), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, gz));
  const out = new Uint8Array(1 + 12 + sealed.length);
  out[0] = f.SHARE_FORMAT_VERSION;
  out.set(iv, 1);
  out.set(sealed, 13);
  return out;
}
const sealJson = (text, key) => sealRaw(zlib.gzipSync(Buffer.from(text, "utf8")), key);

/** 직렬화 길이가 정확히 n바이트가 되도록 발화 text를 한글(3바이트)과 ASCII로 채운다. */
function payloadOfBytes(n) {
  const p = payload();
  p.transcript[0].text = "";
  const base = Buffer.byteLength(JSON.stringify(p));
  const fill = n - base;
  p.transcript[0].text = "가".repeat(Math.floor(fill / 3)) + "a".repeat(fill % 3);
  assert.equal(Buffer.byteLength(JSON.stringify(p)), n);
  return p;
}

test("한도 상수", () => {
  assert.deepEqual(f.SHARE_LIMITS, {
    plainBytes: 16 * 1024 * 1024,
    speakers: 1_000,
    topics: 100,
    segments: 500,
    bulletsPerSegment: 50,
    lenses: 2_000,
    transcript: 20_000,
    noteChars: 100_000,
  });
});

test("gzip 폭탄 — 풀린 크기가 한도를 넘으면 끝까지 풀지 않고 bad_payload", async () => {
  const key = f.generateShareKey();
  const bomb = zlib.gzipSync(Buffer.alloc(f.SHARE_LIMITS.plainBytes + 1, 0x20));
  assert.ok(bomb.length < f.SHARE_MAX_ENVELOPE_BYTES);
  await rejects(f.decryptShare(await sealRaw(bomb, key), key), "bad_payload");
});

test("평문이 정확히 한도면 통과하고 1바이트 넘으면 양쪽이 거절한다", async () => {
  const key = f.generateShareKey();
  const at = payloadOfBytes(f.SHARE_LIMITS.plainBytes);
  assert.deepEqual(await f.decryptShare(await f.encryptShare(at, key), key), at);
  const over = payloadOfBytes(f.SHARE_LIMITS.plainBytes + 1);
  await rejects(f.encryptShare(over, key), "too_large");
  await rejects(f.decryptShare(await sealJson(JSON.stringify(over), key), key), "bad_payload");
});

/** 각 개수 한도: 한도면 통과, 하나 넘으면 생성은 too_large, 뷰어는 거절. */
const countCases = [
  ["speakers", (p, n) => { p.speakers = Array.from({ length: n }, (_, i) => ({ ref: `s${i + 1}`, name: null })); }],
  ["topics", (p, n) => { p.summary.topics = Array.from({ length: n }, (_, i) => `t${i}`); }],
  ["segments", (p, n) => { p.summary.segments = Array.from({ length: n }, () => ({ title: "x", bullets: [], start_ms: 0, end_ms: 0 })); }],
  ["bulletsPerSegment", (p, n) => { p.summary.segments[0].bullets = Array.from({ length: n }, () => "b"); }],
  ["lenses", (p, n) => { p.lenses = Array.from({ length: n }, () => ({ ...payload().lenses[0] })); }],
  ["transcript", (p, n) => { p.transcript = Array.from({ length: n }, () => ({ speaker_ref: null, start_ms: 0, end_ms: 0, text: "" })); }],
  ["noteChars", (p, n) => { p.note.body_md = "가".repeat(n); }],
];
for (const [limit, set] of countCases) {
  test(`개수 한도 ${limit} — 한도는 통과, 넘으면 too_large / 거절`, async () => {
    const key = f.generateShareKey();
    const at = payload();
    set(at, f.SHARE_LIMITS[limit]);
    assert.equal(f.isSharePayloadV1(at), true);
    assert.deepEqual(await f.decryptShare(await f.encryptShare(at, key), key), at);
    const over = payload();
    set(over, f.SHARE_LIMITS[limit] + 1);
    assert.equal(f.isSharePayloadV1(over), false);
    await rejects(f.encryptShare(over, key), "too_large");
    await rejects(f.decryptShare(await sealJson(JSON.stringify(over), key), key), "bad_payload");
  });
}

test("isSharePayloadV1 — 렌더러가 읽는 모든 필드의 모양을 본다", () => {
  const bad = [
    ["recorded_at이 날짜가 아님", (p) => { p.meeting.recorded_at = "어제"; }],
    ["meeting.title이 숫자", (p) => { p.meeting.title = 3; }],
    ["duration_ms가 문자열", (p) => { p.meeting.duration_ms = "1"; }],
    ["speaker ref가 숫자", (p) => { p.speakers[0].ref = 1; }],
    ["speaker name이 객체", (p) => { p.speakers[0].name = {}; }],
    ["speaker가 null", (p) => { p.speakers[0] = null; }],
    ["topic이 객체", (p) => { p.summary.topics[0] = { a: 1 }; }],
    ["bullets가 문자열", (p) => { p.summary.segments[0].bullets = "x"; }],
    ["segment start_ms가 null", (p) => { p.summary.segments[0].start_ms = null; }],
    ["lens kind가 목록 밖", (p) => { p.lenses[0].kind = "todo"; }],
    ["lens done이 문자열", (p) => { p.lenses[0].done = "false"; }],
    ["lens due_at이 숫자", (p) => { p.lenses[0].due_at = 1; }],
    ["lens assignee_ref가 숫자", (p) => { p.lenses[0].assignee_ref = 1; }],
    ["lens linkable 없음", (p) => { delete p.lenses[0].linkable; }],
    ["utterance가 null", (p) => { p.transcript[0] = null; }],
    ["utterance text가 객체", (p) => { p.transcript[0].text = { $$typeof: 1 }; }],
    ["utterance speaker_ref가 숫자", (p) => { p.transcript[0].speaker_ref = 2; }],
    ["created_at이 숫자", (p) => { p.created_at = 0; }],
  ];
  for (const [name, mutate] of bad) {
    const p = payload();
    mutate(p);
    assert.equal(f.isSharePayloadV1(p), false, name);
  }
  // 선택 필드의 null 허용과 모르는 필드는 그대로 통과한다.
  const ok = payload();
  ok.meeting.title = null;
  ok.meeting.duration_ms = null;
  ok.lenses[0] = { ...ok.lenses[0], due_at: null, assignee_ref: null, start_ms: null };
  ok.transcript[0].speaker_ref = null;
  ok.extra = { future: true };
  assert.equal(f.isSharePayloadV1(ok), true);
});

test("JSON 1e400(Infinity) 숫자는 bad_payload", async () => {
  const key = f.generateShareKey();
  const text = JSON.stringify(payload()).replace('"duration_ms":3600000', '"duration_ms":1e400');
  assert.ok(text.includes("1e400"));
  await rejects(f.decryptShare(await sealJson(text, key), key), "bad_payload");
});

test("생성 쪽도 직렬화한 모양을 본다 — 모양이 틀리면 too_large가 아니라 bad_payload", async () => {
  const key = f.generateShareKey();
  const p = payload();
  p.meeting.recorded_at = "어제";
  await rejects(f.encryptShare(p, key), "bad_payload");
  const nan = payload();
  nan.meeting.duration_ms = NaN; // JSON에서 null이 되지만 그 자리는 number|null이라 통과한다
  await f.encryptShare(nan, key);
  const undef = payload();
  undef.transcript[0].speaker_ref = undefined; // 직렬화하면 키가 사라진다 — 뷰어가 거절할 모양
  await rejects(f.encryptShare(undef, key), "bad_payload");
});
