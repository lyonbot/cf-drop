import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { BatchDeleteSchema, RecordPatchSchema } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import {
  adminGuard,
  signScopedToken,
  validateCookieRequestIsolation,
  verifyScopedToken,
} from '../lib/auth';
import { cleanupExpiredUploads } from '../lib/cleanup';
import { normalizeRelativePath } from '../lib/path';
import { deleteR2Keys } from '../lib/r2';
import { createSeekableTarball, type TarballFile } from '../lib/tarball';

function tarballTicketScope(ids: string[]): string {
  const normalized = [...new Set(ids.map((s) => s.trim()).filter(Boolean))].sort();
  return `tarball:${normalized.join(',')}`;
}

async function deleteRecordsCascade(
  c: import('hono').Context<AppEnv>,
  recordIds: string[]
): Promise<{ deletedCount: number; deletedR2Keys: number }> {
  const db = createDb(c.env.DB);
  if (recordIds.length === 0) return { deletedCount: 0, deletedR2Keys: 0 };

  const files = await db
    .selectFrom('file_items')
    .select(['id', 'r2_key', 'r2_upload_id', 'upload_status'])
    .where('record_id', 'in', recordIds)
    .execute();

  for (const f of files) {
    if (f.r2_upload_id && f.upload_status === 'uploading') {
      try {
        await c.env.MY_BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).abort();
      } catch {}
    }
  }

  const fileIds = files.map((f) => f.id);
  const liveChats =
    fileIds.length > 0
      ? await db
          .selectFrom('live_sessions')
          .select(['id', 'chat_r2_key'])
          .where('file_item_id', 'in', fileIds)
          .execute()
      : [];

  const keysToDelete = [
    ...files.map((f) => f.r2_key),
    ...liveChats.map((l) => l.chat_r2_key),
  ];

  const deletedR2Keys = await deleteR2Keys(c.env.MY_BUCKET, keysToDelete);
  const delRes = await db
    .deleteFrom('upload_records')
    .where('id', 'in', recordIds)
    .executeTakeFirst();

  return {
    deletedCount: Number(delRes.numDeletedRows ?? 0),
    deletedR2Keys,
  };
}

