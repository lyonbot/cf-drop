import { createApp } from './app';
import type { Env } from './env';
import { cleanupExpiredUploads } from './lib/cleanup';

export { LiveRoomDO } from './durable-objects/live-room-do';
export { PipeDO } from './durable-objects/pipe-do';

const app = createApp();

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cleanupExpiredUploads(env));
  },
};
