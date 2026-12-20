import { Hono, type Context } from 'hono';
import { createDb } from '../db';
import type { Selectable } from 'kysely';
import type { FileItemsTable } from '../db/types';

type FileItemRow = Selectable<FileItemsTable>;
import type { AppEnv } from '../env';
import { resolveAuthState, verifyScopedToken } from '../lib/auth';
import {
  renderDirectoryIndexHtml,
  renderMarkdownViewerHtml,
  type DirectoryEntryItem,
} from '../lib/markdown-page';
import { localeFromAcceptLanguage } from '../lib/page-i18n';
import { getDiagramKind, isBrowserUserAgent, isMarkdownPath, isSandboxMime } from '../lib/mime';
import { hasRawTraversalAttempt, normalizeRelativePath } from '../lib/path';
import { parseHttpRange } from '../lib/r2';
import { createSeekableTarball, type TarballFile } from '../lib/tarball';

export const dropRoutes = new Hono<AppEnv>();

const SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-presentation';

function applyDropSecurityHeaders(
  headers: Headers,
  contentType: string,
  isPublic: boolean
): void {
  headers.set('X-Content-Type-Options', 'nosniff');
  if (isSandboxMime(contentType)) {
    headers.set('Content-Security-Policy', SANDBOX_CSP);
  }
  if (isPublic) {
    headers.set('Access-Control-Allow-Origin', '*');
  }
}

function buildDirectoryEntries(
  files: FileItemRow[],
  dirPrefix: string
): DirectoryEntryItem[] {
  const dirs = new Set<string>();
  const items: DirectoryEntryItem[] = [];

  for (const file of files) {
    if (!file.relative_path.startsWith(dirPrefix)) continue;
    const rest = file.relative_path.slice(dirPrefix.length);
    if (!rest) continue;
    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) {
      items.push({
        name: rest,
        isDir: false,
        href: encodeURIComponent(rest),
        sizeBytes: file.size_bytes,
      });
    } else {
      dirs.add(rest.slice(0, slashIdx));
    }
  }

  const dirEntries: DirectoryEntryItem[] = Array.from(dirs)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      name: `${name}/`,
      isDir: true,
      href: `${encodeURIComponent(name)}/`,
    }));

  items.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirEntries, ...items];
}

