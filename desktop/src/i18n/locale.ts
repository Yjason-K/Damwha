/**
 * 화면 언어 규칙 — `@damwha/contracts`의 사본이다 (다국어 스펙 2026-09-26 §3.1).
 *
 * 사본인 이유는 패키징이다 — main은 tsc로만 빌드하고, check-bundle이 runtime dependencies 0개·asar 안 node_modules
 * 없음을 단언한다. desktop이 contracts에서 더 가져올 것이 없어 사본을 정책으로 둔다(#192). 두 벌이 어긋나면
 * tests/i18n/locale.test.ts가 잡는다.
 */
export const UI_LANGUAGES = ["ko", "en"] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];

export function isUiLanguage(v: unknown): v is UiLanguage {
  return (UI_LANGUAGES as readonly unknown[]).includes(v);
}

export function pickUiLanguage(locales: readonly string[]): UiLanguage {
  for (const raw of locales) {
    const tag = raw.trim().toLowerCase();
    for (const lang of UI_LANGUAGES) {
      if (tag === lang || tag.startsWith(`${lang}-`) || tag.startsWith(`${lang}_`)) return lang;
    }
  }
  return "en";
}
