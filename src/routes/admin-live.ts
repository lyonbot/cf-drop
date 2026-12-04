import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { CreateLiveRequestSchema, DEFAULT_USER_ID } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { adminGuard, hashPassword } from '../lib/auth';
import { createShortSlug } from '../lib/id';
import { deleteR2Keys } from '../lib/r2';

export const adminLiveRoutes = new Hono<AppEnv>()
  .use('/live', adminGuard)
  .use('/live/*', adminGuard)
  .get('/live', async (c) => {
    const db = createDb(c.env.DB);
    const rows = await db
      .selectFrom('live_sessions')
      .innerJoin('file_items', 'file_items.id', 'live_sessions.file_item_id')
      .innerJoin('upload_records', 'upload_records.id', 'file_items.record_id')
      .select([
        'live_sessions.id',
        'live_sessions.file_item_id',
        'live_sessions.editor_type',
        'live_sessions.password_hash',
        'live_sessions.status',
        'live_sessions.chat_r2_key',
        'live_sessions.chat_size_bytes',
        'live_sessions.created_at',
        'live_sessions.ended_at',
        'file_items.relative_path',
        'file_items.size_bytes',
        'upload_records.slug',
        'upload_records.is_public',
      ])
      .orderBy('live_sessions.created_at', 'desc')
      .limit(100)
      .execute();

    return c.json({
      items: rows.map((r) => ({
        id: r.id,
        fileItemId: r.file_item_id,
        editorType: r.editor_type as 'markdown' | 'excalidraw' | 'drawio',
        hasPassword: Boolean(r.password_hash),
        status: r.status as 'active' | 'ended',
        chatR2Key: r.chat_r2_key,
        chatSizeBytes: r.chat_size_bytes,
        createdAt: r.created_at,
        endedAt: r.ended_at,
        relativePath: r.relative_path,
        fileSizeBytes: r.size_bytes,
        recordSlug: r.slug,
        isPublic: r.is_public === 1,
      })),
    });
  })
  .post('/live', zValidator('json', CreateLiveRequestSchema), async (c) => {
    const body = c.req.valid('json');
    const db = createDb(c.env.DB);

    const file = await db
      .selectFrom('file_items')
      .select(['id', 'record_id', 'r2_key', 'mime_type', 'upload_status'])
      .where('id', '=', body.fileItemId)
      .executeTakeFirst();

    if (!file || file.upload_status !== 'completed') {
      return c.json({ error: 'Completed FileItem not found' }, 404);
    }

    const existingActive = await db
      .selectFrom('live_sessions')
      .select(['id'])
      .where('file_item_id', '=', file.id)
      .where('status', '=', 'active')
      .executeTakeFirst();

    if (existingActive) {
      return c.json(
        {
          error: 'An active Live session already exists for this file',
          existingLiveId: existingActive.id,
        },
        409
      );
    }

    const liveId = createShortSlug();
    const now = Date.now();
    const passwordHash = body.password?.trim() ? await hashPassword(body.password.trim()) : null;

    try {
      await db
        .insertInto('live_sessions')
        .values({
          id: liveId,
          file_item_id: file.id,
          user_id: c.get('userId') || DEFAULT_USER_ID,
          editor_type: body.editorType,
          password_hash: passwordHash,
          status: 'active',
          chat_r2_key: null,
          chat_size_bytes: 0,
          created_at: now,
          ended_at: null,
        })
        .execute();
    } catch {
      const winner = await db
        .selectFrom('live_sessions')
        .select(['id'])
        .where('file_item_id', '=', file.id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      return c.json(
        {
          error: 'An active Live session already exists for this file',
          existingLiveId: winner?.id ?? null,
        },
        409
      );
    }

    const stub = c.env.LIVE_ROOM_DO.get(c.env.LIVE_ROOM_DO.idFromName(liveId));
    await stub.fetch('https://live-room-do/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        liveId,
        fileItemId: file.id,
        recordId: file.record_id,
        r2Key: file.r2_key,
        mimeType: file.mime_type,
        editorType: body.editorType,
      }),
    });

    return c.json({
      ok: true as const,
      liveId,
      editorType: body.editorType,
      hasPassword: Boolean(passwordHash),
    });
  })
  .post('/live/:id/end', async (c) => {
    const liveId = c.req.param('id');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .select(['id', 'status'])
      .where('id', '=', liveId)
      .executeTakeFirst();

    if (!row) {
      return c.json({ error: 'Live session not found' }, 404);
    }

    const stub = c.env.LIVE_ROOM_DO.get(c.env.LIVE_ROOM_DO.idFromName(liveId));
    const res = await stub.fetch('https://live-room-do/end', { method: 'POST' });
    const data = (await res.json()) as {
      ok: boolean;
      savedAt: number;
      sizeBytes: number;
      chatR2Key: string | null;
      chatSizeBytes: number;
    };

    return c.json(data);
  })
  .get('/live/:id/chat', async (c) => {
    const liveId = c.req.param('id');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .select(['chat_r2_key', 'chat_size_bytes'])
      .where('id', '=', liveId)
      .executeTakeFirst();

    if (!row) return c.json({ error: 'Live session not found' }, 404);
    if (!row.chat_r2_key) return c.json({ messages: [], chatSizeBytes: 0 });

    const obj = await c.env.MY_BUCKET.get(row.chat_r2_key);
    if (!obj) return c.json({ messages: [], chatSizeBytes: 0 });

    const text = await obj.text();
    const messages = text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    return c.json({ messages, chatSizeBytes: row.chat_size_bytes });
  })
  .delete('/live/:id/chat', async (c) => {
    const liveId = c.req.param('id');
    const db = createDb(c.env.DB);
    const row = await db
      .selectFrom('live_sessions')
      .select(['id', 'chat_r2_key'])
      .where('id', '=', liveId)
      .executeTakeFirst();

    if (!row) return c.json({ error: 'Live session not found' }, 404);
    if (row.chat_r2_key) {
      await deleteR2Keys(c.env.MY_BUCKET, [row.chat_r2_key]);
    }
    await db
      .updateTable('live_sessions')
      .set({ chat_r2_key: null, chat_size_bytes: 0 })
      .where('id', '=', liveId)
      .execute();

    return c.json({ ok: true as const });
  });
