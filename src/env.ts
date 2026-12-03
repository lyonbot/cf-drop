import type {
  D1Database,
  DurableObjectNamespace,
  Fetcher,
  R2Bucket,
} from '@cloudflare/workers-types';

export interface Env {
  DB: D1Database;
  MY_BUCKET: R2Bucket;
  ASSETS: Fetcher;
  LIVE_ROOM_DO: DurableObjectNamespace;
  PIPE_DO: DurableObjectNamespace;
  PASSWORD?: string;
  SESSION_SECRET?: string;
  /** Optional override (ms) for PipeDO idle timeout in tests (default 2h) */
  PIPE_IDLE_TIMEOUT_MS?: string;
  /** Optional override (ms) for LiveRoomDO idle timeout in tests (default 30m) */
  LIVE_IDLE_TIMEOUT_MS?: string;
}

export type AppVariables = {
  isAdmin: boolean;
  userId: string;
  authMethod: 'cookie' | 'bearer' | 'password' | null;
};

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};
