import { Hono } from 'hono';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { adminGuard } from '../lib/auth';
import { sanitizePipeName } from '../lib/path';
import { deleteR2Keys } from '../lib/r2';

export const adminPipesRoutes = new Hono<AppEnv>()
  .use('/pipes', adminGuard)
  .use('/pipes/*', adminGuard)
  .get('/pipes', async (c) => {
    const db = createDb(c.env.DB);
    const rows = await db
      .selectFrom('pipes')
      .selectAll()
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();

    return c.json({
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        isAnon: r.is_anon === 1,
        totalBytesWritten: r.total_bytes_written,
        r2Key: r.r2_key,
        r2SizeBytes: r.r2_size_bytes,
        createdAt: r.created_at,
        closedAt: r.closed_at,
      })),
    });
  })
  .post('/pipes/:id/close', async (c) => {
    const pipeId = sanitizePipeName(c.req.param('id'));
    const db = createDb(c.env.DB);
    const pipe = await db
      .selectFrom('pipes')
      .selectAll()
      .where('id', '=', pipeId)
      .executeTakeFirst();

    if (!pipe) {
      return c.json({ error: 'Pipe not found' }, 404);
    }

    const stub = c.env.PIPE_DO.get(c.env.PIPE_DO.idFromName(pipe.id));
    const res = await stub.fetch('https://pipe-do/close', { method: 'POST' });
    const data = (await res.json()) as {
      ok: boolean;
      pipeId: string;
      status: string;
      totalBytesWritten: number;
      r2Key: string | null;
      r2SizeBytes: number;
    };

    return c.json(data);
  })
  .delete('/pipes/:id', async (c) => {
    const pipeId = sanitizePipeName(c.req.param('id'));
    const db = createDb(c.env.DB);
    const pipe = await db
      .selectFrom('pipes')
      .select(['id', 'r2_key'])
      .where('id', '=', pipeId)
      .executeTakeFirst();

    if (!pipe) {
      return c.json({ error: 'Pipe not found' }, 404);
    }

    try {
      const stub = c.env.PIPE_DO.get(c.env.PIPE_DO.idFromName(pipe.id));
      await stub.fetch('https://pipe-do/purge', { method: 'POST' });
    } catch {}

    await deleteR2Keys(c.env.MY_BUCKET, [pipe.r2_key]);
    await db.deleteFrom('pipes').where('id', '=', pipe.id).execute();

    return c.json({ ok: true as const });
  });
