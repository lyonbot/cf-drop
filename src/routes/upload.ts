import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import {
  DEFAULT_USER_ID,
  UploadAbortRequestSchema,
  UploadCompleteRequestSchema,
  UploadInitRequestSchema,
  UploadTextRequestSchema,
} from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { signScopedToken, verifyScopedToken } from '../lib/auth';
import { createEntityId, createShortSlug } from '../lib/id';
import { detectExtensionFromBytes, detectMimeType } from '../lib/mime';
import { normalizeRelativePath } from '../lib/path';
import { deleteR2Keys, streamR2Part } from '../lib/r2';
import {
  commitAnonQuota,
  getAnonConfig,
  isAnonQuotaAvailable,
  releaseAnonQuota,
  reserveAnonQuota,
} from '../lib/settings';

const PENDING_UPLOAD_TTL_MS = 60 * 60 * 1000; // 1 hour

export const uploadRoutes = new Hono<AppEnv>()
  .basePath('/upload')
  .on(['POST', 'PUT'], '/', async (c) => {
    const db = createDb(c.env.DB);
    const isAdmin = c.get('isAdmin');
    const now = Date.now();

    const rawFilename = c.req.query('filename') ?? c.req.query('name') ?? '';
    let explicitName: string | null = null;
    if (rawFilename.trim()) {
      try {
        explicitName = normalizeRelativePath(rawFilename.trim());
      } catch (err) {
        return c.json({ error: (err as Error).message }, 400);
      }
    }

    const isPublicQuery = c.req.query('isPublic') ?? c.req.query('public');
    const isPublic = isPublicQuery === 'false' || isPublicQuery === '0' ? 0 : 1;
    const note = (c.req.query('note') ?? '').trim().slice(0, 10000);

    const buf = await c.req.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const sizeBytes = bytes.byteLength;
    if (sizeBytes === 0 && !explicitName) {
      return c.json({ error: 'Empty request body' }, 400);
    }

    let anonEpoch = 0;
    if (!isAdmin) {
      const cfg = await getAnonConfig(db, 'anon_upload');
      if (!isAnonQuotaAvailable(cfg, now)) {
        return c.json({ error: 'Anonymous upload is disabled or exhausted' }, 403);
      }
      const res = await reserveAnonQuota(db, 'anon_upload', sizeBytes);
      if (!res.ok) {
        return c.json({ error: res.reason || 'Anonymous quota exceeded' }, 403);
      }
      anonEpoch = res.epoch;
    }

    const recordId = createEntityId();
    const fileId = createEntityId();
    const slug = createShortSlug();
    const userId = isAdmin ? c.get('userId') : DEFAULT_USER_ID;

    const detected = explicitName ? null : detectExtensionFromBytes(bytes);
    const cleanName = explicitName ?? `${slug}${detected!.ext}`;
    const mimeType = detectMimeType(cleanName);
    const kind =
      detected?.isText || mimeType.startsWith('text/') ? 'text' : 'file';
    const r2Key = `drops/${recordId}/${fileId}/${cleanName}`;

    try {
      await c.env.MY_BUCKET.put(r2Key, bytes, {
        httpMetadata: { contentType: mimeType },
      });

      await db
        .insertInto('upload_records')
        .values({
          id: recordId,
          slug,
          user_id: userId,
          note,
          total_size: sizeBytes,
          is_public: isPublic,
          status: 'active',
          is_anon: isAdmin ? 0 : 1,
          anon_epoch: anonEpoch,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('file_items')
        .values({
          id: fileId,
          record_id: recordId,
          user_id: userId,
          kind,
          relative_path: cleanName,
          r2_key: r2Key,
          mime_type: mimeType,
          size_bytes: sizeBytes,
          upload_status: 'completed',
          r2_upload_id: null,
          expires_at: null,
          created_at: now,
          updated_at: now,
        })
        .execute();

      if (!isAdmin) {
        await commitAnonQuota(db, 'anon_upload', anonEpoch, sizeBytes, sizeBytes);
      }

      const origin = new URL(c.req.url).origin;
      return c.json({
        ok: true as const,
        recordId,
        fileId,
        slug,
        filename: cleanName,
        mimeType,
        sizeBytes,
        isPublic: isPublic === 1,
        url: `${origin}/f/${slug}`,
      });
    } catch (err) {
      if (!isAdmin) {
        await releaseAnonQuota(db, 'anon_upload', anonEpoch, sizeBytes);
      }
      await deleteR2Keys(c.env.MY_BUCKET, [r2Key]).catch(() => {});
      await db.deleteFrom('upload_records').where('id', '=', recordId).execute().catch(() => {});
      return c.json({ error: (err as Error).message || 'Upload failed' }, 500);
    }
  })
  .post('/init', zValidator('json', UploadInitRequestSchema), async (c) => {
    const db = createDb(c.env.DB);
    const body = c.req.valid('json');
    const isAdmin = c.get('isAdmin');
    const now = Date.now();

    const normalizedFiles: Array<{
      relativePath: string;
      sizeBytes: number;
      mimeType: string;
    }> = [];
    const seenPaths = new Set<string>();

    for (const f of body.files) {
      let cleanPath: string;
      try {
        cleanPath = normalizeRelativePath(f.relativePath);
      } catch (err) {
        return c.json({ error: (err as Error).message }, 400);
      }
      if (seenPaths.has(cleanPath)) {
        return c.json({ error: `Duplicate file path: ${cleanPath}` }, 400);
      }
      seenPaths.add(cleanPath);
      normalizedFiles.push({
        relativePath: cleanPath,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType?.trim() || detectMimeType(cleanPath),
      });
    }

    const totalExpectedBytes = normalizedFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
    let anonEpoch = 0;

    if (!isAdmin) {
      const reservation = await reserveAnonQuota(db, 'anon_upload', totalExpectedBytes);
      if (!reservation.ok) {
        return c.json({ error: reservation.reason || 'Anonymous upload unavailable' }, 403);
      }
      anonEpoch = reservation.epoch;
    }

    const recordId = createEntityId();
    const slug = createShortSlug();
    const userId = isAdmin ? c.get('userId') : DEFAULT_USER_ID;
    const isPublic = body.isPublic === false ? 0 : 1;

    try {
      await db
        .insertInto('upload_records')
        .values({
          id: recordId,
          slug,
          user_id: userId,
          note: (body.note ?? '').trim(),
          total_size: 0,
          is_public: isPublic,
          status: 'pending',
          is_anon: isAdmin ? 0 : 1,
          anon_epoch: anonEpoch,
          created_at: now,
          updated_at: now,
        })
        .execute();

      const fileResponses: Array<{
        fileId: string;
        relativePath: string;
        sizeBytes: number;
        mimeType: string;
        needsMultipart: boolean;
      }> = [];

      for (const f of normalizedFiles) {
        const fileId = createEntityId();
        const r2Key = `drops/${recordId}/${fileId}/${f.relativePath}`;

        if (f.sizeBytes === 0) {
          await c.env.MY_BUCKET.put(r2Key, new Uint8Array(0), {
            httpMetadata: { contentType: f.mimeType },
          });
          await db
            .insertInto('file_items')
            .values({
              id: fileId,
              record_id: recordId,
              user_id: userId,
              kind: 'file',
              relative_path: f.relativePath,
              r2_key: r2Key,
              mime_type: f.mimeType,
              size_bytes: 0,
              upload_status: 'completed',
              r2_upload_id: null,
              expires_at: null,
              created_at: now,
              updated_at: now,
            })
            .execute();

          fileResponses.push({
            fileId,
            relativePath: f.relativePath,
            sizeBytes: 0,
            mimeType: f.mimeType,
            needsMultipart: false,
          });
        } else {
          const mpu = await c.env.MY_BUCKET.createMultipartUpload(r2Key, {
            httpMetadata: { contentType: f.mimeType },
          });
          await db
            .insertInto('file_items')
            .values({
              id: fileId,
              record_id: recordId,
              user_id: userId,
              kind: 'file',
              relative_path: f.relativePath,
              r2_key: r2Key,
              mime_type: f.mimeType,
              size_bytes: f.sizeBytes,
              upload_status: 'uploading',
              r2_upload_id: mpu.uploadId,
              expires_at: now + PENDING_UPLOAD_TTL_MS,
              created_at: now,
              updated_at: now,
            })
            .execute();

          fileResponses.push({
            fileId,
            relativePath: f.relativePath,
            sizeBytes: f.sizeBytes,
            mimeType: f.mimeType,
            needsMultipart: true,
          });
        }
      }

      const uploadToken = await signScopedToken(c.env, `upload:${recordId}`, 3600);
      return c.json({
        recordId,
        slug,
        uploadToken,
        files: fileResponses,
      });
    } catch (err) {
      if (!isAdmin && totalExpectedBytes > 0) {
        await releaseAnonQuota(db, 'anon_upload', anonEpoch, totalExpectedBytes);
      }
      await db.deleteFrom('upload_records').where('id', '=', recordId).execute().catch(() => {});
      return c.json({ error: (err as Error).message || 'Upload init failed' }, 500);
    }
  })
  .put('/part', async (c) => {
    const recordId = c.req.query('recordId') ?? '';
    const fileId = c.req.query('fileId') ?? '';
    const partNumber = Number(c.req.query('partNumber'));
    if (!recordId || !fileId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      return c.json({ error: 'Invalid recordId, fileId, or partNumber' }, 400);
    }

    const isAdmin = c.get('isAdmin');
    if (!isAdmin) {
      const token = c.req.header('x-upload-token') ?? c.req.query('uploadToken') ?? '';
      const valid = await verifyScopedToken(c.env, token, `upload:${recordId}`);
      if (!valid) {
        return c.json({ error: 'Unauthorized upload token' }, 401);
      }
    }

    const contentLength = Number(c.req.header('content-length'));
    if (!Number.isFinite(contentLength) || contentLength <= 0) {
      return c.json({ error: 'Valid Content-Length header is required' }, 400);
    }
    if (!c.req.raw.body) {
      return c.json({ error: 'Missing request body stream' }, 400);
    }

    const db = createDb(c.env.DB);
    const file = await db
      .selectFrom('file_items')
      .select(['id', 'record_id', 'r2_key', 'r2_upload_id', 'upload_status'])
      .where('id', '=', fileId)
      .where('record_id', '=', recordId)
      .executeTakeFirst();

    if (!file || file.upload_status !== 'uploading' || !file.r2_upload_id) {
      return c.json({ error: 'Upload target not found or not active' }, 404);
    }

    const uploadedPart = await streamR2Part(
      c.env.MY_BUCKET,
      file.r2_key,
      file.r2_upload_id,
      partNumber,
      c.req.raw.body as unknown as ReadableStream<Uint8Array>,
      contentLength
    );

    return c.json({
      partNumber: uploadedPart.partNumber,
      etag: uploadedPart.etag,
    });
  })
  .post('/complete', zValidator('json', UploadCompleteRequestSchema), async (c) => {
    const body = c.req.valid('json');
    const isAdmin = c.get('isAdmin');
    if (!isAdmin) {
      const valid = await verifyScopedToken(
        c.env,
        body.uploadToken ?? '',
        `upload:${body.recordId}`
      );
      if (!valid) {
        return c.json({ error: 'Unauthorized upload token' }, 401);
      }
    }

    const db = createDb(c.env.DB);
    const record = await db
      .selectFrom('upload_records')
      .selectAll()
      .where('id', '=', body.recordId)
      .executeTakeFirst();

    if (!record || record.status !== 'pending') {
      return c.json({ error: 'Pending upload record not found' }, 404);
    }

    const dbFiles = await db
      .selectFrom('file_items')
      .selectAll()
      .where('record_id', '=', record.id)
      .execute();

    const partsByFile = new Map(body.files.map((f) => [f.fileId, f.parts]));
    const reservedBytes = dbFiles.reduce((acc, f) => acc + f.size_bytes, 0);
    const now = Date.now();
    let totalActualSize = 0;

    for (const file of dbFiles) {
      if (file.upload_status === 'completed') {
        totalActualSize += file.size_bytes;
        continue;
      }
      if (!file.r2_upload_id) {
        return c.json({ error: `Missing multipart uploadId for ${file.relative_path}` }, 400);
      }

      const parts = partsByFile.get(file.id);
      if (!parts || parts.length === 0) {
        return c.json({ error: `Missing uploaded parts for ${file.relative_path}` }, 400);
      }

      const sortedParts = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      const mpu = c.env.MY_BUCKET.resumeMultipartUpload(file.r2_key, file.r2_upload_id);
      const completedObj = await mpu.complete(sortedParts);
      const actualSize = Number(completedObj.size ?? file.size_bytes);
      totalActualSize += actualSize;

      await db
        .updateTable('file_items')
        .set({
          size_bytes: actualSize,
          upload_status: 'completed',
          r2_upload_id: null,
          expires_at: null,
          updated_at: now,
        })
        .where('id', '=', file.id)
        .execute();
    }

    await db
      .updateTable('upload_records')
      .set({
        status: 'active',
        total_size: totalActualSize,
        updated_at: now,
      })
      .where('id', '=', record.id)
      .execute();

    if (record.is_anon === 1) {
      await commitAnonQuota(db, 'anon_upload', record.anon_epoch, reservedBytes, totalActualSize);
    }

    return c.json({
      ok: true as const,
      recordId: record.id,
      slug: record.slug,
      totalSize: totalActualSize,
    });
  })
  .post('/abort', async (c) => {
    let rawJson: unknown = null;
    try {
      const text = await c.req.text();
      rawJson = JSON.parse(text);
    } catch {
      return c.json({ error: 'Invalid abort payload' }, 400);
    }

    const parsed = UploadAbortRequestSchema.safeParse(rawJson);
    if (!parsed.success) {
      return c.json({ error: 'Invalid abort payload' }, 400);
    }

    const { recordId, uploadToken } = parsed.data;
    const isAdmin = c.get('isAdmin');
    if (!isAdmin) {
      const valid = await verifyScopedToken(c.env, uploadToken ?? '', `upload:${recordId}`);
      if (!valid) {
        return c.json({ error: 'Unauthorized abort token' }, 401);
      }
    }

    const db = createDb(c.env.DB);
    const record = await db
      .selectFrom('upload_records')
      .selectAll()
      .where('id', '=', recordId)
      .executeTakeFirst();

    if (!record) {
      return c.json({ ok: true as const, deleted: false });
    }
    if (record.status !== 'pending') {
      return c.json({ error: 'Cannot abort already active record' }, 409);
    }

    const files = await db
      .selectFrom('file_items')
      .select(['id', 'r2_key', 'r2_upload_id', 'size_bytes', 'upload_status'])
      .where('record_id', '=', record.id)
      .execute();

    for (const f of files) {
      if (f.r2_upload_id && f.upload_status === 'uploading') {
        try {
          await c.env.MY_BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).abort();
        } catch {}
      }
    }

    await deleteR2Keys(
      c.env.MY_BUCKET,
      files.map((f) => f.r2_key)
    );

    if (record.is_anon === 1) {
      const reservedSum = files.reduce((acc, f) => acc + f.size_bytes, 0);
      await releaseAnonQuota(db, 'anon_upload', record.anon_epoch, reservedSum);
    }

    await db.deleteFrom('upload_records').where('id', '=', record.id).execute();

    return c.json({ ok: true as const, deleted: true });
  })
  .post('/text', zValidator('json', UploadTextRequestSchema), async (c) => {
    const db = createDb(c.env.DB);
    const body = c.req.valid('json');
    const isAdmin = c.get('isAdmin');
    const now = Date.now();

    let cleanName = 'note.md';
    if (body.filename?.trim()) {
      try {
        cleanName = normalizeRelativePath(body.filename.trim());
      } catch (err) {
        return c.json({ error: (err as Error).message }, 400);
      }
    }

    const bytes = new TextEncoder().encode(body.text);
    const sizeBytes = bytes.byteLength;
    let anonEpoch = 0;

    if (!isAdmin) {
      const cfg = await getAnonConfig(db, 'anon_upload');
      if (!isAnonQuotaAvailable(cfg, now)) {
        return c.json({ error: 'Anonymous upload is disabled or exhausted' }, 403);
      }
      const res = await reserveAnonQuota(db, 'anon_upload', sizeBytes);
      if (!res.ok) {
        return c.json({ error: res.reason || 'Anonymous quota exceeded' }, 403);
      }
      anonEpoch = res.epoch;
    }

    const recordId = createEntityId();
    const fileId = createEntityId();
    const slug = createShortSlug();
    const userId = isAdmin ? c.get('userId') : DEFAULT_USER_ID;
    const r2Key = `drops/${recordId}/${fileId}/${cleanName}`;
    const mimeType = detectMimeType(cleanName, 'text/markdown; charset=utf-8');

    try {
      await c.env.MY_BUCKET.put(r2Key, bytes, {
        httpMetadata: { contentType: mimeType },
      });

      await db
        .insertInto('upload_records')
        .values({
          id: recordId,
          slug,
          user_id: userId,
          note: (body.note ?? '').trim(),
          total_size: sizeBytes,
          is_public: body.isPublic === false ? 0 : 1,
          status: 'active',
          is_anon: isAdmin ? 0 : 1,
          anon_epoch: anonEpoch,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await db
        .insertInto('file_items')
        .values({
          id: fileId,
          record_id: recordId,
          user_id: userId,
          kind: 'text',
          relative_path: cleanName,
          r2_key: r2Key,
          mime_type: mimeType,
          size_bytes: sizeBytes,
          upload_status: 'completed',
          r2_upload_id: null,
          expires_at: null,
          created_at: now,
          updated_at: now,
        })
        .execute();

      if (!isAdmin) {
        await commitAnonQuota(db, 'anon_upload', anonEpoch, sizeBytes, sizeBytes);
      }

      return c.json({
        ok: true as const,
        recordId,
        fileId,
        slug,
        sizeBytes,
      });
    } catch (err) {
      if (!isAdmin) {
        await releaseAnonQuota(db, 'anon_upload', anonEpoch, sizeBytes);
      }
      await deleteR2Keys(c.env.MY_BUCKET, [r2Key]).catch(() => {});
      await db.deleteFrom('upload_records').where('id', '=', recordId).execute().catch(() => {});
      return c.json({ error: (err as Error).message || 'Text upload failed' }, 500);
    }
  });
