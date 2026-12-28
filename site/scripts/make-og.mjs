// 언어별 OG 이미지(1200×630)를 Playwright로 한 번 렌더해 커밋한다(스펙 §6.1). 빌드에는 끼지 않는다.
//   pnpm site og
// 색은 고정값이다 — 미리보기는 라이트·다크와 무관하게 같게 보여야 한다. 노선 색은 fe의 --spk-N-solid(라이트)와 같다.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const siteRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const font = (f) => `url(data:font/woff2;base64,${readFileSync(join(siteRoot, "src/styles/fonts", f)).toString("base64")})`;
const mark = readFileSync(join(siteRoot, "../fe/public/favicon.svg"), "utf8");
const TITLES = {
  en: { title: "Wait, who said that?", sub: "Private, speaker-attributed conversation search for Mac" },
  ko: { title: "그때 누가 뭐라고 했더라?", sub: "내 Mac에서 도는 화자별 대화 기록·검색" },
};

const html = ({ title, sub }) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face{font-family:W;font-weight:400 1000;src:${font("wanted-sans-latin.woff2")};unicode-range:U+0-2FFF}
  @font-face{font-family:W;font-weight:400 1000;src:${font("wanted-sans-ko.woff2")};unicode-range:U+3000-D7A3}
  body{margin:0;width:1200px;height:630px;background:#f1f5f5;color:#0f161e;font-family:W,sans-serif;overflow:hidden;position:relative}
  .brand{position:absolute;left:64px;top:56px;display:flex;align-items:center;gap:14px;font-size:30px;font-weight:700}
  .brand svg{width:46px;height:46px}
  h1{position:absolute;left:62px;top:132px;margin:0;width:606px;word-break:keep-all;font-size:100px;line-height:1.04;letter-spacing:-0.04em;font-weight:800}
  p{position:absolute;left:64px;top:370px;margin:0;width:470px;word-break:keep-all;font-size:26px;line-height:1.4;color:#46535f}
  svg.map{position:absolute;inset:0;fill:none;stroke-width:18}
</style></head><body>
  <svg class="map" viewBox="0 0 1200 630"><g stroke-linejoin="round">
    <path stroke="#cf4f7e" d="M700 700V480L760 420H1300"/><path stroke="#b4790f" d="M724 700V490L770 444H1300"/>
    <path stroke="#415fd7" d="M-20 574H420L800 194H1300"/><path stroke="#199137" d="M-20 550H510L842 218H1130L1300 388"/>
  </g><g fill="#fff" stroke="#0f161e" stroke-width="5">
    <circle cx="150" cy="574" r="11"/><circle cx="300" cy="550" r="11"/><circle cx="880" cy="194" r="11"/><circle cx="1100" cy="218" r="11"/><circle cx="850" cy="444" r="11"/><circle cx="1010" cy="420" r="11"/>
    <circle cx="990" cy="194" r="20" fill="#1ddca5" stroke-width="8"/></g></svg>
  <div class="brand">${mark}Damwha</div><h1>${title}</h1><p>${sub}</p>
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
