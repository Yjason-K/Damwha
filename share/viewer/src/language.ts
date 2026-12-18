import { pickUiLanguage, type UiLanguage } from '@damwha/contracts';

export function viewerLanguage(locales: readonly string[], fallback: UiLanguage): UiLanguage {
  const known = locales.some((l) => /^(ko|en)([-_]|$)/i.test(l.trim()));
  return known ? pickUiLanguage(locales) : fallback;
}
