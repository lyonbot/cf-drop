/**
 * UI strings for the few HTML pages the Worker renders itself (Markdown viewer,
 * directory index). The language follows the browser's Accept-Language header,
 * matching the SPA's navigator.languages detection; unknown languages fall back to English.
 */

export type PageLocale = 'en' | 'zh' | 'ja';

const SUPPORTED: readonly PageLocale[] = ['en', 'zh', 'ja'];

export const PAGE_HTML_LANG: Record<PageLocale, string> = { en: 'en', zh: 'zh-CN', ja: 'ja' };

/** Pick the best supported locale from an Accept-Language header (q-values honoured). */
export function localeFromAcceptLanguage(header: string | null | undefined): PageLocale {
  if (!header) return 'en';
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';');
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const q = qParam ? Number.parseFloat(qParam.slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((item) => item.tag && item.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const primary = tag.split(/[-_]/)[0] as PageLocale;
    if (SUPPORTED.includes(primary)) return primary;
  }
  return 'en';
}

interface PageStrings {
  dirs: (n: number) => string;
  files: (n: number) => string;
  download: string;
  downloadArchive: string;
  name: string;
  size: string;
  copySource: string;
  copied: string;
}

export const PAGE_STRINGS: Record<PageLocale, PageStrings> = {
  en: {
    dirs: (n) => (n === 1 ? '1 folder' : `${n} folders`),
    files: (n) => (n === 1 ? '1 file' : `${n} files`),
    download: 'Download',
    downloadArchive: 'Download all (.tar)',
    name: 'Name',
    size: 'Size',
    copySource: 'Copy source',
    copied: 'Copied',
  },
  zh: {
    dirs: (n) => `${n} 个目录`,
    files: (n) => `${n} 个文件`,
    download: '下载',
    downloadArchive: '下载(打包)',
    name: '名称',
    size: '大小',
    copySource: '复制原文',
    copied: '已复制',
  },
  ja: {
    dirs: (n) => `${n} 個のフォルダ`,
    files: (n) => `${n} 件のファイル`,
    download: 'ダウンロード',
    downloadArchive: 'まとめてダウンロード（.tar）',
    name: '名前',
    size: 'サイズ',
    copySource: '原文をコピー',
    copied: 'コピーしました',
  },
};
