import { DurableObject } from 'cloudflare:workers';
import { createDb } from '../db';
import type { Env } from '../env';
import { sanitizePipeName } from '../lib/path';
import { ChunkedRingBuffer } from '../lib/ring-buffer';
import { consumeAnonPipeBytes } from '../lib/settings';

const R2_MIN_PART_SIZE = 5 * 1024 * 1024; // 5MB R2 multipart floor
const BACKPRESSURE_WATERMARK = 25 * 1024 * 1024; // 25MB backpressure threshold
const DEFAULT_IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 hours

interface PipeMetaState {
  pipeId: string;
  status: 'active' | 'closed';
  isAnon: boolean;
  anonEpoch: number;
  totalWritten: number;
  flushedOffset: number;
  r2Key: string | null;
  r2UploadId: string | null;
  parts: Array<{ partNumber: number; etag: string }>;
  createdAt: number;
}

interface Subscriber {
  id: number;
  readOffset: number;
  once: boolean;
  wake: (() => void) | null;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  closed: boolean;
}

function formatR2PipeKey(pipeId: string, now = new Date()): string {
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const min = String(now.getUTCMinutes()).padStart(2, '0');
  return `pipe_${yy}${mm}${dd}_${hh}${min}_${sanitizePipeName(pipeId)}`;
}

