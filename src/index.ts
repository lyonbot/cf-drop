import { createApp } from './app';
import type { Env } from './env';

export { LiveRoomDO } from './durable-objects/live-room-do';
export { PipeDO } from './durable-objects/pipe-do';

const app = createApp();

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext) {
    // Cleanup handler implemented in Phase 2
  },
};
