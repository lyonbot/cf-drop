/**
 * Browser-side locale detection.
 *
 * The UI language is picked once, at startup, from the browser's preferred languages
 * (`navigator.languages`, which follows the browser / OS UI language). It can be
 * overridden by setting `localStorage['cf-drop-lang']` to one of the supported codes.
 * Anything we don't support falls back to English.
 */

export const SUPPORTED_LOCALES = ['en', 'zh', 'ja'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_STORAGE_KEY = 'cf-drop-lang';

/** BCP 47 tag for `<html lang>` and `Intl` APIs. */
export const LOCALE_HTML_TAG: Record<Locale, string> = {
  en: 'en',
  zh: 'zh-CN',
  ja: 'ja',
};

/** Map one BCP 47 language tag (e.g. `zh-TW`, `ja-JP`, `en-GB`) to a supported locale. */
export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  return (SUPPORTED_LOCALES as readonly string[]).includes(primary) ? (primary as Locale) : null;
}

/** First supported locale in the user's preference list, else English. */
export function pickLocale(
  preferred: readonly (string | null | undefined)[],
  override?: string | null
): Locale {
  const forced = matchLocale(override);
  if (forced) return forced;
  for (const tag of preferred) {
    const hit = matchLocale(tag);
    if (hit) return hit;
  }
  return DEFAULT_LOCALE;
}

export function detectLocale(): Locale {
  if (typeof navigator === 'undefined') return DEFAULT_LOCALE;
  let override: string | null = null;
  try {
    override = localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // Storage can be unavailable (privacy mode, sandboxed frames).
  }
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  return pickLocale(preferred, override);
}

/** The active locale. Fixed for the lifetime of the page. */
export const locale: Locale = detectLocale();

if (typeof document !== 'undefined') {
  document.documentElement.lang = LOCALE_HTML_TAG[locale];
}
