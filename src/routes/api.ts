import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { attachAuthMiddleware } from '../lib/auth';
import { adminLiveRoutes } from './admin-live';
import { adminPipesRoutes } from './admin-pipes';
import { adminRecordsRoutes } from './admin-records';
import { adminSettingsRoutes } from './admin-settings';
import { authRoutes } from './auth';
import { healthRoutes } from './health';
import { liveApiRoutes } from './live';
import { pipesApiRoutes } from './pipes-api';
import { uploadRoutes } from './upload';

export const apiRoutes = new Hono<AppEnv>()
  .basePath('/api')
  .use('*', attachAuthMiddleware)
  .route('/', healthRoutes)
  .route('/', authRoutes)
  .route('/', uploadRoutes)
  .route('/', pipesApiRoutes)
  .route('/', liveApiRoutes)
  .route('/admin', adminSettingsRoutes)
  .route('/admin', adminRecordsRoutes)
  .route('/admin', adminPipesRoutes)
  .route('/admin', adminLiveRoutes)
  .post('/share_target/', (c) => {
    return c.redirect('/?share=1', 302);
  })
  .all('*', (c) => c.json({ error: 'API route not found' }, 404));

export type AppType = typeof apiRoutes;
