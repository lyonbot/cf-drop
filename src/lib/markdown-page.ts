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
  sizeBytes?: number;
}

export function renderDirectoryIndexHtml(opts: {
  slug: string;
  dirPath: string;
  entries: DirectoryEntryItem[];
  parentHref?: string | null;
}): string {
  const title = `/${opts.slug}/${opts.dirPath}`;
  const rows = opts.entries
    .map((entry) => {
      const icon = entry.isDir ? '📁' : '📄';
      const sizeText = entry.isDir ? '-' : formatBytesSimple(entry.sizeBytes ?? 0);
      return `<tr>
        <td><a href="${escapeHtml(entry.href)}">${icon} ${escapeHtml(entry.name)}</a></td>
        <td class="size">${escapeHtml(sizeText)}</td>
      </tr>`;
    })
    .join('\n');

  const parentRow = opts.parentHref
    ? `<tr><td><a href="${escapeHtml(opts.parentHref)}">⬆️ ..</a></td><td class="size">-</td></tr>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Index of ${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; max-width: 880px; margin: 2.5rem auto; padding: 0 1rem; line-height: 1.5; color: #18181b; background: #fafafa; }
    @media (prefers-color-scheme: dark) {
      body { color: #f4f4f5; background: #18181b; }
      .card { background: #27272a !important; border-color: #3f3f46 !important; }
      th, td { border-color: #3f3f46 !important; }
      a { color: #93c5fd !important; }
    }
    .card { background: #fff; border: 1px solid #e4e4e7; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
    header { padding: 1rem 1.25rem; border-bottom: 1px solid #e4e4e7; display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 1rem; font-weight: 600; font-family: ui-monospace, monospace; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 0.7rem 1.25rem; border-bottom: 1px solid #f4f4f5; font-size: 0.9rem; }
    tr:last-child td { border-bottom: 0; }
    .size { text-align: right; color: #71717a; font-family: ui-monospace, monospace; font-size: 0.82rem; }
    a { color: #2563eb; text-decoration: none; font-weight: 500; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="card">
    <header>
      <h1>Index of ${escapeHtml(title)}</h1>
      <span style="font-size:12px;color:#71717a;">cf-drop</span>
    </header>
    <table>
      <thead><tr><th>Name</th><th class="size">Size</th></tr></thead>
      <tbody>
        ${parentRow}
        ${rows}
      </tbody>
    </table>
  </div>
</body>
</html>`;
}

export function renderMarkdownViewerHtml(opts: {
  title: string;
  rawHref: string;
  markdownText: string;
}): string {
  const safeJson = JSON.stringify(opts.markdownText).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.title)} — cf-drop</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; margin: 0; background: #fafafa; color: #18181b; line-height: 1.65; }
    .bar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.75rem 1.25rem; background: rgba(255,255,255,0.92); backdrop-filter: blur(8px); border-bottom: 1px solid #e4e4e7; }
    .bar-title { font-family: ui-monospace, monospace; font-size: 0.9rem; font-weight: 600; }
    .actions { display: flex; gap: 0.5rem; }
    .btn { display: inline-flex; align-items: center; padding: 0.35rem 0.75rem; border-radius: 8px; border: 1px solid #d4d4d8; font-size: 0.8rem; font-weight: 500; color: inherit; text-decoration: none; background: #fff; }
    .btn:hover { background: #f4f4f5; }
    main { max-width: 860px; margin: 2rem auto; padding: 2rem; background: #fff; border: 1px solid #e4e4e7; border-radius: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    article h1, article h2, article h3 { margin-top: 1.5em; margin-bottom: 0.5em; line-height: 1.3; }
    article h1 { font-size: 1.75rem; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.35rem; margin-top: 0; }
    article h2 { font-size: 1.35rem; }
    article pre { background: #18181b; color: #f4f4f5; padding: 1rem; border-radius: 10px; overflow-x: auto; font-family: ui-monospace, monospace; font-size: 0.85rem; }
    article code { font-family: ui-monospace, monospace; background: #f4f4f5; padding: 0.15rem 0.35rem; border-radius: 5px; font-size: 0.88em; }
    article pre code { background: transparent; padding: 0; color: inherit; }
    article blockquote { border-left: 4px solid #859f3d; margin: 1rem 0; padding: 0.25rem 1rem; color: #52525b; background: #f8fafc; border-radius: 0 8px 8px 0; }
    article table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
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
      article blockquote { background: #27272a; color: #d4d4d8; }
      article th, article td { border-color: #3f3f46; }
      article th { background: #27272a; }
      article h1 { border-color: #3f3f46; }
      article a { color: #93c5fd; }
    }
  </style>
</head>
<body>
  <div class="bar">
    <span class="bar-title">${escapeHtml(opts.title)}</span>
    <div class="actions">
      <a class="btn" href="${escapeHtml(opts.rawHref)}">Raw</a>
    </div>
  </div>
  <main><article id="md-root"></article></main>
  <script>
    (function () {
      var src = ${safeJson};
      function esc(s) {
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }
      function inline(s) {
        return esc(s)
          .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
          .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
          .replace(/\\*([^*]+)\\*/g, '<em>$1</em>')
          .replace(/~~([^~]+)~~/g, '<del>$1</del>')
          .replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)]+|\\/[^)]+|#[^)]+)\\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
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
          out.push('<table><thead><tr>' + headerCells + '</tr></thead><tbody>' + bodyRows.join('') + '</tbody></table>');
          continue;
        }
        if (/^[-*]\\s+/.test(line)) {
          var items = [];
          while (i < lines.length && /^[-*]\\s+/.test(lines[i])) {
            items.push('<li>' + inline(lines[i].replace(/^[-*]\\s+/, '')) + '</li>');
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
