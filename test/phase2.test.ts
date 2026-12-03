import { describe, expect, it } from 'vitest';
import { getSlicedStream, parseHttpRange } from '../src/lib/r2';
import { createSeekableTarball } from '../src/lib/tarball';

async function readStreamToUint8Array(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

describe('Phase 2: Range Parsing, Stream Slicing & Seekable Tarball', () => {
  it('parses valid and invalid HTTP Range headers accurately', () => {
    expect(parseHttpRange(100, undefined)).toEqual({
      valid: true,
      hasRange: false,
      start: 0,
      end: 100,
    });
    expect(parseHttpRange(100, 'bytes=0-9')).toEqual({
      valid: true,
      hasRange: true,
      start: 0,
      end: 10,
    });
    expect(parseHttpRange(100, 'bytes=90-999')).toEqual({
      valid: true,
      hasRange: true,
      start: 90,
      end: 100,
    });
    expect(parseHttpRange(100, 'bytes=80-')).toEqual({
      valid: true,
      hasRange: true,
      start: 80,
      end: 100,
    });
    expect(parseHttpRange(100, 'bytes=-15')).toEqual({
      valid: true,
      hasRange: true,
      start: 85,
      end: 100,
    });
    expect(parseHttpRange(100, 'bytes=100-105').valid).toBe(false);
    expect(parseHttpRange(100, 'bytes=50-10').valid).toBe(false);
    expect(parseHttpRange(0, 'bytes=0-0').valid).toBe(false);
  });

  it('slices multi-chunk ReadableStreams with exact byte bounds', async () => {
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('01234'));
        controller.enqueue(new TextEncoder().encode('56789'));
        controller.enqueue(new TextEncoder().encode('abcdef'));
        controller.close();
      },
    });
    const sliced = getSlicedStream(source, 3, 8);
    const bytes = await readStreamToUint8Array(sliced);
    expect(new TextDecoder().decode(bytes)).toBe('3456789a');
  });

  it('builds valid ustar tarballs and supports byte-accurate Range seeks', async () => {
    const payloadA = new TextEncoder().encode('hello world');
    const payloadB = new TextEncoder().encode('nested file content 1234567890');

    const tarball = createSeekableTarball([
      {
        name: 'rec1/hello.txt',
        size: payloadA.byteLength,
        mtime: 1700000000,
        read: async (offset, length) => payloadA.subarray(offset, offset + length),
      },
      {
        name: 'rec1/sub/deep.txt',
        size: payloadB.byteLength,
        mtime: 1700000000,
        read: async (offset, length) => ({
          stream: new ReadableStream({
            start(c) {
              c.enqueue(payloadB.subarray(offset, offset + length));
              c.close();
            },
          }),
          offset: 0,
          length,
        }),
      },
    ]);

    const fullReader = tarball.getReader();
    expect(fullReader).not.toBeNull();
    const fullBytes = await readStreamToUint8Array(fullReader!.stream);
    expect(fullBytes.byteLength).toBe(tarball.size);
    expect(fullBytes.byteLength % 512).toBe(0);

    // Check ustar magic at first directory header offset 257
    expect(new TextDecoder().decode(fullBytes.subarray(257, 262))).toBe('ustar');

    // Verify partial range matches exact slice of full tarball
    const rangeReader = tarball.getReader('bytes=512-1600');
    expect(rangeReader).not.toBeNull();
    const rangeBytes = await readStreamToUint8Array(rangeReader!.stream);
    expect(rangeBytes).toEqual(fullBytes.subarray(512, 1601));

    // Invalid range returns null
    expect(tarball.getReader(`bytes=${tarball.size}-`)).toBeNull();
  });
});
