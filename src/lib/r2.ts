import type { R2Bucket, R2UploadedPart } from '@cloudflare/workers-types';
import { createDb } from '../db';
import type { Env } from '../env';

export type ParsedRange =
  | { valid: true; hasRange: false; start: 0; end: number }
  | { valid: true; hasRange: true; start: number; end: number }
  | { valid: false };

export function parseHttpRange(totalSize: number, rangeHeader?: string | null): ParsedRange {
  if (!rangeHeader) {
    return { valid: true, hasRange: false, start: 0, end: totalSize };
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { valid: false };
  if (totalSize === 0) return { valid: false };

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { valid: false };

  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return { valid: false };
    const start = Math.max(0, totalSize - suffix);
    return { valid: true, hasRange: true, start, end: totalSize };
  }

  const start = Number(rawStart);
  if (!Number.isInteger(start) || start < 0 || start >= totalSize) {
    return { valid: false };
  }

  if (!rawEnd) {
    return { valid: true, hasRange: true, start, end: totalSize };
  }

  const inclusiveEnd = Number(rawEnd);
  if (!Number.isInteger(inclusiveEnd) || inclusiveEnd < start) {
    return { valid: false };
  }

  const end = Math.min(totalSize, inclusiveEnd + 1);
  return { valid: true, hasRange: true, start, end };
}

export function getSlicedStream(
  source: ReadableStream<Uint8Array>,
  skipBytes: number,
  length: number
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let remainingSkip = Math.max(0, skipBytes);
  let remainingRead = Math.max(0, length);

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      if (remainingRead === 0) {
        await reader.cancel().catch(() => {});
        controller.close();
      }
    },
    async pull(controller) {
      try {
        while (remainingRead > 0) {
          const { value, done } = await reader.read();
          if (done) {
            if (remainingRead > 0) {
              controller.enqueue(new Uint8Array(remainingRead));
              remainingRead = 0;
            }
            controller.close();
            return;
          }
          if (!value || value.byteLength === 0) continue;

          let chunk = value;
          if (remainingSkip > 0) {
            if (chunk.byteLength <= remainingSkip) {
              remainingSkip -= chunk.byteLength;
              continue;
            }
            chunk = chunk.subarray(remainingSkip);
            remainingSkip = 0;
          }

          if (chunk.byteLength > remainingRead) {
            chunk = chunk.subarray(0, remainingRead);
          }

          remainingRead -= chunk.byteLength;
          controller.enqueue(chunk);

          if (remainingRead <= 0) {
            await reader.cancel().catch(() => {});
            controller.close();
            return;
          }
          return;
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

export async function deleteR2Keys(bucket: R2Bucket, keys: Array<string | null | undefined>): Promise<number> {
  const unique = Array.from(new Set(keys.filter((k): k is string => Boolean(k && k.trim()))));
  let deleted = 0;
  for (let i = 0; i < unique.length; i += 1000) {
    const batch = unique.slice(i, i + 1000);
    await bucket.delete(batch);
    deleted += batch.length;
  }
  return deleted;
}

export async function streamR2Part(
  bucket: R2Bucket,
  r2Key: string,
  r2UploadId: string,
  partNumber: number,
  body: ReadableStream<Uint8Array>,
  contentLength: number
): Promise<R2UploadedPart> {
  const mpu = bucket.resumeMultipartUpload(r2Key, r2UploadId);
  const FixedStreamCtor = (
    globalThis as unknown as {
      FixedLengthStream?: new (expectedLength: number) => TransformStream<Uint8Array, Uint8Array>;
    }
  ).FixedLengthStream;
  const fixed = FixedStreamCtor
    ? body.pipeThrough(new FixedStreamCtor(contentLength))
    : body;
  return mpu.uploadPart(
    partNumber,
    fixed as unknown as Parameters<typeof mpu.uploadPart>[1]
  );
}

export interface ReconcileOrphanItem {
  key: string;
  size: number;
  uploadedAt: number;
}

export interface ReconcileScanReport {
  totalR2Objects: number;
  totalR2Bytes: number;
  totalKnownKeys: number;
  orphanKeys: ReconcileOrphanItem[];
  orphanBytes: number;
  missingInR2: string[];
}

async function getAllKnownR2Keys(env: Env): Promise<Set<string>> {
  const db = createDb(env.DB);
  const [fileRows, liveRows, pipeRows] = await Promise.all([
    db.selectFrom('file_items').select('r2_key').execute(),
    db
      .selectFrom('live_sessions')
      .select('chat_r2_key')
      .where('chat_r2_key', 'is not', null)
      .execute(),
    db
      .selectFrom('pipes')
      .select('r2_key')
      .where('r2_key', 'is not', null)
      .execute(),
  ]);

  const known = new Set<string>();
  for (const r of fileRows) known.add(r.r2_key);
  for (const r of liveRows) if (r.chat_r2_key) known.add(r.chat_r2_key);
  for (const r of pipeRows) if (r.r2_key) known.add(r.r2_key);
  return known;
}

export async function reconcileR2Storage(env: Env): Promise<ReconcileScanReport> {
  const knownKeys = await getAllKnownR2Keys(env);
  const foundR2Keys = new Set<string>();
  const orphanKeys: ReconcileOrphanItem[] = [];
  let totalR2Objects = 0;
  let totalR2Bytes = 0;
  let orphanBytes = 0;

  let cursor: string | undefined;
  do {
    const page = await env.MY_BUCKET.list({ cursor, limit: 1000 });
    for (const obj of page.objects) {
      totalR2Objects += 1;
      totalR2Bytes += obj.size;
      foundR2Keys.add(obj.key);
      if (!knownKeys.has(obj.key)) {
        orphanKeys.push({
          key: obj.key,
          size: obj.size,
          uploadedAt: obj.uploaded.getTime(),
        });
        orphanBytes += obj.size;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const missingInR2: string[] = [];
  for (const k of knownKeys) {
    if (!foundR2Keys.has(k)) {
      missingInR2.push(k);
    }
  }

  return {
    totalR2Objects,
    totalR2Bytes,
    totalKnownKeys: knownKeys.size,
    orphanKeys,
    orphanBytes,
    missingInR2,
  };
}

export async function cleanupOrphanR2Keys(
  env: Env,
  candidateKeys: string[]
): Promise<{ deletedCount: number }> {
  const knownKeys = await getAllKnownR2Keys(env);
  const safeOrphans = candidateKeys.filter((k) => k && !knownKeys.has(k));
  const deletedCount = await deleteR2Keys(env.MY_BUCKET, safeOrphans);
  return { deletedCount };
}
