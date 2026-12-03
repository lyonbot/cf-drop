import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { CreatePipeRequestSchema } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { sanitizePipeName } from '../lib/path';
import { ensurePipeRecord } from './pipe';

export const pipesApiRoutes = new Hono<AppEnv>()
  .basePath('/pipes')
  .post('/', zValidator('json', CreatePipeRequestSchema), async (c) => {
    const body = c.req.valid('json');
    const ensured = await ensurePipeRecord(c.env, body.id ?? '', {
      isAdmin: c.get('isAdmin'),
      userId: c.get('userId'),
    });

    if (!ensured.ok) {
      return c.json({ error: ensured.error }, ensured.status);
    }

    return c.json({
      ok: true as const,
      id: ensured.id,
      status: ensured.status,
      created: ensured.created,
    });
  })
  .get('/:id/info', async (c) => {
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

    interface PipeLiveStats {
      bufferedBytes: number;
      activeWriters: number;
      activeSubscribers: number;
      totalBytesWritten: number;
    }
    let liveStats: PipeLiveStats | null = null;

    if (pipe.status === 'active') {
      try {
        const stub = c.env.PIPE_DO.get(c.env.PIPE_DO.idFromName(pipe.id));
        const res = await stub.fetch('https://pipe-do/status');
        if (res.ok) {
          liveStats = (await res.json()) as PipeLiveStats;
        }
      } catch {}
    }

    return c.json({
      id: pipe.id,
      status: pipe.status,
      isAnon: pipe.is_anon === 1,
      totalBytesWritten: liveStats?.totalBytesWritten ?? pipe.total_bytes_written,
      bufferedBytes: liveStats?.bufferedBytes ?? 0,
      activeWriters: liveStats?.activeWriters ?? 0,
      activeSubscribers: liveStats?.activeSubscribers ?? 0,
      r2Key: pipe.r2_key,
      r2SizeBytes: pipe.r2_size_bytes,
      createdAt: pipe.created_at,
      closedAt: pipe.closed_at,
    });
  });
