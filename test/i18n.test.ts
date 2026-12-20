import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { localeFromAcceptLanguage } from '../src/lib/page-i18n';

// The web UI's i18n modules are loaded by path so the Worker tsconfig doesn't type-check
// DOM code; the web tsconfig already enforces that zh/ja define exactly the keys en defines.
const I18N_DIR = path.resolve(import.meta.dirname, '../web/src/i18n');
const MESSAGES_DIR = path.join(I18N_DIR, 'messages');

type Table = Record<string, string | ((vars: Record<string, string | number>) => string)>;
type Tables = { en: Table; zh: Table; ja: Table };

async function loadNamespaces(): Promise<{ file: string; name: string; tables: Tables }[]> {
  const out: { file: string; name: string; tables: Tables }[] = [];
  for (const file of readdirSync(MESSAGES_DIR).filter((f) => f.endsWith('.ts'))) {
    const mod = (await import(path.join(MESSAGES_DIR, file))) as Record<string, unknown>;
    for (const [name, value] of Object.entries(mod)) {
      const tables = (value as { tables?: Tables } | undefined)?.tables;
      if (typeof value === 'function' && tables) out.push({ file, name, tables });
    }
  }
  return out;
}

const placeholders = (msg: string) => [...msg.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('browser locale detection', () => {
  it('picks the first supported language and falls back to English', async () => {
    const { pickLocale } = (await import(path.join(I18N_DIR, 'locale.ts'))) as {
      pickLocale: (preferred: string[], override?: string | null) => string;
    };
    expect(pickLocale(['zh-CN', 'en'])).toBe('zh');
    expect(pickLocale(['zh-TW'])).toBe('zh');
    expect(pickLocale(['ja-JP', 'en-US'])).toBe('ja');
    expect(pickLocale(['fr-FR', 'ja'])).toBe('ja');
    expect(pickLocale(['fr-FR', 'de'])).toBe('en');
    expect(pickLocale([])).toBe('en');
    expect(pickLocale(['zh-CN'], 'ja')).toBe('ja');
    expect(pickLocale(['ja'], 'xx')).toBe('ja');
  });

  it('reads Accept-Language for server-rendered pages', () => {
    expect(localeFromAcceptLanguage('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh');
    expect(localeFromAcceptLanguage('fr-FR,ja;q=0.7,en;q=0.5')).toBe('ja');
    expect(localeFromAcceptLanguage('en;q=0.2,ja;q=0.9')).toBe('ja');
    expect(localeFromAcceptLanguage('de-DE')).toBe('en');
    expect(localeFromAcceptLanguage(undefined)).toBe('en');
  });
});

describe('UI message catalogs', () => {
  it('every namespace has the same keys and placeholders in en, zh and ja', async () => {
    const namespaces = await loadNamespaces();
    expect(namespaces.length).toBeGreaterThan(5);
    for (const { file, tables } of namespaces) {
      const keys = Object.keys(tables.en).sort();
      for (const lang of ['zh', 'ja'] as const) {
        expect(Object.keys(tables[lang]).sort(), `${file} ${lang} keys`).toEqual(keys);
        for (const key of keys) {
          const en = tables.en[key];
          const other = tables[lang][key];
          expect(typeof other === 'string' ? other.trim() : 'fn', `${file} ${lang}.${key}`).not.toBe('');
          if (typeof en === 'string' && typeof other === 'string') {
            expect(placeholders(other), `${file} ${lang}.${key} placeholders`).toEqual(placeholders(en));
          }
        }
      }
    }
  });
});
