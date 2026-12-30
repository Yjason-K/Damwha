// 언어별 OG 이미지(1200×630)를 Playwright로 한 번 렌더해 커밋한다(스펙 §6.1). 빌드에는 끼지 않는다.
//   pnpm site og
// 색은 고정값이다 — 미리보기는 라이트·다크와 무관하게 같게 보여야 한다. site.css의 라이트 값과 같다.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const font = (f) => `url(data:font/woff2;base64,${readFileSync(join(siteRoot, "src/styles/fonts", f)).toString("base64")})`;
const mark = readFileSync(join(siteRoot, "../fe/public/favicon.svg"), "utf8");
const TITLES = {
  en: { title: "Wait, who said that?", sub: "Private, speaker-attributed conversation search for Mac", q: "system", line: "They lose the chance to fully understand the system." },
  ko: { title: "그때 누가 뭐라고 했더라?", sub: "내 Mac에서 동작하는 화자별 대화 기록·검색", q: "시스템", line: "시스템을 온전히 이해할 기회를 빼앗긴다." },
};

const html = ({ title, sub, q, line }) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face{font-family:W;font-weight:400 1000;src:${font("wanted-sans-latin.woff2")};unicode-range:U+0-2FFF}
  @font-face{font-family:W;font-weight:400 1000;src:${font("wanted-sans-ko.woff2")};unicode-range:U+3000-D7A3}
  body{margin:0;width:1200px;height:630px;background:#eceff0;color:#14191b;font-family:W,sans-serif;overflow:hidden;position:relative}
  .brand{position:absolute;left:72px;top:60px;display:flex;align-items:center;gap:14px;font-size:30px;font-weight:620}
  .brand svg{width:46px;height:46px}
  h1{position:absolute;left:68px;top:158px;margin:0;white-space:nowrap;font-size:104px;line-height:1.14;letter-spacing:-0.04em;font-weight:620}
  p{position:absolute;left:72px;top:296px;margin:0;font-size:30px;color:#50595d}
  .bar{position:absolute;left:72px;right:72px;top:404px;height:300px;border-radius:20px;background:#fff;color:#14191b;box-shadow:0 0 0 1px #d3d9db,0 24px 56px -20px rgb(20 25 27/.3)}
  .q{display:flex;align-items:center;gap:20px;height:96px;padding:0 32px;border-bottom:1px solid #d3d9db;font-size:36px;font-weight:500}
  .q svg{width:34px}
  .hit{margin:18px;padding:22px;border-radius:12px;background:#cdf5e7;font-size:28px;font-weight:550;white-space:nowrap;overflow:hidden}
</style></head><body>
  <div class="brand">${mark}Damwha</div><h1>${title}</h1><p>${sub}</p>
  <div class="bar"><div class="q"><svg viewBox="0 0 20 20" fill="none" stroke="#50595d" stroke-width="1.75" stroke-linecap="round"><circle cx="8.75" cy="8.75" r="5.75"/><path d="m13.2 13.2 4.3 4.3"/></svg>${q}</div><div class="hit">${line}</div></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const [lang, copy] of Object.entries(TITLES)) {
  await page.setContent(html(copy), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(siteRoot, `public/og-${lang}.png`) });
  console.log(`public/og-${lang}.png`);
}
await browser.close();
