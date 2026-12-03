import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { LiveTicketRequestSchema } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import {
  attachAuthMiddleware,
  signScopedToken,
  timingSafeEqualStrings,
  verifyScopedToken,
} from '../lib/auth';
import { createEntityId } from '../lib/id';
import { detectMimeType } from '../lib/mime';
import { normalizeRelativePath } from '../lib/path';

export const livePageRoutes = new Hono<AppEnv>()
  .use('*', attachAuthMiddleware)
  .get('/:liveId', async (c) => {
    const liveId = c.req.param('liveId');
    const upgrade = c.req.header('upgrade')?.toLowerCase();

    if (upgrade !== 'websocket') {
      const assetUrl = new URL('/index.html', c.req.url);
      const assetResp = await c.env.ASSETS.fetch(assetUrl.toString());
      return assetResp as unknown as Response;
    }

    return handleLiveWsUpgrade(c, liveId, 'control');
  })
  .get('/:liveId/tldraw', async (c) => {
    const liveId = c.req.param('liveId');
    const upgrade = c.req.header('upgrade')?.toLowerCase();
    if (upgrade !== 'websocket') {
      return c.text('WebSocket upgrade required', 426);
    }
    return handleLiveWsUpgrade(c, liveId, 'tldraw');
  });

async function handleLiveWsUpgrade(
  c: import('hono').Context<AppEnv>,
  liveId: string,
  channel: 'control' | 'tldraw'
): Promise<Response> {
  const db = createDb(c.env.DB);
  const session = await db
    .selectFrom('live_sessions')
    .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
    .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
    .select([
      'live_sessions.id',
      'live_sessions.status',
      'live_sessions.editor_type',
      'live_sessions.password_hash',
      'upload_records.is_public',
    ])
    .where('live_sessions.id', '=', liveId)
    .executeTakeFirst();

  if (!session) {
    return c.text('Live session not found', 404);
  }
  if (session.status !== 'active') {
    return c.text('Live session ended', 410);
  }

  const url = new URL(c.req.url);
  const ticket = url.searchParams.get('ticket') || '';
  const hasAdminTicket = ticket
    ? await verifyScopedToken(c.env, ticket, `live-admin:${liveId}`)
    : false;
  const isAdmin = c.get('isAdmin') || hasAdminTicket;

  if (session.is_public === 0 && !isAdmin) {
    return c.text('Parent record is private', 403);
  }

  if (!isAdmin && session.password_hash) {
    const ok = await verifyScopedToken(c.env, ticket, `live:${liveId}`);
    if (!ok) {
      return c.text('Invalid or missing room ticket', 401);
    }
  }

  const sessionId =
    url.searchParams.get('sessionId') ||
    (isAdmin ? `admin-${createEntityId().slice(0, 8)}` : `guest-${createEntityId().slice(0, 8)}`);
  const nickname =
    (url.searchParams.get('nickname') || '').trim().slice(0, 40) ||
    (isAdmin ? 'Admin' : `Guest-${sessionId.slice(-4)}`);

  const stub = c.env.LIVE_ROOM_DO.get(c.env.LIVE_ROOM_DO.idFromName(liveId));
  const doUrl = new URL('https://live-room-do/ws');
  doUrl.searchParams.set('channel', channel);
  doUrl.searchParams.set('sessionId', sessionId);
  doUrl.searchParams.set('userId', isAdmin ? 'admin' : sessionId);
  doUrl.searchParams.set('nickname', nickname);
  doUrl.searchParams.set('isAdmin', isAdmin ? '1' : '0');

  return (await stub.fetch(doUrl.toString(), {
    headers: c.req.raw.headers as unknown as Record<string, string>,
  })) as unknown as Response;
}

