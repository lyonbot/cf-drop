import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { sql } from 'kysely';
import { AdminSettingsUpdateSchema, ReconcileRequestSchema } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { adminGuard } from '../lib/auth';
import { migrateLegacyUploadRecords } from '../lib/migration';
import { cleanupOrphanR2Keys, reconcileR2Storage } from '../lib/r2';
import { getAnonConfig, updateAnonConfig } from '../lib/settings';

export const adminSettingsRoutes = new Hono<AppEnv>()
  .use('/ping', adminGuard)
  .use('/settings', adminGuard)
  .use('/stats', adminGuard)
  .use('/migrate-legacy', adminGuard)
  .use('/reconcile', adminGuard)
  .get('/ping', (c) => {
    return c.json({
      ok: true as const,
      userId: c.get('userId'),
      authMethod: c.get('authMethod'),
    });
  })
  .get('/settings', async (c) => {
    const db = createDb(c.env.DB);
    const [anonUpload, anonPipe] = await Promise.all([
      getAnonConfig(db, 'anon_upload'),
      getAnonConfig(db, 'anon_pipe'),
    ]);
    return c.json({ anonUpload, anonPipe });
  })
  .put('/settings', zValidator('json', AdminSettingsUpdateSchema), async (c) => {
    const db = createDb(c.env.DB);
    const body = c.req.valid('json');
    const now = Date.now();

    const anonUpload = body.anonUpload
      ? await updateAnonConfig(db, 'anon_upload', body.anonUpload, now)
      : await getAnonConfig(db, 'anon_upload');

    const anonPipe = body.anonPipe
      ? await updateAnonConfig(db, 'anon_pipe', body.anonPipe, now)
      : await getAnonConfig(db, 'anon_pipe');

    return c.json({ anonUpload, anonPipe });
  })
  .get('/stats', async (c) => {
    const db = createDb(c.env.DB);

    const [filesAgg, chatsAgg, pipesAgg, recordsCount, activeLivesCount, activePipesCount] =
      await Promise.all([
        db
          .selectFrom('file_items')
          .select([
            sql<number>`COALESCE(SUM(size_bytes), 0)`.as('bytes'),
            sql<number>`COUNT(*)`.as('count'),
          ])
          .where('upload_status', '=', 'completed')
          .executeTakeFirst(),
        db
          .selectFrom('live_sessions')
          .select([sql<number>`COALESCE(SUM(chat_size_bytes), 0)`.as('bytes')])
          .executeTakeFirst(),
        db
          .selectFrom('pipes')
          .select([sql<number>`COALESCE(SUM(r2_size_bytes), 0)`.as('bytes')])
          .executeTakeFirst(),
        db
          .selectFrom('upload_records')
          .select([sql<number>`COUNT(*)`.as('count')])
          .where('status', '=', 'active')
          .executeTakeFirst(),
        db
          .selectFrom('live_sessions')
          .select([sql<number>`COUNT(*)`.as('count')])
          .where('status', '=', 'active')
          .executeTakeFirst(),
        db
          .selectFrom('pipes')
          .select([sql<number>`COUNT(*)`.as('count')])
          .where('status', '=', 'active')
          .executeTakeFirst(),
      ]);

    const filesBytes = Number(filesAgg?.bytes ?? 0);
    const liveChatsBytes = Number(chatsAgg?.bytes ?? 0);
    const pipesBytes = Number(pipesAgg?.bytes ?? 0);

    return c.json({
      filesBytes,
      liveChatsBytes,
      pipesBytes,
      totalBytes: filesBytes + liveChatsBytes + pipesBytes,
      completedFilesCount: Number(filesAgg?.count ?? 0),
      activeRecordsCount: Number(recordsCount?.count ?? 0),
      activeLivesCount: Number(activeLivesCount?.count ?? 0),
      activePipesCount: Number(activePipesCount?.count ?? 0),
    });
  })
  .post('/migrate-legacy', async (c) => {
    const report = await migrateLegacyUploadRecords(c.env);
    return c.json(report);
  })
  .post('/reconcile', zValidator('json', ReconcileRequestSchema), async (c) => {
    const body = c.req.valid('json');
    if (body.mode === 'scan') {
      const report = await reconcileR2Storage(c.env);
      return c.json({ mode: 'scan' as const, report });
    }
    const result = await cleanupOrphanR2Keys(c.env, body.keys ?? []);
    return c.json({ mode: 'cleanup' as const, deletedCount: result.deletedCount });
  });
