import http from 'node:http';
import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

function openPipeStream(
  pipePath: string,
  headers: Record<string, string> = {}
): {
  statusPromise: Promise<number>;
  chunks: Buffer[];
  waitForBytes: (minBytes: number, timeoutMs?: number) => Promise<Buffer>;
  donePromise: Promise<Buffer>;
  abort: () => void;
  pause: () => void;
  resume: () => void;
} {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let req: http.ClientRequest;
  let incomingRes: http.IncomingMessage | null = null;
  let notifyData: (() => void) | null = null;

  let resolveStatus!: (s: number) => void;
  const statusPromise = new Promise<number>((r) => {
    resolveStatus = r;
  });

  const donePromise = new Promise<Buffer>((resolve, reject) => {
    req = http.request(
      {
        host: '127.0.0.1',
        port: 8787,
        path: pipePath,
        method: 'GET',
        headers: {
          'User-Agent': 'curl/8.5.0',
          ...headers,
        },
      },
      (res) => {
        incomingRes = res;
        resolveStatus(res.statusCode ?? 0);
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          totalBytes += chunk.byteLength;
          notifyData?.();
        });
        res.on('end', () => {
          notifyData?.();
          resolve(Buffer.concat(chunks));
        });
        res.on('error', () => {
          resolve(Buffer.concat(chunks));
        });
      }
    );
    req.on('error', reject);
    req.end();
  });

  async function waitForBytes(minBytes: number, timeoutMs = 10_000): Promise<Buffer> {
    const deadline = Date.now() + timeoutMs;
    while (totalBytes < minBytes) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${minBytes} bytes (got ${totalBytes})`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        notifyData = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    return Buffer.concat(chunks);
  }

  return {
    statusPromise,
    chunks,
    waitForBytes,
    donePromise,
    abort: () => req.destroy(),
    pause: () => {
      incomingRes?.pause();
      incomingRes?.socket?.pause();
    },
    resume: () => {
      incomingRes?.socket?.resume();
      incomingRes?.resume();
    },
  };
}

async function putPipeChunk(pipeId: string, body: Uint8Array | string, password?: string) {
  const buf = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body);
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: 8787,
        path: `/pipe/${encodeURIComponent(pipeId)}`,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(buf.byteLength),
          ...(password ? { 'X-Password': password } : {}),
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(parts).toString('utf-8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.write(buf);
    req.end();
  });
}

test.describe('Phase 3 Acceptance (HTTP Pipe Module)', () => {
  test('fans out PUT stream to multiple concurrent GET consumers and satisfies PRD §5.3.3 matrix', async ({
    page,
    request,
  }) => {
    const pipeId = `fanout-${Date.now()}`;
    const createRes = await request.post(`${BASE_URL}/api/pipes`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { id: pipeId },
    });
    expect(createRes.status()).toBe(200);

    // 1. Seed initial history chunk
    const put1 = await putPipeChunk(pipeId, 'HISTORY-', ADMIN_PASSWORD);
    expect(put1.status).toBe(200);

    // 2. Open two concurrent subscribers: raw live-tail vs replay+live
    const liveSub1 = openPipeStream(`/pipe/${pipeId}?raw=1`);
    const replaySub2 = openPipeStream(`/pipe/${pipeId}?replay=1`);
    expect(await liveSub1.statusPromise).toBe(200);
    expect(await replaySub2.statusPromise).toBe(200);

    // Wait a moment so liveSub1 is subscribed before live chunk arrives
    await new Promise((r) => setTimeout(r, 150));

    // 3. Push live chunk
    const put2 = await putPipeChunk(pipeId, 'LIVE-DATA', ADMIN_PASSWORD);
    expect(put2.status).toBe(200);

    const sub1Data = (await liveSub1.waitForBytes(9)).toString('utf-8');
    const sub2Data = (await replaySub2.waitForBytes(17)).toString('utf-8');

    expect(sub1Data).toBe('LIVE-DATA');
    expect(sub2Data).toBe('HISTORY-LIVE-DATA');

    liveSub1.abort();
    replaySub2.abort();

    // 4. Snapshot modes (?once=1 and ?dump=1) return buffered snapshot and EOF immediately
    const onceRes = await request.get(`${BASE_URL}/pipe/${pipeId}?once=1`);
    expect(onceRes.status()).toBe(200);
    expect(await onceRes.text()).toBe('HISTORY-LIVE-DATA');

    const dumpRes = await request.get(`${BASE_URL}/pipe/${pipeId}?dump=1`);
    expect(dumpRes.status()).toBe(200);
    expect(await dumpRes.text()).toBe('HISTORY-LIVE-DATA');

    // 5. Browser UA without stream query renders Console HTML
    await page.goto(`${BASE_URL}/pipe/${pipeId}`);
    await expect(page.getByTestId('pipe-console')).toBeVisible();

    // Clean up
    await request.delete(`${BASE_URL}/api/admin/pipes/${pipeId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });

  test('streams >50MB with 30MB ring cap, R2 multipart archive, slow consumer eviction, and 0-byte no-file rule', async ({
    request,
  }) => {
    // 1. 0-byte empty pipe creates NO R2 file
    const emptyId = `empty-${Date.now()}`;
    await request.post(`${BASE_URL}/api/pipes`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { id: emptyId },
    });
    const emptyClose = await (
      await request.post(`${BASE_URL}/api/admin/pipes/${emptyId}/close`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    expect(emptyClose.r2Key).toBeNull();
    expect(emptyClose.r2SizeBytes).toBe(0);

    // 2. >50MB pipe streaming with slow consumer eviction & R2 multipart archive
    const bigPipeId = `bigpipe-${Date.now()}`;
    await request.post(`${BASE_URL}/api/pipes`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { id: bigPipeId },
    });

    // Attach a slow consumer that pauses reading after initial connection
    const slowSub = openPipeStream(`/pipe/${bigPipeId}?raw=1`);
    expect(await slowSub.statusPromise).toBe(200);
    slowSub.pause();

    // Attach a fast consumer
    const fastSub = openPipeStream(`/pipe/${bigPipeId}?raw=1`);
    expect(await fastSub.statusPromise).toBe(200);
    await new Promise((r) => setTimeout(r, 150));

    // Stream 52MB in 4MB puts (total 52MB)
    const totalTarget = 52 * 1024 * 1024;
    const blockSize = 4 * 1024 * 1024;
    const block = Buffer.alloc(blockSize);
    for (let i = 0; i < 13; i++) {
      block.fill(65 + (i % 26));
      const putRes = await putPipeChunk(bigPipeId, block, ADMIN_PASSWORD);
      expect(putRes.status).toBe(200);
    }

    // Fast consumer must receive all 52MB
    const fastBuf = await fastSub.waitForBytes(totalTarget, 30_000);
    expect(fastBuf.byteLength).toBe(totalTarget);
    fastSub.abort();

    // Slow consumer was evicted cleanly before receiving 52MB
    slowSub.resume();
    const slowEnded = await slowSub.donePromise;
    expect(slowEnded.byteLength).toBeLessThan(totalTarget);

    // ?once=1 on active pipe returns <= 30MB tail
    const snapRes = await request.get(`${BASE_URL}/pipe/${bigPipeId}?once=1`);
    expect(snapRes.status()).toBe(200);
    const snapBuf = await snapRes.body();
    expect(snapBuf.byteLength).toBeLessThanOrEqual(30 * 1024 * 1024);
    expect(snapBuf.byteLength).toBeGreaterThanOrEqual(28 * 1024 * 1024);

    // Close pipe -> archives full 52MB to R2 with pipe_YYMMDD_HHMM_<name>
    const closeRes = await request.post(`${BASE_URL}/api/admin/pipes/${bigPipeId}/close`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    expect(closeRes.status()).toBe(200);
    const closeJson = await closeRes.json();
    expect(closeJson.r2Key).toMatch(/^pipe_\d{6}_\d{4}_bigpipe-/);
    expect(closeJson.r2SizeBytes).toBe(totalTarget);

    // Verify stats reflect pipesBytes >= 52MB
    const statsJson = await (
      await request.get(`${BASE_URL}/api/admin/stats`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    expect(statsJson.pipesBytes).toBeGreaterThanOrEqual(totalTarget);

    // ?once=1 after close streams full 52MB from R2
    const archivedOnce = await request.get(`${BASE_URL}/pipe/${bigPipeId}?once=1`);
    expect(archivedOnce.status()).toBe(200);
    expect((await archivedOnce.body()).byteLength).toBe(totalTarget);

    // Cleanup
    await request.delete(`${BASE_URL}/api/admin/pipes/${emptyId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    await request.delete(`${BASE_URL}/api/admin/pipes/${bigPipeId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });

  test('console UI supports Text/Binary(Hex) send & receive and enforces anon pipe quota', async ({
    page,
    request,
  }) => {
    // Enable anonPipe with 500 bytes quota
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: {
        anonPipe: { enabled: true, limitBytes: 500, resetUsage: true, durationMinutes: 0 },
      },
    });

    const pipeName = `ui-pipe-${Date.now()}`;
    await page.goto(BASE_URL);
    await expect(page.getByTestId('anon-pipe-card')).toBeVisible();
    await page.getByTestId('anon-pipe-name-input').fill(pipeName);
    await page.getByTestId('anon-pipe-submit').click();

    await expect(page.getByTestId('pipe-console')).toBeVisible();

    // Send UTF-8 text via Console
    await page.getByTestId('pipe-write-input').fill('HelloPipe');
    await page.getByTestId('pipe-send-button').click();
    await expect(page.getByTestId('pipe-read-output')).toContainText('HelloPipe');

    // Switch to Binary (Hex) mode and send hex bytes
    await page.getByTestId('pipe-mode-switch').click();
    await expect(page.getByTestId('pipe-read-output')).toContainText('48 65 6c 6c 6f 50 69 70');
    await page.getByTestId('pipe-write-input').fill('de ad be ef');
    await page.getByTestId('pipe-send-button').click();
    await expect(page.getByTestId('pipe-read-output')).toContainText('de ad be ef');

    // Exceed 500-byte anon pipe quota via PUT -> 403 and auto-disables anonPipe
    const overRes = await putPipeChunk(pipeName, Buffer.alloc(600, 88));
    expect(overRes.status).toBe(403);

    const pubCfg = await (await request.get(`${BASE_URL}/api/public/config`)).json();
    expect(pubCfg.anonPipe.enabled).toBe(false);

    await request.delete(`${BASE_URL}/api/admin/pipes/${pipeName}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });
});
