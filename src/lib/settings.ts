import {
  DEFAULT_USER_ID,
  type AnonQuotaConfig,
  type UpdateAnonSettingInput,
} from '../../shared/schemas';
import type { AppDb } from '../db';

export type AnonSettingKey = 'anon_upload' | 'anon_pipe';

export function defaultAnonConfig(): AnonQuotaConfig {
  return {
    enabled: false,
    epoch: 0,
    limitBytes: 100 * 1024 * 1024,
    usedBytes: 0,
    reservedBytes: 0,
    expiresAt: null,
  };
}

export function isAnonQuotaAvailable(cfg: AnonQuotaConfig, now = Date.now()): boolean {
  if (!cfg.enabled) return false;
  if (cfg.expiresAt !== null && now >= cfg.expiresAt) return false;
  if (cfg.usedBytes + cfg.reservedBytes >= cfg.limitBytes) return false;
  return true;
}

export async function getAnonConfig(db: AppDb, key: AnonSettingKey): Promise<AnonQuotaConfig> {
  const row = await db
    .selectFrom('system_settings')
    .select(['value_json', 'updated_at'])
    .where('key', '=', key)
    .executeTakeFirst();

  if (!row) return defaultAnonConfig();

  try {
    const parsed = JSON.parse(row.value_json) as Partial<AnonQuotaConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      epoch: Number.isFinite(parsed.epoch) ? Number(parsed.epoch) : 0,
      limitBytes: Number.isFinite(parsed.limitBytes) ? Number(parsed.limitBytes) : 100 * 1024 * 1024,
      usedBytes: Number.isFinite(parsed.usedBytes) ? Number(parsed.usedBytes) : 0,
      reservedBytes: Number.isFinite(parsed.reservedBytes) ? Number(parsed.reservedBytes) : 0,
      expiresAt: parsed.expiresAt === null || parsed.expiresAt === undefined ? null : Number(parsed.expiresAt),
    };
  } catch {
    return defaultAnonConfig();
  }
}

export async function saveAnonConfig(
  db: AppDb,
  key: AnonSettingKey,
  config: AnonQuotaConfig,
  now = Date.now()
): Promise<void> {
  const valueJson = JSON.stringify(config);
  const existing = await db
    .selectFrom('system_settings')
    .select('key')
    .where('key', '=', key)
    .executeTakeFirst();

  if (existing) {
    await db
      .updateTable('system_settings')
      .set({ value_json: valueJson, updated_at: now })
      .where('key', '=', key)
      .execute();
  } else {
    await db
      .insertInto('system_settings')
      .values({
        key,
        user_id: DEFAULT_USER_ID,
        value_json: valueJson,
        updated_at: now,
      })
      .execute();
  }
}

export async function updateAnonConfig(
  db: AppDb,
  key: AnonSettingKey,
  input: UpdateAnonSettingInput,
  now = Date.now()
): Promise<AnonQuotaConfig> {
  const prev = await getAnonConfig(db, key);
  const shouldRotateEpoch =
    input.resetUsage === true ||
    (!prev.enabled && input.enabled) ||
    (input.limitBytes !== undefined && input.limitBytes !== prev.limitBytes) ||
    input.durationMinutes !== undefined;

  const nextExpiresAt =
    input.durationMinutes === undefined
      ? prev.expiresAt
      : input.durationMinutes === null || input.durationMinutes === 0
        ? null
        : now + input.durationMinutes * 60 * 1000;

  const next: AnonQuotaConfig = {
    enabled: input.enabled,
    epoch: shouldRotateEpoch ? prev.epoch + 1 : prev.epoch,
    limitBytes: input.limitBytes ?? prev.limitBytes,
    usedBytes: shouldRotateEpoch ? 0 : prev.usedBytes,
    reservedBytes: shouldRotateEpoch ? 0 : prev.reservedBytes,
    expiresAt: nextExpiresAt,
  };

  await saveAnonConfig(db, key, next, now);
  return next;
}

