import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';

export class LiveRoomDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(_request: Request): Promise<Response> {
    return new Response('LiveRoomDO ready', { status: 200 });
  }
}
