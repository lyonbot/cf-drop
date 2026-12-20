import { PAGE_HTML_LANG, PAGE_STRINGS, type PageLocale } from './page-i18n';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface DirectoryEntryItem {
  name: string;
  isDir: boolean;
  href: string;
  downloadHref?: string;
  sizeBytes?: number;
}

export function renderDirectoryIndexHtml(opts: {
  slug: string;
  dirPath: string;
  entries: DirectoryEntryItem[];
  parentHref?: string | null;
  archiveHref?: string;
  locale?: PageLocale;
}): string {
  const locale = opts.locale ?? 'en';
  const s = PAGE_STRINGS[locale];
  const parts = opts.dirPath.split('/').filter(Boolean);
  const rootBack = parts.length > 0 ? '../'.repeat(parts.length) : './';
  const breadcrumbs = [
    `<a href="${escapeHtml(rootBack)}">${escapeHtml(opts.slug)}</a>`,
    ...parts.map((part, idx) => {
      const up = '../'.repeat(parts.length - 1 - idx) || './';
      return `<span class="sep">/</span><a href="${escapeHtml(up)}">${escapeHtml(part)}</a>`;
    }),
  ].join('');

  const fileCount = opts.entries.filter((e) => !e.isDir).length;
  const dirCount = opts.entries.filter((e) => e.isDir).length;
  const totalBytes = opts.entries.reduce((acc, e) => acc + (e.sizeBytes ?? 0), 0);
  const summaryParts: string[] = [];
  if (dirCount > 0) summaryParts.push(s.dirs(dirCount));
  if (fileCount > 0) summaryParts.push(s.files(fileCount));
  if (totalBytes > 0) summaryParts.push(formatBytesSimple(totalBytes));

  const rows = opts.entries
    .map((entry) => {
      const icon = entry.isDir ? '📁' : '📄';
      const sizeText = entry.isDir ? '-' : formatBytesSimple(entry.sizeBytes ?? 0);
      const dlHtml = entry.downloadHref
        ? `<a class="dl" href="${escapeHtml(entry.downloadHref)}">${escapeHtml(s.download)}</a>`
        : '';
      return `<tr>
        <td class="name-cell"><a href="${escapeHtml(entry.href)}">${icon} ${escapeHtml(entry.name)}</a></td>
        <td class="size">${escapeHtml(sizeText)}</td>
        <td class="act">${dlHtml}</td>
      </tr>`;
    })
    .join('\n');

  const parentRow = opts.parentHref
    ? `<tr><td class="name-cell"><a href="${escapeHtml(opts.parentHref)}">⬆️ ..</a></td><td class="size">-</td><td class="act"></td></tr>`
    : '';

  const archiveLink = opts.archiveHref
    ? `<a class="dl" href="${escapeHtml(opts.archiveHref)}">${escapeHtml(s.downloadArchive)}</a>`
    : '';

  return `<!doctype html>
<html lang="${PAGE_HTML_LANG[locale]}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>/${escapeHtml(opts.slug)}/${escapeHtml(opts.dirPath)} — cf-drop</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: ui-sans-serif, system-ui, -apple-system, "PingFang SC", sans-serif; max-width: 920px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #18181b; background: #fafafa; }
    @media (prefers-color-scheme: dark) {
      body { color: #f4f4f5; background: #18181b; }
      .card { background: #222226 !important; border-color: #3f3f46 !important; }
      th, td { border-color: #3f3f46 !important; }
      a { color: #93c5fd !important; }
      .dl { border-color: #3f3f46 !important; color: #e4e4e7 !important; }
      .dl:hover { background: #3f3f46 !important; }
    }
    .card { background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
    header { padding: 0.9rem 1.25rem; border-bottom: 1px solid #e4e4e7; display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
    .crumbs { font-family: ui-monospace, monospace; font-size: 0.92rem; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; gap: 0.25rem; }
    .sep { color: #71717a; font-weight: 400; }
    .meta { font-size: 0.78rem; color: #71717a; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 0.65rem 1.25rem; border-bottom: 1px solid #f4f4f5; font-size: 0.9rem; }
    tr:last-child td { border-bottom: 0; }
    .name-cell { word-break: break-all; }
    .size { text-align: right; color: #71717a; font-family: ui-monospace, monospace; font-size: 0.82rem; white-space: nowrap; }
    .act { text-align: right; white-space: nowrap; width: 1%; }
    a { color: #2563eb; text-decoration: none; font-weight: 500; }
    a:hover { text-decoration: underline; }
    .dl { display: inline-block; padding: 0.2rem 0.55rem; border-radius: 6px; border: 1px solid #d4d4d8; font-size: 0.76rem; color: #3f3f46; }
    .dl:hover { text-decoration: none; background: #f4f4f5; }
  </style>
</head>
<body>
  <div class="card">
    <header>
      <div class="crumbs">/${breadcrumbs}</div>
      <div style="display:flex;align-items:center;gap:0.6rem;">
        <span class="meta">${escapeHtml(summaryParts.join(' · ') || 'cf-drop')}</span>
        ${archiveLink}
      </div>
    </header>
    <div class="table-wrap">
      <table>
        <thead><tr><th>${escapeHtml(s.name)}</th><th class="size">${escapeHtml(s.size)}</th><th class="act"></th></tr></thead>
        <tbody>
          ${parentRow}
          ${rows}
        </tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}

export function renderMarkdownViewerHtml(opts: {
  title: string;
  rawHref: string;
  downloadHref?: string;
  archiveHref?: string;
  markdownText: string;
  locale?: PageLocale;
}): string {
  const locale = opts.locale ?? 'en';
  const s = PAGE_STRINGS[locale];
  const safeJson = JSON.stringify(opts.markdownText).replace(/</g, '\\u003c');
  const dlLink = opts.downloadHref
    ? `<a class="btn" href="${escapeHtml(opts.downloadHref)}">${escapeHtml(s.download)}</a>`
    : '';
  const archiveLink = opts.archiveHref
    ? `<a class="btn" href="${escapeHtml(opts.archiveHref)}">${escapeHtml(s.downloadArchive)}</a>`
    : '';

  return `<!doctype html>
<html lang="${PAGE_HTML_LANG[locale]}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)} — cf-drop</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: ui-sans-serif, system-ui, -apple-system, "PingFang SC", sans-serif; margin: 0; background: #fafafa; color: #18181b; line-height: 1.7; }
    .bar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; padding: 0.65rem 1.25rem; background: rgba(255,255,255,0.92); backdrop-filter: blur(8px); border-bottom: 1px solid #e4e4e7; }
    .bar-title { font-family: ui-monospace, monospace; font-size: 0.88rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .actions { display: flex; gap: 0.5rem; flex-shrink: 0; }
    .btn { display: inline-flex; align-items: center; padding: 0.32rem 0.7rem; border-radius: 8px; border: 1px solid #d4d4d8; font-size: 0.78rem; font-weight: 500; color: inherit; text-decoration: none; background: #fff; cursor: pointer; font-family: inherit; }
    .btn:hover { background: #f4f4f5; }
    main { max-width: 860px; margin: 1.5rem auto; padding: 1.75rem 2rem; background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    @media (max-width: 640px) { main { margin: 0.75rem; padding: 1.25rem; } }
    article h1, article h2, article h3, article h4 { margin-top: 1.4em; margin-bottom: 0.5em; line-height: 1.3; font-weight: 600; }
    article h1 { font-size: 1.75rem; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.35rem; margin-top: 0; }
    article h2 { font-size: 1.35rem; }
    article h3 { font-size: 1.12rem; }
    article p { margin: 0.75em 0; }
    article ul, article ol { margin: 0.75em 0; padding-left: 1.5rem; }
    article li { margin: 0.25em 0; }
    article hr { border: 0; border-top: 1px solid #e4e4e7; margin: 1.5rem 0; }
    article img { max-width: 100%; height: auto; border-radius: 8px; }
    article pre { background: #18181b; color: #f4f4f5; padding: 1rem; border-radius: 10px; overflow-x: auto; font-family: ui-monospace, monospace; font-size: 0.85rem; }
    article code { font-family: ui-monospace, monospace; background: #f4f4f5; padding: 0.15rem 0.35rem; border-radius: 5px; font-size: 0.88em; }
    article pre code { background: transparent; padding: 0; color: inherit; }
    article blockquote { border-left: 3px solid #71717a; margin: 1rem 0; padding: 0.25rem 1rem; color: #52525b; background: #f8fafc; border-radius: 0 8px 8px 0; }
    .table-wrap { overflow-x: auto; margin: 1rem 0; }
    article table { width: 100%; border-collapse: collapse; }
    article th, article td { border: 1px solid #e4e4e7; padding: 0.5rem 0.75rem; text-align: left; }
    article th { background: #f4f4f5; }
    article a { color: #2563eb; }
    @media (prefers-color-scheme: dark) {
      body { background: #18181b; color: #f4f4f5; }
      .bar { background: rgba(24,24,27,0.92); border-color: #3f3f46; }
      .btn { background: #27272a; border-color: #3f3f46; }
      .btn:hover { background: #3f3f46; }
      main { background: #202024; border-color: #3f3f46; }
      article code { background: #27272a; }
      article blockquote { background: #27272a; color: #d4d4d8; border-color: #71717a; }
      article th, article td { border-color: #3f3f46; }
      article th { background: #27272a; }
      article h1, article hr { border-color: #3f3f46; }
      article a { color: #93c5fd; }
    }
  </style>
</head>
<body>
  <div class="bar">
    <span class="bar-title">${escapeHtml(opts.title)}</span>
    <div class="actions">
      <button type="button" class="btn" id="copy-raw-btn">${escapeHtml(s.copySource)}</button>
      <a class="btn" href="${escapeHtml(opts.rawHref)}">Raw</a>
      ${dlLink}
      ${archiveLink}
    </div>
  </div>
  <main><article id="md-root"></article></main>
  <script>
    (function () {
      var src = ${safeJson};
      var copyLabel = ${JSON.stringify(s.copySource)};
      var copiedLabel = ${JSON.stringify(s.copied)};
      var copyBtn = document.getElementById('copy-raw-btn');
      if (copyBtn) {
        copyBtn.addEventListener('click', function () {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(src).then(function () {
              copyBtn.textContent = copiedLabel;
              setTimeout(function () { copyBtn.textContent = copyLabel; }, 1500);
            }).catch(function () {});
          }
        });
      }
      function esc(s) {
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }
      var pageTicket = new URLSearchParams(window.location.search).get('ticket');
      function withTicket(u) {
        if (!pageTicket) return u;
        if (/^(https?:\\/\\/|\\/|#)/i.test(u)) return u;
        var hashIdx = u.indexOf('#');
        var base = hashIdx >= 0 ? u.slice(0, hashIdx) : u;
        var hash = hashIdx >= 0 ? u.slice(hashIdx) : '';
        var sep = base.indexOf('?') >= 0 ? '&' : '?';
        return base + sep + 'ticket=' + encodeURIComponent(pageTicket) + hash;
      }
      function isSafeUrl(u) {
        var trimmed = u.trim();
        if (!trimmed) return false;
        if (/^(https?:\\/\\/|\\/|#|\\.\\.?\\/)/i.test(trimmed)) return true;
        return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(trimmed);
      }
      function inline(s) {
        var tokens = [];
        var protectedStr = esc(s).replace(/\`([^\`]+)\`/g, function (_, code) {
          var idx = tokens.length;
          tokens.push('<code>' + code + '</code>');
          return '\\u0000CODE' + idx + '\\u0000';
        });
        protectedStr = protectedStr
          .replace(/!\\[([^\\]]*)\\]\\(([^)]+)\\)/g, function (_, alt, url) {
            if (!isSafeUrl(url)) return alt;
            var idx = tokens.length;
            tokens.push('<img src="' + withTicket(url) + '" alt="' + alt + '" loading="lazy" />');
            return '\\u0000CODE' + idx + '\\u0000';
          })
          .replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, function (_, text, url) {
            if (!isSafeUrl(url)) return text;
            var idx = tokens.length;
            tokens.push('<a href="' + withTicket(url) + '" rel="noopener noreferrer">' + text + '</a>');
            return '\\u0000CODE' + idx + '\\u0000';
          })
          .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
          .replace(/\\*([^*]+)\\*/g, '<em>$1</em>')
          .replace(/~~([^~]+)~~/g, '<del>$1</del>');
        return protectedStr.replace(/\\u0000CODE(\\d+)\\u0000/g, function (_, idx) {
          return tokens[Number(idx)] || '';
        });
      }
      var lines = src.replace(/\\r\\n/g, '\\n').split('\\n');
      var out = [];
      var i = 0;
      while (i < lines.length) {
        var line = lines[i];
        if (line.startsWith('\`\`\`')) {
          var lang = esc(line.slice(3).trim());
          i++;
          var code = [];
          while (i < lines.length && !lines[i].startsWith('\`\`\`')) {
            code.push(esc(lines[i]));
            i++;
          }
          i++;
          out.push('<pre><code class="language-' + lang + '">' + code.join('\\n') + '</code></pre>');
          continue;
        }
        if (/^(\\s*[-*_]\\s*){3,}$/.test(line)) {
          out.push('<hr />');
          i++;
          continue;
        }
        var hMatch = /^(#{1,6})\\s+(.*)$/.exec(line);
        if (hMatch) {
          var lvl = hMatch[1].length;
          out.push('<h' + lvl + '>' + inline(hMatch[2]) + '</h' + lvl + '>');
          i++;
          continue;
        }
        if (line.startsWith('> ')) {
          var bq = [];
          while (i < lines.length && lines[i].startsWith('> ')) {
            bq.push(inline(lines[i].slice(2)));
            i++;
          }
          out.push('<blockquote>' + bq.join('<br/>') + '</blockquote>');
          continue;
        }
        if (line.includes('|') && i + 1 < lines.length && /^\\s*\\|?[\\s:-]+\\|/.test(lines[i + 1])) {
          var headerCells = line.replace(/^\\||\\|$/g, '').split('|').map(function (c) { return '<th>' + inline(c.trim()) + '</th>'; }).join('');
          i += 2;
          var bodyRows = [];
          while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
            var cells = lines[i].replace(/^\\||\\|$/g, '').split('|').map(function (c) { return '<td>' + inline(c.trim()) + '</td>'; }).join('');
            bodyRows.push('<tr>' + cells + '</tr>');
            i++;
          }
          out.push('<div class="table-wrap"><table><thead><tr>' + headerCells + '</tr></thead><tbody>' + bodyRows.join('') + '</tbody></table></div>');
          continue;
        }
        if (/^[-*]\\s+/.test(line)) {
          var items = [];
          while (i < lines.length && /^[-*]\\s+/.test(lines[i])) {
            var rawItem = lines[i].replace(/^[-*]\\s+/, '');
            var taskMatch = /^\\[([ xX])\\]\\s+(.*)$/.exec(rawItem);
            if (taskMatch) {
              var checkedAttr = taskMatch[1].toLowerCase() === 'x' ? ' checked' : '';
              items.push('<li style="list-style:none;margin-left:-1.25rem;"><input type="checkbox" disabled' + checkedAttr + ' /> ' + inline(taskMatch[2]) + '</li>');
            } else {
              items.push('<li>' + inline(rawItem) + '</li>');
            }
            i++;
          }
          out.push('<ul>' + items.join('') + '</ul>');
          continue;
        }
        if (/^\\d+\\.\\s+/.test(line)) {
          var oitems = [];
          while (i < lines.length && /^\\d+\\.\\s+/.test(lines[i])) {
            oitems.push('<li>' + inline(lines[i].replace(/^\\d+\\.\\s+/, '')) + '</li>');
            i++;
          }
          out.push('<ol>' + oitems.join('') + '</ol>');
          continue;
        }
        if (line.trim() === '') {
          i++;
          continue;
        }
        out.push('<p>' + inline(line) + '</p>');
        i++;
      }
      document.getElementById('md-root').innerHTML = out.join('\\n');
    })();
  </script>
  <script type="module" src="/mermaid-embed.js"></script>
</body>
</html>`;
}

function formatBytesSimple(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n * 10) / 10} ${units[i]}`;
}
