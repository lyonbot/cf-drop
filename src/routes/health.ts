import { Hono } from 'hono';
import type { PublicConfig } from '../../shared/schemas';
import { createDb } from '../db';
import type { AppEnv } from '../env';
import { getAnonConfig, isAnonQuotaAvailable } from '../lib/settings';

export const healthRoutes = new Hono<AppEnv>()
  .get('/health', (c) => {
    return c.json({
      ok: true as const,
      timestamp: Date.now(),
    });
  })
  .get('/public/config', async (c) => {
    const db = createDb(c.env.DB);
    const [anonUploadCfg, anonPipeCfg] = await Promise.all([
      getAnonConfig(db, 'anon_upload'),
      getAnonConfig(db, 'anon_pipe'),
    ]);

    const now = Date.now();
    const payload: PublicConfig = {
      authenticated: c.get('isAdmin'),
      anonUpload: {
        enabled: anonUploadCfg.enabled,
        canSubmit: isAnonQuotaAvailable(anonUploadCfg, now),
      },
      anonPipe: {
        enabled: anonPipeCfg.enabled,
        canCreate: isAnonQuotaAvailable(anonPipeCfg, now),
      },
    };
    return c.json(payload);
  });