export const liveApiRoutes = new Hono<AppEnv>()
  .basePath('/live')
  .get('/:liveId/info', async (c) => {
    const liveId = c.req.param('liveId');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select([
        'live_sessions.id',
        'live_sessions.editor_type',
        'live_sessions.status',
        'live_sessions.password_hash',
        'live_sessions.chat_r2_key',
        'live_sessions.chat_size_bytes',
        'live_sessions.created_at',
        'live_sessions.ended_at',
        'file_items.relative_path',
        'file_items.size_bytes',
        'upload_records.slug',
        'upload_records.is_public',
      ])
      .where('live_sessions.id', '=', liveId)
      .executeTakeFirst();

    if (!row) {
      return c.json({ error: 'Live session not found' }, 404);
    }

    const isAdmin = c.get('isAdmin');
    if (row.is_public === 0 && !isAdmin) {
      return c.json({ error: 'PARENT_RECORD_PRIVATE' }, 403);
    }

    return c.json({
      id: row.id,
      editorType: row.editor_type as 'markdown' | 'tldraw' | 'drawio',
      status: row.status as 'active' | 'ended',
      requiresPassword: Boolean(row.password_hash) && !isAdmin,
      isAdmin,
      relativePath: row.relative_path,
      fileName: row.relative_path.split('/').pop() || row.relative_path,
      recordSlug: row.slug,
      sizeBytes: row.size_bytes,
      hasChatArchive: Boolean(row.chat_r2_key && row.chat_size_bytes > 0),
      chatSizeBytes: row.chat_size_bytes,
      createdAt: row.created_at,
      endedAt: row.ended_at,
    });
  })
  .post('/:liveId/ticket', zValidator('json', LiveTicketRequestSchema), async (c) => {
    const liveId = c.req.param('liveId');
    const body = c.req.valid('json');

    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select([
        'live_sessions.id',
        'live_sessions.status',
        'live_sessions.password_hash',
        'upload_records.is_public',
      ])
      .where('live_sessions.id', '=', liveId)
      .executeTakeFirst();

    if (!row) {
      return c.json({ error: 'Live session not found' }, 404);
    }

    const isAdmin = c.get('isAdmin');
    if (row.is_public === 0 && !isAdmin) {
      return c.json({ error: 'PARENT_RECORD_PRIVATE' }, 403);
    }

    if (!isAdmin && row.password_hash) {
      const candidate = (body.password ?? '').trim();
      if (!candidate) {
        return c.json({ error: 'Password required' }, 401);
      }
      const { hashPassword } = await import('../lib/auth');
      const candidateHash = await hashPassword(candidate);
      const ok = await timingSafeEqualStrings(row.password_hash, candidateHash);
      if (!ok) {
        return c.json({ error: 'Invalid room password' }, 401);
      }
    }

    const sessionId = isAdmin
      ? `admin-${createEntityId().slice(0, 8)}`
      : `guest-${createEntityId().slice(0, 8)}`;
    const nickname =
      (body.nickname ?? '').trim().slice(0, 40) ||
      (isAdmin ? 'Admin' : `Guest-${sessionId.slice(-4)}`);
    const ticket = await signScopedToken(
      c.env,
      isAdmin ? `live-admin:${liveId}` : `live:${liveId}`,
      60 * 60 * 12
    );

    return c.json({
      ticket,
      sessionId,
      nickname,
      isAdmin,
    });
  })
  .post('/:liveId/assets', async (c) => {
    const liveId = c.req.param('liveId');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select([
        'live_sessions.id',
        'live_sessions.status',
        'live_sessions.password_hash',
        'file_items.record_id',
        'upload_records.is_public',
      ])
      .where('live_sessions.id', '=', liveId)
      .executeTakeFirst();

    if (!row || row.status !== 'active') {
      return c.json({ error: 'Active live session not found' }, 404);
    }
    const isAdmin = c.get('isAdmin');
    if (row.is_public === 0 && !isAdmin) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    if (!isAdmin && row.password_hash) {
      const ticket = c.req.header('x-live-ticket') || c.req.query('ticket') || '';
      if (!(await verifyScopedToken(c.env, ticket, `live:${liveId}`))) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
    }

    const rawName = c.req.header('x-asset-name') || c.req.query('name') || 'asset.bin';
    const assetId = `${createEntityId()}-${rawName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const relPath = normalizeRelativePath(`.tldraw-assets/${assetId}`);
    const contentType = c.req.header('content-type') || detectMimeType(rawName);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 20 * 1024 * 1024) {
      return c.json({ error: 'Asset size must be between 1B and 20MB' }, 400);
    }

    const fileId = createEntityId();
    const r2Key = `drops/${row.record_id}/${fileId}/${relPath}`;
    const now = Date.now();

    await c.env.MY_BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType },
    });

    await db
      .insertInto('file_items')
      .values({
        id: fileId,
        record_id: row.record_id,
        user_id: 'admin',
        kind: 'file',
        relative_path: relPath,
        r2_key: r2Key,
        mime_type: contentType,
        size_bytes: bytes.byteLength,
        upload_status: 'completed',
        r2_upload_id: null,
        expires_at: null,
        created_at: now,
        updated_at: now,
      })
      .execute();

    // Sync parent record total_size
    const allFiles = await db
      .selectFrom('file_items')
      .select(['size_bytes'])
      .where('record_id', '=', row.record_id)
      .where('upload_status', '=', 'completed')
      .execute();
    const totalSize = allFiles.reduce((acc, f) => acc + f.size_bytes, 0);
    await db
      .updateTable('upload_records')
      .set({ total_size: totalSize, updated_at: now })
      .where('id', '=', row.record_id)
      .execute();

    return c.json({
      assetId,
      src: `/api/live/${encodeURIComponent(liveId)}/assets/${encodeURIComponent(assetId)}`,
    });
  })
  .get('/:liveId/assets/:assetId', async (c) => {
    const liveId = c.req.param('liveId');
    const assetId = c.req.param('assetId');
    const db = createDb(c.env.DB);
    const session = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select(['file_items.record_id', 'upload_records.is_public'])
      .where('live_sessions.id', '=', liveId)
      .executeTakeFirst();

    if (!session) return c.text('Not found', 404);
    if (session.is_public === 0 && !c.get('isAdmin')) {
      return c.text('Forbidden', 403);
    }

    let relPath: string;
    try {
      relPath = normalizeRelativePath(`.tldraw-assets/${assetId}`);
    } catch {
      return c.text('Invalid asset path', 400);
    }

    const assetFile = await db
      .selectFrom('file_items')
      .select(['r2_key', 'mime_type'])
      .where('record_id', '=', session.record_id)
      .where('relative_path', '=', relPath)
      .executeTakeFirst();

    if (!assetFile) return c.text('Asset not found', 404);
    const obj = await c.env.MY_BUCKET.get(assetFile.r2_key);
    if (!obj) return c.text('Asset missing from storage', 404);

    return new Response(obj.body as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': assetFile.mime_type || 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  })
  .get('/:liveId/chat-archive', async (c) => {
    const liveId = c.req.param('liveId');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select(['live_sessions.chat_r2_key', 'upload_records.is_public'])
      .where('live_sessions.id', '=', liveId)
      .executeTakeFirst();

    if (!row || !row.chat_r2_key) return c.text('Chat archive not found', 404);
    if (row.is_public === 0 && !c.get('isAdmin')) return c.text('Forbidden', 403);

    const obj = await c.env.MY_BUCKET.get(row.chat_r2_key);
    if (!obj) return c.text('Archive missing from storage', 404);

    return new Response(obj.body as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="live-chat-${liveId}.jsonl"`,
      },
    });
  });