async function casUpdateAnonConfig(
  db: AppDb,
  key: AnonSettingKey,
  mutator: (current: AnonQuotaConfig, now: number) => { next: AnonQuotaConfig; ok: boolean; reason?: string }
): Promise<{ ok: boolean; config: AnonQuotaConfig; reason?: string }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const now = Date.now();
    const row = await db
      .selectFrom('system_settings')
      .select(['value_json', 'updated_at'])
      .where('key', '=', key)
      .executeTakeFirst();

    const current = row ? await getAnonConfig(db, key) : defaultAnonConfig();
    const result = mutator(current, now);
    const nextJson = JSON.stringify(result.next);
    const nextUpdatedAt = Math.max(now, (row?.updated_at ?? 0) + 1);

    if (!row) {
      if (!result.ok) {
        return { ok: false, config: current, reason: result.reason };
      }
      try {
        await db
          .insertInto('system_settings')
          .values({
            key,
            user_id: DEFAULT_USER_ID,
            value_json: nextJson,
            updated_at: nextUpdatedAt,
          })
          .execute();
        return { ok: true, config: result.next };
      } catch {
        continue;
      }
    }

    if (nextJson === row.value_json) {
      return { ok: result.ok, config: result.next, reason: result.reason };
    }

    const updated = await db
      .updateTable('system_settings')
      .set({ value_json: nextJson, updated_at: nextUpdatedAt })
      .where('key', '=', key)
      .where('value_json', '=', row.value_json)
      .executeTakeFirst();

    if (Number(updated.numUpdatedRows ?? 0) > 0) {
      return { ok: result.ok, config: result.next, reason: result.reason };
    }
  }

  const latest = await getAnonConfig(db, key);
  return { ok: false, config: latest, reason: 'Concurrent quota update conflict' };
}

export async function reserveAnonQuota(
  db: AppDb,
  key: AnonSettingKey,
  bytes: number
): Promise<{ ok: boolean; epoch: number; reason?: string }> {
  const res = await casUpdateAnonConfig(db, key, (cfg, now) => {
    if (!cfg.enabled) {
      return { ok: false, next: cfg, reason: 'Anonymous access is disabled' };
    }
    if (cfg.expiresAt !== null && now >= cfg.expiresAt) {
      return {
        ok: false,
        next: { ...cfg, enabled: false },
        reason: 'Anonymous window has expired',
      };
    }
    if (cfg.usedBytes + cfg.reservedBytes + bytes > cfg.limitBytes) {
      const shouldDisable = cfg.usedBytes >= cfg.limitBytes;
      return {
        ok: false,
        next: shouldDisable ? { ...cfg, enabled: false } : cfg,
        reason: 'Anonymous quota exceeded',
      };
    }
    return {
      ok: true,
      next: {
        ...cfg,
        reservedBytes: cfg.reservedBytes + bytes,
      },
    };
  });

  return { ok: res.ok, epoch: res.config.epoch, reason: res.reason };
}

export async function commitAnonQuota(
  db: AppDb,
  key: AnonSettingKey,
  epoch: number,
  reservedBytes: number,
  actualBytes: number
): Promise<void> {
  await casUpdateAnonConfig(db, key, (cfg) => {
    if (cfg.epoch !== epoch) {
      return { ok: true, next: cfg };
    }
    const nextReserved = Math.max(0, cfg.reservedBytes - reservedBytes);
    const nextUsed = cfg.usedBytes + actualBytes;
    const exhausted = nextUsed >= cfg.limitBytes;
    return {
      ok: true,
      next: {
        ...cfg,
        reservedBytes: nextReserved,
        usedBytes: nextUsed,
        enabled: exhausted ? false : cfg.enabled,
      },
    };
  });
}

export async function releaseAnonQuota(
  db: AppDb,
  key: AnonSettingKey,
  epoch: number,
  reservedBytes: number
): Promise<void> {
  if (reservedBytes <= 0) return;
  await casUpdateAnonConfig(db, key, (cfg) => {
    if (cfg.epoch !== epoch) {
      return { ok: true, next: cfg };
    }
    return {
      ok: true,
      next: {
        ...cfg,
        reservedBytes: Math.max(0, cfg.reservedBytes - reservedBytes),
      },
    };
  });
}

export async function consumeAnonPipeBytes(
  db: AppDb,
  epoch: number,
  bytes: number
): Promise<{ ok: boolean; remainingBytes: number; reason?: string }> {
  const res = await casUpdateAnonConfig(db, 'anon_pipe', (cfg, now) => {
    if (!cfg.enabled) {
      return { ok: false, next: cfg, reason: 'Anonymous pipe quota disabled' };
    }
    if (cfg.epoch !== epoch) {
      return { ok: false, next: cfg, reason: 'Anonymous pipe epoch expired' };
    }
    if (cfg.expiresAt !== null && now >= cfg.expiresAt) {
      return {
        ok: false,
        next: { ...cfg, enabled: false },
        reason: 'Anonymous pipe window expired',
      };
    }
    if (cfg.usedBytes + bytes > cfg.limitBytes) {
      return {
        ok: false,
        next: { ...cfg, enabled: false },
        reason: 'Anonymous pipe quota exhausted',
      };
    }
    const nextUsed = cfg.usedBytes + bytes;
    return {
      ok: true,
      next: {
        ...cfg,
        usedBytes: nextUsed,
        enabled: nextUsed >= cfg.limitBytes ? false : cfg.enabled,
      },
    };
  });

  return {
    ok: res.ok,
    remainingBytes: Math.max(0, res.config.limitBytes - res.config.usedBytes),
    reason: res.reason,
  };
}
