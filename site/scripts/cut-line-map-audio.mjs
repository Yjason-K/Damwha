// 히어로 노선도의 발화 음성을 데모 시드 원본에서 잘라 커밋한다. 빌드에는 끼지 않는다.
//   pnpm site line-audio   (ffmpeg 필요)
// 음성은 Google NotebookLM으로 만든 합성 대화다(demo/README.md).
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONVERSATIONS } from "../src/data/line-map.ts";

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(siteRoot, "public/media/line-map");
mkdirSync(out, { recursive: true });
for (const c of CONVERSATIONS) {
  const src = join(siteRoot, "../demo/seed/storage/meetings", c.id, "normalized.flac");
  for (const u of c.utterances.filter((x) => x.stop)) {
    execFileSync("ffmpeg", [
      "-v", "error", "-y", "-ss", String(u.start), "-t", (u.end - u.start).toFixed(3), "-i", src,
      "-ac", "1", "-c:a", "aac", "-b:a", "40k", "-movflags", "+faststart", join(out, `${u.id}.m4a`),
    ]);
    console.log(`${u.id}.m4a`);
  }
}
