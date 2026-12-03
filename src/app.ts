import { Hono } from 'hono';
import type { AppEnv } from './env';
import { apiRoutes } from './routes/api';
import { dropRoutes } from './routes/drop';

export function createApp() {
  const app = new Hono<AppEnv>();

  app.route('/', apiRoutes);
  app.route('/f', dropRoutes);

  app.get('*', async (c) => {
    const assetUrl = new URL('/index.html', c.req.url);
    const assetResp = await c.env.ASSETS.fetch(assetUrl.toString());
    return assetResp as unknown as Response;
  });

  return app;
}