export const adminRecordsRoutes = new Hono<AppEnv>()
  .get('/records', adminGuard, async (c) => {
    const db = createDb(c.env.DB);
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const filter = (c.req.query('filter') ?? '').trim();
    const sortBy = c.req.query('sort') === 'size' ? 'total_size' : 'created_at';
    const order = c.req.query('order') === 'asc' ? 'asc' : 'desc';
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 50));
    const offset = Math.max(0, Number(c.req.query('offset')) || 0);

    let baseQuery = db
      .selectFrom('upload_records')
      .where('status', '=', 'active');

    if (filter === 'public') {
      baseQuery = baseQuery.where('is_public', '=', 1);
    } else if (filter === 'private') {
      baseQuery = baseQuery.where('is_public', '=', 0);
    } else if (filter === 'anon') {
      baseQuery = baseQuery.where('is_anon', '=', 1);
    } else if (filter === 'live') {
      baseQuery = baseQuery.where((eb) =>
        eb.exists(
          eb
            .selectFrom('file_items')
            .innerJoin('live_sessions', 'live_sessions.file_item_id', 'file_items.id')
            .select('file_items.id')
            .whereRef('file_items.record_id', '=', 'upload_records.id')
            .where('live_sessions.status', '=', 'active')
        )
      );
    }

    if (q) {
      const pattern = `%${q}%`;
      baseQuery = baseQuery.where((eb) =>
        eb.or([
          eb('slug', 'like', pattern),
          eb('note', 'like', pattern),
          eb.exists(
            eb
              .selectFrom('file_items')
              .select('file_items.id')
              .whereRef('file_items.record_id', '=', 'upload_records.id')
              .where('file_items.relative_path', 'like', pattern)
          ),
        ])
      );
    }

    const [records, countRow] = await Promise.all([
      baseQuery.selectAll().orderBy(sortBy, order).limit(limit).offset(offset).execute(),
      baseQuery.select((eb) => eb.fn.count<number>('id').as('cnt')).executeTakeFirst(),
    ]);
    const total = Number(countRow?.cnt ?? 0);

    const recordIds = records.map((r) => r.id);
    const files =
      recordIds.length > 0
        ? await db
            .selectFrom('file_items')
            .selectAll()
            .where('record_id', 'in', recordIds)
            .where('upload_status', '=', 'completed')
            .orderBy('relative_path', 'asc')
            .execute()
        : [];

    const fileIds = files.map((f) => f.id);
    const activeLives =
      fileIds.length > 0
        ? await db
            .selectFrom('live_sessions')
            .select(['id', 'file_item_id', 'editor_type', 'status'])
            .where('file_item_id', 'in', fileIds)
            .where('status', '=', 'active')
            .execute()
        : [];

    const liveByFileId = new Map(activeLives.map((l) => [l.file_item_id, l]));
    const filesByRecordId = new Map<
      string,
      Array<{
        id: string;
        kind: string;
        relativePath: string;
        mimeType: string;
        sizeBytes: number;
        activeLiveId: string | null;
        activeLiveEditor: string | null;
      }>
    >();

    for (const f of files) {
      if (f.relative_path.startsWith('.tldraw-assets/')) continue;
      const list = filesByRecordId.get(f.record_id) ?? [];
      const live = liveByFileId.get(f.id);
      list.push({
        id: f.id,
        kind: f.kind,
        relativePath: f.relative_path,
        mimeType: f.mime_type,
        sizeBytes: f.size_bytes,
        activeLiveId: live?.id ?? null,
        activeLiveEditor: live?.editor_type ?? null,
      });
      filesByRecordId.set(f.record_id, list);
    }

    return c.json({
      items: records.map((r) => ({
        id: r.id,
        slug: r.slug,
        note: r.note,
        totalSize: r.total_size,
        isPublic: r.is_public === 1,
        isAnon: r.is_anon === 1,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        files: filesByRecordId.get(r.id) ?? [],
      })),
      total,
      hasMore: offset + records.length < total,
    });
  })
  .patch('/records/:id', adminGuard, zValidator('json', RecordPatchSchema), async (c) => {
    const id = c.req.param('id');
    const body = c.req.valid('json');
    const db = createDb(c.env.DB);

    const existing = await db
      .selectFrom('upload_records')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (!existing) {
      return c.json({ error: 'Record not found' }, 404);
    }

    const patch: { is_public?: number; note?: string; updated_at: number } = {
      updated_at: Date.now(),
    };
    if (body.isPublic !== undefined) patch.is_public = body.isPublic ? 1 : 0;
    if (body.note !== undefined) patch.note = body.note.trim();

    await db.updateTable('upload_records').set(patch).where('id', '=', id).execute();
    return c.json({ ok: true as const });
  })
  .post('/records/:id/access-ticket', adminGuard, async (c) => {
    const id = c.req.param('id');
    const db = createDb(c.env.DB);
    const record = await db
      .selectFrom('upload_records')
      .select(['id', 'slug'])
      .where('id', '=', id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!record) {
      return c.json({ error: 'Record not found' }, 404);
    }
    const expiresIn = 300;
    const ticket = await signScopedToken(c.env, `drop:${record.slug}`, expiresIn);
    return c.json({ ticket, slug: record.slug, expiresIn });
  })
  .get(
    '/records/:id/file',
    adminGuard,
    zValidator('query', z.object({ path: z.string().optional() })),
    async (c) => {
      const id = c.req.param('id');
      const pathParam = (c.req.valid('query').path ?? '').trim();
    const db = createDb(c.env.DB);

    const record = await db
      .selectFrom('upload_records')
      .select(['id'])
      .where('id', '=', id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!record) {
      return c.json({ error: 'Record not found' }, 404);
    }

    let file;
    if (pathParam) {
      let cleanPath: string;
      try {
        cleanPath = normalizeRelativePath(pathParam);
      } catch {
        return c.json({ error: 'Invalid path' }, 400);
      }
      file = await db
        .selectFrom('file_items')
        .selectAll()
        .where('record_id', '=', id)
        .where('relative_path', '=', cleanPath)
        .where('upload_status', '=', 'completed')
        .executeTakeFirst();
    } else {
      const files = await db
        .selectFrom('file_items')
        .selectAll()
        .where('record_id', '=', id)
        .where('upload_status', '=', 'completed')
        .orderBy('relative_path', 'asc')
        .execute();
      file = files.find((f) => !f.relative_path.startsWith('.tldraw-assets/')) ?? files[0];
    }

    if (!file) {
      return c.json({ error: 'File not found' }, 404);
    }

    const obj = await c.env.MY_BUCKET.get(file.r2_key);
    if (!obj) {
      return c.json({ error: 'Object not found in storage' }, 404);
    }

    const headers = new Headers();
    headers.set('Content-Type', file.mime_type || 'application/octet-stream');
    headers.set('Content-Length', String(obj.size));
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'no-store');
    return new Response(obj.body as unknown as BodyInit, { status: 200, headers });
  })
  .post('/records/tarball-ticket', adminGuard, zValidator('json', BatchDeleteSchema), async (c) => {
    const { ids } = c.req.valid('json');
    const scope = tarballTicketScope(ids);
    const expiresIn = 120;
    const ticket = await signScopedToken(c.env, scope, expiresIn);
    return c.json({ ticket, expiresIn });
  })
  .get('/records/tarball', async (c) => {
    const idsParam = (c.req.query('ids') ?? '').trim();
    const ids = idsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      return c.json({ error: 'Missing ids query parameter' }, 400);
    }

    const ticket = (c.req.query('ticket') ?? '').trim();
    if (ticket) {
      const validTicket = await verifyScopedToken(c.env, ticket, tarballTicketScope(ids));
      if (!validTicket) {
        return c.json({ error: 'Invalid or expired download ticket' }, 401);
      }
    } else {
      if (!c.get('isAdmin')) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      if (c.get('authMethod') === 'cookie') {
        const isolation = validateCookieRequestIsolation(c);
        if (!isolation.ok) {
          return c.json({ error: isolation.reason || 'Forbidden' }, 403);
        }
      }
    }

    const db = createDb(c.env.DB);
    const records = await db
      .selectFrom('upload_records')
      .select(['id', 'slug'])
      .where('id', 'in', ids)
      .where('status', '=', 'active')
      .execute();

    if (records.length === 0) {
      return c.json({ error: 'No matching records found' }, 404);
    }

    const slugByRecordId = new Map(records.map((r) => [r.id, r.slug]));
    const files = await db
      .selectFrom('file_items')
      .select(['record_id', 'relative_path', 'r2_key', 'size_bytes', 'updated_at'])
      .where(
        'record_id',
        'in',
        records.map((r) => r.id)
      )
      .where('upload_status', '=', 'completed')
      .orderBy('relative_path', 'asc')
      .execute();

    const tarFiles: TarballFile[] = files
      .filter((f) => !f.relative_path.startsWith('.tldraw-assets/'))
      .map((f) => {
        const slug = slugByRecordId.get(f.record_id) ?? f.record_id;
        return {
          name: `${slug}/${f.relative_path}`,
          size: f.size_bytes,
          mtime: Math.floor(f.updated_at / 1000),
          read: async (offset, length) => {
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
        };
      });

    const tarball = createSeekableTarball(tarFiles);
    const rangeHeader = c.req.header('range');
    const reader = tarball.getReader(rangeHeader);
    if (!reader) {
      const headers = new Headers();
      headers.set('Content-Range', `bytes */${tarball.size}`);
      return new Response('Range Not Satisfiable', { status: 416, headers });
    }

    const headers = new Headers();
    headers.set('Content-Type', 'application/x-tar');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set(
      'Content-Disposition',
      `attachment; filename="cf-drop-export-${Date.now()}.tar"`
    );
    headers.set('Content-Length', String(reader.end - reader.start));
    if (reader.hasRange) {
      headers.set(
        'Content-Range',
        `bytes ${reader.start}-${reader.end - 1}/${reader.size}`
      );
    }

    return new Response(reader.stream as unknown as BodyInit, {
      status: reader.hasRange ? 206 : 200,
      headers,
    });
  })
  .delete('/records/:id', adminGuard, async (c) => {
    const id = c.req.param('id');
    const summary = await deleteRecordsCascade(c, [id]);
    if (summary.deletedCount === 0) {
      return c.json({ error: 'Record not found' }, 404);
    }
    return c.json({ ok: true as const, ...summary });
  })
  .post('/records/batch-delete', adminGuard, zValidator('json', BatchDeleteSchema), async (c) => {
    const { ids } = c.req.valid('json');
    const summary = await deleteRecordsCascade(c, ids);
    return c.json({ ok: true as const, ...summary });
  })
  .post('/cleanup', adminGuard, async (c) => {
    const summary = await cleanupExpiredUploads(c.env);
    return c.json({ ok: true as const, ...summary });
  });
