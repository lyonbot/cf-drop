import { Hono } from 'hono';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { resolveAuthState } from '../lib/auth';
import { isSandboxMime } from '../lib/mime';
import { hasRawTraversalAttempt, normalizeRelativePath } from '../lib/path';

export const dropRoutes = new Hono<AppEnv>();

const SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-downloads allow-modals allow-presentation";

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

async function handleDropRequest(c: import('hono').Context<AppEnv>) {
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

  if (record.is_public === 0) {
    const auth = await resolveAuthState(c);
    if (!auth.isAdmin) {
      return c.text('Forbidden', 403);
    }
  }

  const files = await db
    .selectFrom('file_items')
    .selectAll()
    .where('record_id', '=', record.id)
    .where('upload_status', '=', 'completed')
    .orderBy('relative_path', 'asc')
    .execute();

  if (files.length === 0) {
    return c.text('Not found', 404);
  }

  const prefix = `/f/${encodeURIComponent(slug)}`;
  const rawPrefix = `/f/${slug}`;
  let subPath = '';
  if (url.pathname.startsWith(rawPrefix)) {
    subPath = url.pathname.slice(rawPrefix.length);
  } else if (url.pathname.startsWith(prefix)) {
    subPath = url.pathname.slice(prefix.length);
  }
  subPath = subPath.replace(/^\/+/, '');

  let targetFile = files[0];
  if (subPath) {
    let normalized: string;
    try {
      normalized = normalizeRelativePath(subPath);
    } catch {
      return c.text('Invalid path', 400);
    }
    const matched = files.find((f) => f.relative_path === normalized);
    if (matched) {
      targetFile = matched;
    } else if (files.length === 1 && normalized === files[0].relative_path) {
      targetFile = files[0];
    } else {
      return c.text('Not found', 404);
    }
  }

  const object = await c.env.MY_BUCKET.get(targetFile.r2_key);
  if (!object) {
    return c.text('Object not found in storage', 404);
  }

  const headers = new Headers();
  const contentType = targetFile.mime_type || 'application/octet-stream';
  headers.set('Content-Type', contentType);
  headers.set('Content-Length', String(object.size));
  headers.set('Accept-Ranges', 'bytes');
  applyDropSecurityHeaders(headers, contentType, record.is_public === 1);

  return new Response(c.req.method === 'HEAD' ? null : (object.body as unknown as BodyInit), {
    status: 200,
    headers,
  });
}

dropRoutes.on(['GET', 'HEAD'], '/:slug', handleDropRequest);
dropRoutes.on(['GET', 'HEAD'], '/:slug/*', handleDropRequest);
