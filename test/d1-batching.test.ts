import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { chunkArray, D1_MAX_IN_PARAMS, executeInChunks, queryInChunks } from '../src/db';
import type { AppEnv, Env } from '../src/env';
import { adminRecordsRoutes } from '../src/routes/admin-records';

const D1_HARD_PARAM_LIMIT = 100;

function createStrictParamLimitD1(recordsCount: number, filesPerRecord: number) {
  const executedStatements: Array<{ sql: string; paramCount: number }> = [];

  const records = Array.from({ length: recordsCount }, (_, i) => ({
    id: `rec_${i}`,
    slug: `slug${i}`,
    user_id: 'admin',
    note: '',
    total_size: filesPerRecord * 10,
    is_public: 1,
    status: 'active',
    is_anon: 0,
    anon_epoch: 0,
    created_at: 1_700_000_000_000 + i,
    updated_at: 1_700_000_000_000 + i,
  }));

  const files = records.flatMap((rec) =>
    Array.from({ length: filesPerRecord }, (_, j) => ({
      id: `file_${rec.id}_${j}`,
      record_id: rec.id,
      user_id: 'admin',
      kind: 'file',
      relative_path: `dir/f_${j}.txt`,
      r2_key: `drops/${rec.id}/f_${j}.txt`,
      mime_type: 'text/plain',
      size_bytes: 10,
      upload_status: 'completed',
      r2_upload_id: null,
      expires_at: null,
      anon_write_locked: 0,
      created_at: rec.created_at,
      updated_at: rec.updated_at,
    }))
  );

  const d1 = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          if (params.length > D1_HARD_PARAM_LIMIT) {
            throw new Error(
              `D1_ERROR: too many SQL variables (${params.length} > ${D1_HARD_PARAM_LIMIT})`
            );
          }
          bound = params;
          return stmt;
        },
        async all() {
          executedStatements.push({ sql, paramCount: bound.length });
          const lower = sql.toLowerCase();
          if (lower.includes('count(')) {
            return { results: [{ cnt: records.length }], success: true, meta: {} };
          }
          if (lower.startsWith('select') && lower.includes('from "upload_records"')) {
            return { results: records, success: true, meta: {} };
          }
          if (lower.startsWith('select') && lower.includes('from "live_sessions"')) {
            return {
              results: [
                {
                  id: 'live_0',
                  file_item_id: files[0]?.id ?? 'file_rec_0_0',
                  editor_type: 'markdown',
                  status: 'active',
                  chat_r2_key: null,
                },
              ],
              success: true,
              meta: {},
            };
          }
          if (lower.startsWith('select') && lower.includes('from "file_items"')) {
            const matched = files.filter((f) => bound.includes(f.record_id));
            return { results: matched, success: true, meta: {} };
          }
          if (lower.startsWith('delete')) {
            return { results: [], success: true, meta: { changes: bound.length } };
          }
          return { results: [], success: true, meta: {} };
        },
        async run() {
          executedStatements.push({ sql, paramCount: bound.length });
          return { results: [], success: true, meta: { changes: bound.length } };
        },
        async first() {
          const res = await stmt.all();
          return res.results[0] ?? null;
        },
      };
      return stmt;
    },
  };

  return { d1, executedStatements };
}

describe('D1 Parameter Batching Safety (<= 100 bound variables per statement)', () => {
  it('chunks arrays cleanly and deduplicates inputs', async () => {
    expect(chunkArray([])).toEqual([]);
    const ids = Array.from({ length: 205 }, (_, i) => `id_${i}`);
    const chunks = chunkArray(ids, D1_MAX_IN_PARAMS);
    expect(chunks.map((c) => c.length)).toEqual([80, 80, 45]);

    const seenBatches: number[] = [];
    const results = await queryInChunks([...ids, 'id_0', 'id_1'], async (chunk) => {
      seenBatches.push(chunk.length);
      return chunk.map((id) => `row:${id}`);
    });
    expect(seenBatches).toEqual([80, 80, 45]);
    expect(results).toHaveLength(205);

    const execBatches: number[] = [];
    await executeInChunks(ids, async (chunk) => {
      execBatches.push(chunk.length);
    });
    expect(execBatches).toEqual([80, 80, 45]);
  });

  it('handles GET /api/admin/records with >100 files and 100 records without exceeding D1 100-param limit', async () => {
    // 100 records * 10 files = 1,000 files (previously blew up at 100 files on live_sessions IN and 100 records on file_items IN)
    const { d1, executedStatements } = createStrictParamLimitD1(100, 10);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('isAdmin', true);
      c.set('userId', 'admin');
      c.set('authMethod', 'password');
      await next();
    });
    app.route('/api/admin', adminRecordsRoutes);

    const res = await app.request(
      'http://localhost/api/admin/records?limit=100&offset=0',
      { method: 'GET' },
      { DB: d1 } as unknown as Env
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ id: string; files: Array<{ activeLiveId: string | null }> }>;
      total: number;
    };
    expect(body.total).toBe(100);
    expect(body.items).toHaveLength(100);
    expect(body.items[0].files).toHaveLength(10);
    expect(body.items[0].files[0].activeLiveId).toBe('live_0');

    expect(executedStatements.length).toBeGreaterThan(0);
    for (const st of executedStatements) {
      expect(st.paramCount).toBeLessThanOrEqual(D1_HARD_PARAM_LIMIT);
    }
  });

  it('handles POST /api/admin/records/batch-delete for 150 multi-file records within D1 param limit', async () => {
    const { d1, executedStatements } = createStrictParamLimitD1(150, 5);
    const deletedR2Batches: string[][] = [];
    const mockBucket = {
      async delete(keys: string[] | string) {
        deletedR2Batches.push(Array.isArray(keys) ? keys : [keys]);
      },
    };

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('isAdmin', true);
      c.set('userId', 'admin');
      c.set('authMethod', 'password');
      await next();
    });
    app.route('/api/admin', adminRecordsRoutes);

    const ids = Array.from({ length: 150 }, (_, i) => `rec_${i}`);
    const res = await app.request(
      'http://localhost/api/admin/records/batch-delete',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      },
      { DB: d1, MY_BUCKET: mockBucket } as unknown as Env
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; deletedCount: number; deletedR2Keys: number };
    expect(body.ok).toBe(true);
    expect(body.deletedCount).toBe(150);
    expect(body.deletedR2Keys).toBe(750);
    expect(deletedR2Batches.flat()).toHaveLength(750);

    for (const st of executedStatements) {
      expect(st.paramCount).toBeLessThanOrEqual(D1_HARD_PARAM_LIMIT);
    }
  });
});
