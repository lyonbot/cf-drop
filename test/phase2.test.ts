import { describe, expect, it } from 'vitest';
import { signScopedToken, verifyScopedToken } from '../src/lib/auth';
import { renderMarkdownViewerHtml } from '../src/lib/markdown-page';
import { detectExtensionFromBytes } from '../src/lib/mime';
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

  it('signs and verifies scoped tarball download tickets strictly by sorted ids', async () => {
    const env = { PASSWORD: 'secret-pw', SESSION_SECRET: 'session-sec' };
    const scope = 'tarball:id1,id2';
    const ticket = await signScopedToken(env, scope, 120);

    expect(await verifyScopedToken(env, ticket, 'tarball:id1,id2')).toBe(true);
    expect(await verifyScopedToken(env, ticket, 'tarball:id1')).toBe(false);
    expect(await verifyScopedToken(env, `${ticket}tamper`, 'tarball:id1,id2')).toBe(false);
  });

  it('renders Markdown viewer HTML with safe inline code, images, relative links, and no header h1', () => {
    const html = renderMarkdownViewerHtml({
      title: 'guide.md',
      rawHref: '/f/abc?raw=1',
      downloadHref: '/f/abc?download=1',
      markdownText: '# Main Title\n\n`a * b * c` and ![img](./pic.png) and [doc](./next.md)',
    });
    expect(html).not.toContain('<h1>guide.md</h1>');
    expect(html).toContain('id="copy-raw-btn"');
    expect(html).toContain('download');
    expect(html).toContain('!['); // embedded in JSON source, and script protects inline code & images
    expect(html).toContain('isSafeUrl');
  });

  it('detects plain text as .md, known binary signatures, and falls back to .bin', () => {
    expect(detectExtensionFromBytes(new TextEncoder().encode('# Hello\n你好世界\n'))).toEqual({
      ext: '.md',
      isText: true,
    });
    expect(
      detectExtensionFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))
    ).toEqual({ ext: '.png', isText: false });
    expect(detectExtensionFromBytes(new TextEncoder().encode('%PDF-1.7\n'))).toEqual({
      ext: '.pdf',
      isText: false,
    });
    expect(detectExtensionFromBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toEqual({
      ext: '.zip',
      isText: false,
    });
    expect(detectExtensionFromBytes(new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe]))).toEqual({
      ext: '.bin',
      isText: false,
    });
  });
});
