// 히어로 검색의 발화 음성과 파형을 데모 시드 원본에서 잘라 커밋한다. 빌드에는 끼지 않는다.
//   pnpm site sample-audio   (ffmpeg 필요)
// 음성은 Google NotebookLM으로 만든 합성 대화다(demo/README.md).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONVERSATIONS } from "../src/data/sample.ts";

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(siteRoot, "public/media/sample");
mkdirSync(out, { recursive: true });
const BARS = 120;
const peaks = {};
for (const c of CONVERSATIONS) {
  const src = join(siteRoot, "../demo/seed/storage/meetings", c.id, "normalized.flac");
  for (const u of c.utterances) {
    execFileSync("ffmpeg", [
      "-v", "error", "-y", "-ss", String(u.start), "-t", (u.end - u.start).toFixed(3), "-i", src,
      "-ac", "1", "-c:a", "aac", "-b:a", "40k", "-movflags", "+faststart", join(out, `${u.id}.m4a`),
    ]);
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", join(out, `${u.id}.m4a`), "-ac", "1", "-ar", "8000", "-f", "f32le", "-"], { maxBuffer: 1 << 26 });
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const step = pcm.length / BARS;
    const rms = Array.from({ length: BARS }, (_, i) => {
      const part = pcm.subarray(Math.floor(i * step), Math.floor((i + 1) * step));
      return Math.sqrt(part.reduce((a, x) => a + x * x, 0) / part.length);
    });
    const max = Math.max(...rms);
    peaks[u.id] = rms.map((x) => Math.round((x / max) * 100));
  }
}
writeFileSync(join(siteRoot, "src/data/sample-peaks.json"), `${JSON.stringify(peaks)}\n`);