function buildContentDisposition(
  disposition: 'inline' | 'attachment',
  relativePath: string
): string {
  const filename = relativePath.split('/').pop() || 'file';
  const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;\r\n]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `${disposition}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

async function serveDropTarball(
  c: Context<AppEnv>,
  slug: string,
  files: FileItemRow[],
  isPublic: boolean
): Promise<Response> {
  const tarFiles: TarballFile[] = files.map((f) => ({
    name: `${slug}/${f.relative_path}`,
    size: f.size_bytes,
    mtime: Math.floor(f.updated_at / 1000),
    read: async (offset, length) => {
      if (length <= 0) return new Uint8Array(0);
      const obj = await c.env.MY_BUCKET.get(f.r2_key, {
        range: { offset, length },
      });
      if (!obj) {
        return new Uint8Array(length);
      }
      return {
        stream: obj.body as unknown as ReadableStream<Uint8Array>,
        offset: 0,
        length,
      };
    },
  }));

  const tarball = createSeekableTarball(tarFiles);
  const rangeHeader = c.req.header('range');
  const reader = tarball.getReader(rangeHeader);
  if (!reader) {
    const headers = new Headers();
    headers.set('Content-Range', `bytes */${tarball.size}`);
    return new Response('Range Not Satisfiable', { status: 416, headers });
  }

  const safeSlug = slug.replace(/[^\w.-]+/g, '_') || 'drop';
  const headers = new Headers();
  headers.set('Content-Type', 'application/x-tar');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Disposition', `attachment; filename="${safeSlug}.tar"`);
  headers.set('Content-Length', String(reader.end - reader.start));
  if (reader.hasRange) {
    headers.set('Content-Range', `bytes ${reader.start}-${reader.end - 1}/${reader.size}`);
  }
  applyDropSecurityHeaders(headers, 'application/x-tar', isPublic);

  return new Response(c.req.method === 'HEAD' ? null : (reader.stream as unknown as BodyInit), {
    status: reader.hasRange ? 206 : 200,
    headers,
  });
}

async function serveFileItem(
  c: Context<AppEnv>,
  file: FileItemRow,
  isPublic: boolean,
  url: URL,
  archiveHref?: string
): Promise<Response> {
  const isRaw = url.searchParams.get('raw') === '1';
  const isDownload = url.searchParams.get('download') === '1';
  const rangeHeader = c.req.header('range');
  const ua = c.req.header('user-agent');

  if (
    c.req.method === 'GET' &&
    !isRaw &&
    !isDownload &&
    !rangeHeader &&
    isMarkdownPath(file.relative_path) &&
    isBrowserUserAgent(ua)
  ) {
    const obj = await c.env.MY_BUCKET.get(file.r2_key);
    if (!obj) return c.text('Object not found in storage', 404);
    const mdText = await obj.text();
    const rawUrl = new URL(url.toString());
    rawUrl.searchParams.set('raw', '1');
    const dlUrl = new URL(url.toString());
    dlUrl.searchParams.set('download', '1');
    const html = renderMarkdownViewerHtml({
      title: file.relative_path,
      rawHref: rawUrl.pathname + rawUrl.search,
      downloadHref: dlUrl.pathname + dlUrl.search,
      archiveHref,
      markdownText: mdText,
      locale: localeFromAcceptLanguage(c.req.header('accept-language')),
    });
    const headers = new Headers();
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Vary', 'Accept-Language');
    applyDropSecurityHeaders(headers, 'text/html', isPublic);
    return new Response(html, { status: 200, headers });
  }

  const diagramKind = getDiagramKind(file.relative_path);
  if (
    c.req.method === 'GET' &&
    diagramKind &&
    !isRaw &&
    !isDownload &&
    !rangeHeader &&
    isBrowserUserAgent(ua)
  ) {
    const shell = await c.env.ASSETS.fetch(new URL('/index.html', c.req.url).toString());
    const html = (await shell.text()).replace(
      '</head>',
      `<meta name="share-kind" content="${diagramKind}">` +
        `<meta name="share-name" content="${encodeURIComponent(file.relative_path)}"></head>`
    );
    const headers = new Headers();
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(html, { status: 200, headers });
  }

  const disposition = isDownload ? 'attachment' : 'inline';

  if (rangeHeader) {
    const headObj = await c.env.MY_BUCKET.head(file.r2_key);
    if (!headObj) return c.text('Object not found in storage', 404);
    const parsedRange = parseHttpRange(headObj.size, rangeHeader);
    if (!parsedRange.valid) {
      const headers = new Headers();
      headers.set('Content-Range', `bytes */${headObj.size}`);
      return new Response('Range Not Satisfiable', { status: 416, headers });
    }

    const length = parsedRange.end - parsedRange.start;
    const rangedObj = await c.env.MY_BUCKET.get(file.r2_key, {
      range: { offset: parsedRange.start, length },
    });
    if (!rangedObj) return c.text('Object not found in storage', 404);

    const headers = new Headers();
    const contentType = file.mime_type || 'application/octet-stream';
    headers.set('Content-Type', contentType);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Content-Disposition', buildContentDisposition(disposition, file.relative_path));
    headers.set(
      'Content-Range',
      `bytes ${parsedRange.start}-${parsedRange.end - 1}/${headObj.size}`
    );
    headers.set('Content-Length', String(length));
    applyDropSecurityHeaders(headers, contentType, isPublic);

    return new Response(
      c.req.method === 'HEAD' ? null : (rangedObj.body as unknown as BodyInit),
      { status: 206, headers }
    );
  }

  const obj = await c.env.MY_BUCKET.get(file.r2_key);
  if (!obj) return c.text('Object not found in storage', 404);

  const headers = new Headers();
  const contentType = file.mime_type || 'application/octet-stream';
  headers.set('Content-Type', contentType);
  headers.set('Content-Length', String(obj.size));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Disposition', buildContentDisposition(disposition, file.relative_path));
  applyDropSecurityHeaders(headers, contentType, isPublic);

  return new Response(c.req.method === 'HEAD' ? null : (obj.body as unknown as BodyInit), {
    status: 200,
    headers,
  });
}

async function handleDropRequest(c: Context<AppEnv>): Promise<Response> {
  const url = new URL(c.req.url);
  if (hasRawTraversalAttempt(url.pathname)) {
    return c.text('Invalid path', 400);
  }

  const slug = c.req.param('slug');
  if (!slug) {
    return c.text('Not found', 404);
  }

  const db = createDb(c.env.DB);
  const record = await db
    .selectFrom('upload_records')
    .selectAll()
    .where('slug', '=', slug)
    .where('status', '=', 'active')
    .executeTakeFirst();

  if (!record) {
    return c.text('Not found', 404);
  }

  const isPublic = record.is_public === 1;
  const ticket = url.searchParams.get('ticket');
  if (!isPublic) {
    const validTicket = ticket ? await verifyScopedToken(c.env, ticket, `drop:${slug}`) : false;
    if (!validTicket) {
      const auth = await resolveAuthState(c);
      if (!auth.isAdmin) {
        return c.text('Forbidden', 403);
      }
    }
  }

  const files = await db
    .selectFrom('file_items')
    .selectAll()
    .where('record_id', '=', record.id)
    .where('upload_status', '=', 'completed')
    .orderBy('relative_path', 'asc')
    .execute();

  // Exclude internal tldraw media assets from directory browsing unless accessed directly
  const visibleFiles = files.filter((f) => !f.relative_path.startsWith('.tldraw-assets/'));
  if (files.length === 0 || (visibleFiles.length === 0 && !url.pathname.includes('.tldraw-assets/'))) {
    return c.text('Not found', 404);
  }

  if (url.searchParams.get('archive') === 'tar') {
    if (visibleFiles.length === 0) {
      return c.text('Not found', 404);
    }
    return serveDropTarball(c, slug, visibleFiles, isPublic);
  }

  const archiveHref =
    visibleFiles.length > 1
      ? `/f/${encodeURIComponent(slug)}/?archive=tar${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ''}`
      : undefined;

  const rawPrefix = `/f/${slug}`;
  const encodedPrefix = `/f/${encodeURIComponent(slug)}`;
  let subPathRaw = '';
  if (url.pathname.startsWith(rawPrefix)) {
    subPathRaw = url.pathname.slice(rawPrefix.length);
  } else if (url.pathname.startsWith(encodedPrefix)) {
    subPathRaw = url.pathname.slice(encodedPrefix.length);
  }

  const trimmedSub = subPathRaw.replace(/^\/+|\/+$/g, '');
  let normalizedSub = '';
  if (trimmedSub) {
    try {
      normalizedSub = normalizeRelativePath(trimmedSub);
    } catch {
      return c.text('Invalid path', 400);
    }
  }

  // Case 1: Single-file record (no directory nesting)
  const isSingleFileRecord =
    visibleFiles.length === 1 && !visibleFiles[0].relative_path.includes('/');
  if (isSingleFileRecord) {
    const onlyFile = visibleFiles[0];
    if (!normalizedSub || normalizedSub === onlyFile.relative_path) {
      return serveFileItem(c, onlyFile, isPublic, url);
    }
    // Also allow hidden asset lookup if exact match
    const hidden = files.find((f) => f.relative_path === normalizedSub);
    if (hidden) return serveFileItem(c, hidden, isPublic, url);
    return c.text('Not found', 404);
  }

  // Case 2: Multi-file / directory / static site record
  if (normalizedSub) {
    const exactFile = files.find((f) => f.relative_path === normalizedSub);
    if (exactFile) {
      return serveFileItem(c, exactFile, isPublic, url, archiveHref);
    }
  }

  const dirPrefix = normalizedSub ? `${normalizedSub}/` : '';
  const hasDirChildren = visibleFiles.some((f) => f.relative_path.startsWith(dirPrefix));

  if (!hasDirChildren && normalizedSub) {
    return c.text('Not found', 404);
  }

  // Enforce trailing slash on directory/site root so relative assets resolve properly
  if (!url.pathname.endsWith('/')) {
    return c.redirect(`${url.pathname}/${url.search}`, 302);
  }

  const candidateOrder = [
    `${dirPrefix}index.html`,
    `${dirPrefix}readme.md`,
    `${dirPrefix}README.md`,
  ];
  for (const candidate of candidateOrder) {
    const hit = visibleFiles.find((f) => f.relative_path === candidate);
    if (hit) {
      return serveFileItem(c, hit, isPublic, url, archiveHref);
    }
  }

  if (!dirPrefix) {
    const rootFiles = visibleFiles.filter((f) => !f.relative_path.includes('/'));
    if (rootFiles.length === 1 && isMarkdownPath(rootFiles[0].relative_path)) {
      return serveFileItem(c, rootFiles[0], isPublic, url, archiveHref);
    }
  }

  const ticketQuery = ticket ? `?ticket=${encodeURIComponent(ticket)}` : '';
  const entries = buildDirectoryEntries(visibleFiles, dirPrefix).map((entry) => ({
    ...entry,
    href: `${entry.href}${ticketQuery}`,
    downloadHref: entry.isDir
      ? undefined
      : `${entry.href}?download=1${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ''}`,
  }));
  const html = renderDirectoryIndexHtml({
    slug,
    dirPath: dirPrefix,
    entries,
    parentHref: normalizedSub ? `../${ticketQuery}` : null,
    archiveHref,
    locale: localeFromAcceptLanguage(c.req.header('accept-language')),
  });
  const headers = new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Vary', 'Accept-Language');
  applyDropSecurityHeaders(headers, 'text/html', isPublic);
  return new Response(c.req.method === 'HEAD' ? null : html, { status: 200, headers });
}

dropRoutes.on(['GET', 'HEAD'], '/:slug', handleDropRequest);
dropRoutes.on(['GET', 'HEAD'], '/:slug/*', handleDropRequest);
