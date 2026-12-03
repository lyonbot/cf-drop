import { describe, expect, it } from 'vitest';
import { classifyPipeGetMode } from '../src/lib/pipe-mode';
import { ChunkedRingBuffer } from '../src/lib/ring-buffer';

describe('Phase 3: ChunkedRingBuffer & Pipe Query/UA Matrix', () => {
  it('allocates lazily, caps at 30MB on >50MB input, and flags evicted offsets', () => {
    const rb = new ChunkedRingBuffer();
    expect(rb.chunkCount).toBe(0);
    expect(rb.bufferedBytes).toBe(0);

    // Write 52MB in 1MB blocks
    const oneMb = new Uint8Array(1024 * 1024);
    for (let i = 0; i < 52; i++) {
      oneMb.fill(i & 0xff);
      rb.append(oneMb);
    }

    expect(rb.tailOffset).toBe(52 * 1024 * 1024);
    expect(rb.bufferedBytes).toBeLessThanOrEqual(30 * 1024 * 1024);
    expect(rb.bufferedBytes).toBeGreaterThanOrEqual(29 * 1024 * 1024);

    // Offset 0 was evicted
    const slowRead = rb.readFrom(0, 1024);
    expect(slowRead.evicted).toBe(true);

    // Offset at headOffset is readable with exact last byte marker (51)
    const headRead = rb.readFrom(rb.headOffset, 16);
    expect(headRead.evicted).toBe(false);
    expect(headRead.slices.length).toBeGreaterThan(0);

    const tailRead = rb.readFrom(rb.tailOffset - 4, 4);
    expect(tailRead.evicted).toBe(false);
    expect(Array.from(tailRead.slices[0])).toEqual([51, 51, 51, 51]);
  });

  it('matches PRD §5.3.3 UA and Query matrix exactly', () => {
    const browserHeaders = new Headers({
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/130.0.0.0 Safari/537.36',
    });
    const curlHeaders = new Headers({ 'User-Agent': 'curl/8.7.1' });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc'), browserHeaders)).toEqual({
      kind: 'console',
      replay: false,
      keepOpen: false,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc'), curlHeaders)).toEqual({
      kind: 'stream',
      replay: false,
      keepOpen: true,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc?raw=1'), browserHeaders)).toEqual({
      kind: 'stream',
      replay: false,
      keepOpen: true,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc?replay=1'), browserHeaders)).toEqual({
      kind: 'stream',
      replay: true,
      keepOpen: true,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc?once=1'), browserHeaders)).toEqual({
      kind: 'stream',
      replay: true,
      keepOpen: false,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc?dump=1'), curlHeaders)).toEqual({
      kind: 'stream',
      replay: true,
      keepOpen: false,
    });

    expect(classifyPipeGetMode(new URL('http://x/pipe/abc?replay=1&once=1'), browserHeaders)).toEqual({
      kind: 'stream',
      replay: true,
      keepOpen: false,
    });

    expect(
      classifyPipeGetMode(
        new URL('http://x/pipe/abc'),
        new Headers({
          'User-Agent': 'Mozilla/5.0 Chrome/130.0',
          Accept: 'application/octet-stream',
        })
      )
    ).toEqual({
      kind: 'stream',
      replay: false,
      keepOpen: true,
    });
  });
});