export class PipeDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly ringBuffer = new ChunkedRingBuffer();
  private meta: PipeMetaState | null = null;
  private activeWriters = 0;
  private subscribers = new Set<Subscriber>();
  private nextSubId = 1;
  private flushPromise: Promise<void> | null = null;
  private tailPersistedOffset = 0;
  private closePromise: Promise<PipeMetaState> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS pipe_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          pipe_id TEXT NOT NULL,
          status TEXT NOT NULL,
          is_anon INTEGER NOT NULL,
          anon_epoch INTEGER NOT NULL,
          total_written INTEGER NOT NULL,
          flushed_offset INTEGER NOT NULL,
          r2_key TEXT,
          r2_upload_id TEXT,
          parts_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tail_chunks (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          start_offset INTEGER NOT NULL,
          end_offset INTEGER NOT NULL,
          data BLOB NOT NULL
        );
      `);

      const rows = this.sql
        .exec<{
          pipe_id: string;
          status: string;
          is_anon: number;
          anon_epoch: number;
          total_written: number;
          flushed_offset: number;
          r2_key: string | null;
          r2_upload_id: string | null;
          parts_json: string;
          created_at: number;
        }>('SELECT * FROM pipe_meta WHERE id = 1')
        .toArray();

      if (rows.length > 0) {
        const r = rows[0];
        this.meta = {
          pipeId: r.pipe_id,
          status: r.status === 'closed' ? 'closed' : 'active',
          isAnon: r.is_anon === 1,
          anonEpoch: r.anon_epoch,
          totalWritten: r.total_written,
          flushedOffset: r.flushed_offset,
          r2Key: r.r2_key,
          r2UploadId: r.r2_upload_id,
          parts: JSON.parse(r.parts_json || '[]'),
          createdAt: r.created_at,
        };
        this.ringBuffer.setInitialOffset(r.flushed_offset);
        this.tailPersistedOffset = r.flushed_offset;

        const chunks = this.sql
          .exec<{ end_offset: number; data: ArrayBuffer }>(
            'SELECT end_offset, data FROM tail_chunks ORDER BY seq ASC'
          )
          .toArray();
        for (const chunk of chunks) {
          this.ringBuffer.append(new Uint8Array(chunk.data));
          this.tailPersistedOffset = Math.max(this.tailPersistedOffset, chunk.end_offset);
        }
      }
    });
  }

  private getIdleTimeoutMs(): number {
    const raw = Number(this.env.PIPE_IDLE_TIMEOUT_MS);
    if (Number.isFinite(raw) && raw > 0) return raw;
    return DEFAULT_IDLE_TIMEOUT_MS;
  }

  private persistMeta(): void {
    if (!this.meta) return;
    this.sql.exec(
      `INSERT OR REPLACE INTO pipe_meta
       (id, pipe_id, status, is_anon, anon_epoch, total_written, flushed_offset, r2_key, r2_upload_id, parts_json, created_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.meta.pipeId,
      this.meta.status,
      this.meta.isAnon ? 1 : 0,
      this.meta.anonEpoch,
      this.meta.totalWritten,
      this.meta.flushedOffset,
      this.meta.r2Key,
      this.meta.r2UploadId,
      JSON.stringify(this.meta.parts),
      this.meta.createdAt
    );
  }

  private async updateIdleAlarm(): Promise<void> {
    if (!this.meta || this.meta.status === 'closed') {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (this.activeWriters === 0 && this.subscribers.size === 0) {
      await this.ctx.storage.setAlarm(Date.now() + this.getIdleTimeoutMs());
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private wakeAllSubscribers(): void {
    for (const sub of this.subscribers) {
      if (sub.wake) {
        const fn = sub.wake;
        sub.wake = null;
        fn();
      }
    }
  }

  private evictSlowSubscribers(): void {
    const head = this.ringBuffer.headOffset;
    for (const sub of Array.from(this.subscribers)) {
      if (sub.readOffset < head) {
        sub.closed = true;
        if (sub.wake) {
          const fn = sub.wake;
          sub.wake = null;
          fn();
        }
        if (sub.controller) {
          try {
            sub.controller.close();
          } catch {}
          sub.controller = null;
        }
        this.subscribers.delete(sub);
      }
    }
  }

  private persistPendingTailChunks(): void {
    if (!this.meta) return;
    if (this.meta.totalWritten - this.meta.flushedOffset >= R2_MIN_PART_SIZE) return;
    if (this.tailPersistedOffset >= this.meta.totalWritten) return;

    const from = Math.max(
      this.tailPersistedOffset,
      this.meta.flushedOffset,
      this.ringBuffer.headOffset
    );
    const { evicted, slices, nextOffset } = this.ringBuffer.readFrom(from);
    if (evicted || slices.length === 0) return;

    let cursor = from;
    for (const s of slices) {
      const copy = new Uint8Array(s.byteLength);
      copy.set(s);
      this.sql.exec(
        'INSERT INTO tail_chunks (start_offset, end_offset, data) VALUES (?, ?, ?)',
        cursor,
        cursor + copy.byteLength,
        copy.buffer
      );
      cursor += copy.byteLength;
    }
    this.tailPersistedOffset = nextOffset;
  }

  private async ensureMeta(init?: {
    pipeId: string;
    isAnon: boolean;
    anonEpoch: number;
    createdAt?: number;
  }): Promise<PipeMetaState> {
    if (this.meta) return this.meta;

    const pipeId = init?.pipeId || 'pipe';
    this.meta = {
      pipeId,
      status: 'active',
      isAnon: init?.isAnon ?? false,
      anonEpoch: init?.anonEpoch ?? 0,
      totalWritten: 0,
      flushedOffset: 0,
      r2Key: null,
      r2UploadId: null,
      parts: [],
      createdAt: init?.createdAt ?? Date.now(),
    };
    this.persistMeta();
    await this.updateIdleAlarm();
    return this.meta;
  }

  private scheduleFlushIfReady(): void {
    if (!this.meta || this.flushPromise) return;
    if (this.meta.totalWritten - this.meta.flushedOffset < R2_MIN_PART_SIZE) return;
    this.flushPromise = this.flushReadyParts().finally(() => {
      this.flushPromise = null;
      if (
        this.meta &&
        this.meta.status === 'active' &&
        this.meta.totalWritten - this.meta.flushedOffset >= R2_MIN_PART_SIZE
      ) {
        this.scheduleFlushIfReady();
      }
    });
  }

  private async flushReadyParts(): Promise<void> {
    if (!this.meta) return;

    while (this.meta.totalWritten - this.meta.flushedOffset >= R2_MIN_PART_SIZE) {
      // R2 requires all non-final multipart parts to share the exact same size (>= 5MB)
      // and the final part to be <= that part size.
      const partLength = R2_MIN_PART_SIZE;

      if (!this.meta.r2Key) {
        this.meta.r2Key = formatR2PipeKey(this.meta.pipeId);
      }
      if (!this.meta.r2UploadId) {
        const mpu = await this.env.MY_BUCKET.createMultipartUpload(this.meta.r2Key, {
          httpMetadata: { contentType: 'application/octet-stream' },
        });
        this.meta.r2UploadId = mpu.uploadId;
        this.persistMeta();
      }

      const sliceStream = this.ringBuffer.createSliceStream(this.meta.flushedOffset, partLength);
      if (!sliceStream) {
        throw new Error('Ring buffer evicted unflushed segment unexpectedly');
      }

      const partNumber = this.meta.parts.length + 1;
      const FixedStreamCtor = (
        globalThis as unknown as {
          FixedLengthStream?: new (expectedLength: number) => TransformStream<Uint8Array, Uint8Array>;
        }
      ).FixedLengthStream;
      const fixedStream = FixedStreamCtor
        ? sliceStream.pipeThrough(new FixedStreamCtor(partLength))
        : sliceStream;

      const mpu = this.env.MY_BUCKET.resumeMultipartUpload(
        this.meta.r2Key,
        this.meta.r2UploadId
      );
      const uploaded = await mpu.uploadPart(
        partNumber,
        fixedStream as unknown as Parameters<typeof mpu.uploadPart>[1]
      );

      this.meta.parts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
      this.meta.flushedOffset += partLength;
      this.sql.exec('DELETE FROM tail_chunks WHERE end_offset <= ?', this.meta.flushedOffset);
      this.persistMeta();
    }
  }

  private async closeAndArchive(): Promise<PipeMetaState> {
    if (this.closePromise) return this.closePromise;

    this.closePromise = (async () => {
      const meta = await this.ensureMeta();
      meta.status = 'closed';
      this.persistMeta();
      this.wakeAllSubscribers();
      await this.ctx.storage.deleteAlarm();

      if (this.flushPromise) {
        await this.flushPromise;
      }

      // Flush any remaining full >=5MB chunks first
      if (meta.totalWritten - meta.flushedOffset >= R2_MIN_PART_SIZE) {
        await this.flushReadyParts();
      }

      const remaining = meta.totalWritten - meta.flushedOffset;
      const now = Date.now();

      if (meta.totalWritten === 0) {
        // 0-byte empty pipe creates no R2 file (PRD §5.3.2)
        meta.r2Key = null;
        meta.r2UploadId = null;
        this.persistMeta();
      } else {
        if (!meta.r2Key) {
          meta.r2Key = formatR2PipeKey(meta.pipeId);
        }

        if (meta.parts.length === 0 && !meta.r2UploadId) {
          // Single-shot put for <=5MB total payload
          const stream = this.ringBuffer.createSliceStream(0, meta.totalWritten);
          if (stream) {
            const FixedStreamCtor = (
              globalThis as unknown as {
                FixedLengthStream?: new (expectedLength: number) => TransformStream<Uint8Array, Uint8Array>;
              }
            ).FixedLengthStream;
            const fixed = FixedStreamCtor
              ? stream.pipeThrough(new FixedStreamCtor(meta.totalWritten))
              : stream;
            await this.env.MY_BUCKET.put(
              meta.r2Key,
              fixed as unknown as Parameters<typeof this.env.MY_BUCKET.put>[1],
              { httpMetadata: { contentType: 'application/octet-stream' } }
            );
          }
          meta.flushedOffset = meta.totalWritten;
        } else if (meta.r2UploadId) {
          const mpu = this.env.MY_BUCKET.resumeMultipartUpload(meta.r2Key, meta.r2UploadId);
          if (remaining > 0) {
            const tailStream = this.ringBuffer.createSliceStream(meta.flushedOffset, remaining);
            if (tailStream) {
              const FixedStreamCtor = (
                globalThis as unknown as {
                  FixedLengthStream?: new (expectedLength: number) => TransformStream<Uint8Array, Uint8Array>;
                }
              ).FixedLengthStream;
              const fixed = FixedStreamCtor
                ? tailStream.pipeThrough(new FixedStreamCtor(remaining))
                : tailStream;
              const partNumber = meta.parts.length + 1;
              const uploaded = await mpu.uploadPart(
                partNumber,
                fixed as unknown as Parameters<typeof mpu.uploadPart>[1]
              );
              meta.parts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
            }
          }
          const sorted = [...meta.parts].sort((a, b) => a.partNumber - b.partNumber);
          await mpu.complete(sorted);
          meta.flushedOffset = meta.totalWritten;
          meta.r2UploadId = null;
        }

        this.sql.exec('DELETE FROM tail_chunks');
        this.persistMeta();
      }

      const db = createDb(this.env.DB);
      await db
        .updateTable('pipes')
        .set({
          status: 'closed',
          total_bytes_written: meta.totalWritten,
          r2_key: meta.r2Key,
          r2_size_bytes: meta.totalWritten > 0 ? meta.totalWritten : 0,
          closed_at: now,
        })
        .where('id', '=', meta.pipeId)
        .execute();

      this.wakeAllSubscribers();
      return meta;
    })();

    return this.closePromise;
  }

  async alarm(): Promise<void> {
    if (!this.meta || this.meta.status === 'closed') return;
    if (this.activeWriters > 0 || this.subscribers.size > 0) {
      await this.updateIdleAlarm();
      return;
    }
    await this.closeAndArchive();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = url.pathname;

    if (action === '/init' && request.method === 'POST') {
      const body = (await request.json()) as {
        pipeId: string;
        isAnon: boolean;
        anonEpoch: number;
      };
      const meta = await this.ensureMeta(body);
      return Response.json({
        pipeId: meta.pipeId,
        status: meta.status,
        totalBytesWritten: meta.totalWritten,
      });
    }

    if (action === '/status' && request.method === 'GET') {
      const meta = this.meta;
      return Response.json({
        initialized: Boolean(meta),
        status: meta?.status ?? 'active',
        totalBytesWritten: meta?.totalWritten ?? 0,
        bufferedBytes: this.ringBuffer.bufferedBytes,
        headOffset: this.ringBuffer.headOffset,
        tailOffset: this.ringBuffer.tailOffset,
        r2Key: meta?.r2Key ?? null,
        activeWriters: this.activeWriters,
        activeSubscribers: this.subscribers.size,
      });
    }

    if (action === '/close' && request.method === 'POST') {
      const meta = await this.closeAndArchive();
      return Response.json({
        ok: true,
        pipeId: meta.pipeId,
        status: meta.status,
        totalBytesWritten: meta.totalWritten,
        r2Key: meta.r2Key,
        r2SizeBytes: meta.totalWritten > 0 ? meta.totalWritten : 0,
      });
    }

    if (action === '/purge' && request.method === 'POST') {
      if (this.meta?.r2UploadId && this.meta.r2Key) {
        try {
          await this.env.MY_BUCKET.resumeMultipartUpload(
            this.meta.r2Key,
            this.meta.r2UploadId
          ).abort();
        } catch {}
      }
      this.meta = null;
      this.subscribers.clear();
      await this.ctx.storage.deleteAll();
      return Response.json({ ok: true });
    }

    if (action === '/put' && request.method === 'PUT') {
      const pipeId = url.searchParams.get('pipeId') || 'pipe';
      const isAnon = url.searchParams.get('isAnon') === '1';
      const anonEpoch = Number(url.searchParams.get('anonEpoch') || '0');
      const meta = await this.ensureMeta({ pipeId, isAnon, anonEpoch });

      if (meta.status === 'closed') {
        return Response.json({ error: 'Pipe is closed' }, { status: 409 });
      }
      if (!request.body) {
        return Response.json({ ok: true, bytesWritten: 0, totalBytesWritten: meta.totalWritten });
      }

      this.activeWriters += 1;
      await this.updateIdleAlarm();

      const db = createDb(this.env.DB);
      const reader = request.body.getReader();
      let requestBytes = 0;

      try {
        while (true) {
          if ((this.meta?.status ?? meta.status) === 'closed') {
            await reader.cancel().catch(() => {});
            return Response.json({ error: 'Pipe closed during write' }, { status: 409 });
          }

          if (meta.totalWritten - meta.flushedOffset >= BACKPRESSURE_WATERMARK && this.flushPromise) {
            await this.flushPromise;
          }

          const { value, done } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          if (meta.isAnon) {
            const quotaRes = await consumeAnonPipeBytes(db, meta.anonEpoch, value.byteLength);
            if (!quotaRes.ok) {
              await reader.cancel().catch(() => {});
              return Response.json(
                { error: quotaRes.reason || 'Anonymous pipe quota exhausted' },
                { status: 403 }
              );
            }
          }

          this.ringBuffer.append(value);
          meta.totalWritten += value.byteLength;
          requestBytes += value.byteLength;
          this.evictSlowSubscribers();
          this.wakeAllSubscribers();
          this.scheduleFlushIfReady();
        }

        this.persistPendingTailChunks();
        this.persistMeta();
        await db
          .updateTable('pipes')
          .set({ total_bytes_written: meta.totalWritten })
          .where('id', '=', meta.pipeId)
          .execute();

        return Response.json({
          ok: true,
          bytesWritten: requestBytes,
          totalBytesWritten: meta.totalWritten,
        });
      } finally {
        this.activeWriters = Math.max(0, this.activeWriters - 1);
        await this.updateIdleAlarm();
      }
    }

    if (action === '/get' && request.method === 'GET') {
      const pipeId = url.searchParams.get('pipeId') || 'pipe';
      const replay = url.searchParams.get('replay') === '1';
      const once = url.searchParams.get('once') === '1';
      const meta = await this.ensureMeta({ pipeId, isAnon: false, anonEpoch: 0 });

      if (meta.status === 'closed') {
        if ((replay || once) && meta.r2Key && meta.totalWritten > 0) {
          const obj = await this.env.MY_BUCKET.get(meta.r2Key);
          if (obj) {
            return new Response(obj.body as unknown as BodyInit, {
              status: 200,
              headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Length': String(obj.size),
                'Cache-Control': 'no-store',
              },
            });
          }
        }
        return new Response(new Uint8Array(0), {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' },
        });
      }

      const startOffset =
        replay || once ? this.ringBuffer.headOffset : this.ringBuffer.tailOffset;
      const sub: Subscriber = {
        id: this.nextSubId++,
        readOffset: startOffset,
        once,
        wake: null,
        controller: null,
        closed: false,
      };
      this.subscribers.add(sub);
      await this.updateIdleAlarm();

      const cleanupSub = () => {
        if (!sub.closed) {
          sub.closed = true;
          sub.wake = null;
          sub.controller = null;
          this.subscribers.delete(sub);
          void this.updateIdleAlarm();
        }
      };

      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          sub.controller = controller;
        },
        pull: async (controller) => {
          while (!sub.closed) {
            // Slow consumer fell behind 30MB ring buffer head -> evict cleanly
            if (sub.readOffset < this.ringBuffer.headOffset) {
              cleanupSub();
              controller.close();
              return;
            }

            const { evicted, slices, nextOffset } = this.ringBuffer.readFrom(
              sub.readOffset,
              512 * 1024
            );
            if (evicted) {
              cleanupSub();
              controller.close();
              return;
            }

            if (slices.length > 0) {
              for (const s of slices) {
                controller.enqueue(s.slice());
              }
              sub.readOffset = nextOffset;
              if (sub.once && sub.readOffset >= this.ringBuffer.tailOffset) {
                cleanupSub();
                controller.close();
              }
              return;
            }

            if (sub.once || this.meta?.status === 'closed') {
              cleanupSub();
              controller.close();
              return;
            }

            await new Promise<void>((resolve) => {
              sub.wake = resolve;
            });
          }
        },
        cancel: () => {
          cleanupSub();
        },
      });

      return new Response(stream as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'no-store',
        },
      });
    }

    return new Response('Not found', { status: 404 });
  }
}
