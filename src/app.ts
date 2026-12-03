import { Hono } from 'hono';
import type { AppEnv } from './env';
import { hasRawTraversalAttempt } from './lib/path';
import { apiRoutes } from './routes/api';
import { dropRoutes } from './routes/drop';
import { livePageRoutes } from './routes/live';
import { pipeRoutes } from './routes/pipe';

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('/f/*', async (c, next) => {
    const rawMatch = /^https?:\/\/[^/]+([^?#]*)/i.exec(c.req.raw.url);
    const rawPath = rawMatch ? rawMatch[1] : c.req.path;
    if (hasRawTraversalAttempt(rawPath)) {
      return c.text('Invalid path', 400);
    }
    await next();
  });

  app.route('/', apiRoutes);
  app.route('/f', dropRoutes);
  app.route('/pipe', pipeRoutes);
  app.route('/live', livePageRoutes);

  app.get('*', async (c) => {
    const assetUrl = new URL('/index.html', c.req.url);
    const assetResp = await c.env.ASSETS.fetch(assetUrl.toString());
    return assetResp as unknown as Response;
  });

  return app;
}
