import { Hono } from 'hono';
import { DEFAULT_USER_ID } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv, Env } from '../env';
import { attachAuthMiddleware } from '../lib/auth';
import { createEntityId } from '../lib/id';
import { sanitizePipeName } from '../lib/path';
import { classifyPipeGetMode } from '../lib/pipe-mode';
import { getAnonConfig, isAnonQuotaAvailable } from '../lib/settings';

export async function ensurePipeRecord(
  env: Env,
  rawId: string,
  opts: { isAdmin: boolean; userId: string }
): Promise<
  | { ok: true; id: string; isAnon: number; anonEpoch: number; status: string; created: boolean }
  | { ok: false; status: 403; error: string }
> {
  const db = createDb(env.DB);
  const pipeId = rawId ? sanitizePipeName(rawId) : `pipe_${createEntityId().slice(0, 8)}`;

  const existing = await db
    .selectFrom('pipes')
    .selectAll()
    .where('id', '=', pipeId)
    .executeTakeFirst();

  if (existing) {
    return {
      ok: true,
      id: existing.id,
      isAnon: existing.is_anon,
      anonEpoch: existing.anon_epoch,
      status: existing.status,
      created: false,
    };
  }

  const now = Date.now();
  let isAnon = 0;
  let anonEpoch = 0;

  if (!opts.isAdmin) {
    const anonCfg = await getAnonConfig(db, 'anon_pipe');
    if (!isAnonQuotaAvailable(anonCfg, now)) {
      return { ok: false, status: 403, error: 'Anonymous pipe creation is disabled or exhausted' };
    }
    isAnon = 1;
    anonEpoch = anonCfg.epoch;
  }

  await db
    .insertInto('pipes')
    .values({
      id: pipeId,
      user_id: opts.isAdmin ? opts.userId : DEFAULT_USER_ID,
      status: 'active',
      is_anon: isAnon,
      anon_epoch: anonEpoch,
      total_bytes_written: 0,
      r2_key: null,
      r2_size_bytes: 0,
      created_at: now,
      closed_at: null,
    })
    .execute();

  const stub = env.PIPE_DO.get(env.PIPE_DO.idFromName(pipeId));
  await stub.fetch('https://pipe-do/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pipeId,
      isAnon: isAnon === 1,
      anonEpoch,
    }),
  });

  return {
    ok: true,
    id: pipeId,
    isAnon,
    anonEpoch,
    status: 'active',
    created: true,
  };
}

export const pipeRoutes = new Hono<AppEnv>()
  .use('*', attachAuthMiddleware)
  .get('/:id', async (c) => {
    const rawId = c.req.param('id');
    const url = new URL(c.req.url);
    const mode = classifyPipeGetMode(url, c.req.raw.headers);

    if (mode.kind === 'console') {
      const assetUrl = new URL('/index.html', c.req.url);
      const assetResp = await c.env.ASSETS.fetch(assetUrl.toString());
      return assetResp as unknown as Response;
    }

    const pipeId = sanitizePipeName(rawId);
    const db = createDb(c.env.DB);
    const pipe = await db
      .selectFrom('pipes')
      .selectAll()
      .where('id', '=', pipeId)
      .executeTakeFirst();

    if (!pipe) {
      return c.text('Pipe not found', 404);
    }

    if (pipe.status === 'closed') {
      if (mode.replay && pipe.r2_key && pipe.r2_size_bytes > 0) {
        const obj = await c.env.MY_BUCKET.get(pipe.r2_key);
        if (obj) {
          return new Response(obj.body as unknown as BodyInit, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(obj.size),
              'Cache-Control': 'no-store',
            },
          });
        }
      }
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-store',
        },
      });
    }

    const stub = c.env.PIPE_DO.get(c.env.PIPE_DO.idFromName(pipe.id));
    const doUrl = new URL('https://pipe-do/get');
    doUrl.searchParams.set('pipeId', pipe.id);
    doUrl.searchParams.set('replay', mode.replay ? '1' : '0');
    doUrl.searchParams.set('once', mode.keepOpen ? '0' : '1');

    return (await stub.fetch(doUrl.toString(), { method: 'GET' })) as unknown as Response;
  })
  .put('/:id', async (c) => {
    const rawId = c.req.param('id');
    const ensured = await ensurePipeRecord(c.env, rawId, {
      isAdmin: c.get('isAdmin'),
      userId: c.get('userId'),
    });

    if (!ensured.ok) {
      return c.json({ error: ensured.error }, ensured.status);
    }
    if (ensured.status === 'closed') {
      return c.json({ error: 'Pipe is closed' }, 409);
    }

    if (ensured.isAnon === 1 && !c.get('isAdmin')) {
      const db = createDb(c.env.DB);
      const anonCfg = await getAnonConfig(db, 'anon_pipe');
      if (!isAnonQuotaAvailable(anonCfg) || anonCfg.epoch !== ensured.anonEpoch) {
        return c.json({ error: 'Anonymous pipe quota disabled or expired' }, 403);
      }
    }

    const stub = c.env.PIPE_DO.get(c.env.PIPE_DO.idFromName(ensured.id));
    const doUrl = new URL('https://pipe-do/put');
    doUrl.searchParams.set('pipeId', ensured.id);
    doUrl.searchParams.set('isAnon', String(ensured.isAnon));
    doUrl.searchParams.set('anonEpoch', String(ensured.anonEpoch));

    const resp = await stub.fetch(doUrl.toString(), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: c.req.raw.body as unknown as NonNullable<Parameters<typeof stub.fetch>[1]>['body'],
    });
    return resp as unknown as Response;
  });
