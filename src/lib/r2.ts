import type { R2Bucket, R2UploadedPart } from '@cloudflare/workers-types';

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
