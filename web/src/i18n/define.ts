import { locale as activeLocale, type Locale } from './locale';

export type MessageVars = Record<string, string | number>;
/** A message is a string with `{name}` placeholders, or a function for plurals and the like. */
export type Message = string | ((vars: MessageVars) => string);
export type MessageTable = Record<string, Message>;

export type Translator<T extends MessageTable> = (key: keyof T & string, vars?: MessageVars) => string;

export function formatMessage(message: Message, vars?: MessageVars): string {
  if (typeof message === 'function') return message(vars ?? {});
  if (!vars) return message;
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole
  );
}

/**
 * Declare one namespace of UI strings in all supported languages.
 * English is the source of truth: `zh` and `ja` must define exactly the same keys
 * (the type checker enforces it). Returns a translator bound to the active locale.
 *
 * ```ts
 * export const t = defineMessages({
 *   en: { files: ({ n }) => (n === 1 ? '1 file' : `${n} files`), hello: 'Hi {name}' },
 *   zh: { files: '{n} 个文件', hello: '你好，{name}' },
 *   ja: { files: '{n} 件のファイル', hello: 'こんにちは、{name}さん' },
 * });
 * t('files', { n: 3 });
 * ```
 */
export function defineMessages<T extends MessageTable>(
  tables: { en: T } & { [L in Exclude<Locale, 'en'>]: { [K in keyof T]: Message } },
  locale: Locale = activeLocale
): Translator<T> & { tables: typeof tables } {
  const table = tables[locale] as MessageTable;
  const fallback = tables.en as MessageTable;
  const t = ((key: string, vars?: MessageVars) =>
    formatMessage(table[key] ?? fallback[key] ?? key, vars)) as Translator<T> & {
    tables: typeof tables;
  };
  t.tables = tables;
  return t;
}
