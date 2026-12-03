import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

function wranglerD1(sql: string) {
  execFileSync(
    'pnpm',
    ['exec', 'wrangler', 'd1', 'execute', 'cf-drop', '--local', '--command', sql],
    { cwd: process.cwd(), stdio: 'pipe' }
  );
}

async function loginAsAdmin(page: import('@playwright/test').Page) {
  await page.goto(BASE_URL);
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await expect(page.getByTestId('admin-dashboard')).toBeVisible();
}

test.describe('Phase 2 Acceptance (Drop Module)', () => {
  test('uploads >50MB file via 10MB chunks, verifies integrity, Range 206/416, and deletes cleanly', async ({
    page,
    request,
  }) => {
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'cf-drop-52mb-'));
    const bigFilePath = path.join(tmpDir, 'large-52mb.bin');
    const totalSize = 52 * 1024 * 1024;
    const buf = Buffer.alloc(totalSize);
    // Write recognizable markers at 0 and 10MB boundary
    Buffer.from('START-MARKER-0').copy(buf, 0);
    Buffer.from('BOUNDARY-10MB').copy(buf, 10 * 1024 * 1024);
    Buffer.from('END-MARKER-52MB').copy(buf, totalSize - 15);
    writeFileSync(bigFilePath, buf);

    try {
      await loginAsAdmin(page);
      await page.getByTestId('file-input').setInputFiles(bigFilePath);
      await page.getByTestId('drop-note-input').fill('52MB streaming test');
      await page.getByTestId('submit-upload-button').click();

      await expect(page.getByTestId('upload-result-card')).toBeVisible({ timeout: 45_000 });
      const slugText = (await page.getByTestId('upload-result-slug').textContent())?.trim() ?? '';
      const slug = slugText.replace('/f/', '');
      expect(slug.length).toBeGreaterThan(0);

      // Verify HEAD / Range 206 / Invalid Range 416
      const headRes = await request.head(`${BASE_URL}/f/${slug}`);
      expect(headRes.status()).toBe(200);
      expect(headRes.headers()['content-length']).toBe(String(totalSize));

      const rangeRes = await request.get(`${BASE_URL}/f/${slug}`, {
        headers: { Range: `bytes=${10 * 1024 * 1024}-${10 * 1024 * 1024 + 12}` },
      });
      expect(rangeRes.status()).toBe(206);
      expect(rangeRes.headers()['content-range']).toBe(
        `bytes ${10 * 1024 * 1024}-${10 * 1024 * 1024 + 12}/${totalSize}`
      );
      expect((await rangeRes.body()).toString('utf-8')).toBe('BOUNDARY-10MB');

      const badRangeRes = await request.get(`${BASE_URL}/f/${slug}`, {
        headers: { Range: `bytes=${totalSize + 100}-` },
      });
      expect(badRangeRes.status()).toBe(416);

      // Clean up record via Admin API
      const listRes = await request.get(`${BASE_URL}/api/admin/records?q=${slug}`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      });
      const listJson = await listRes.json();
      expect(listJson.items.length).toBe(1);
      const delRes = await request.delete(`${BASE_URL}/api/admin/records/${listJson.items[0].id}`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      });
      expect(delRes.status()).toBe(200);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('abort cleans up pending upload and cleanup sweeps expired uploading records', async ({
    request,
  }) => {
    // Enable anonUpload so we also verify reservedBytes release on abort & expiration
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { anonUpload: { enabled: true, limitBytes: 1024 * 1024, resetUsage: true, durationMinutes: 0 } },
    });

    // 1. Mid-upload abort
    const init1 = await request.post(`${BASE_URL}/api/upload/init`, {
      data: { files: [{ relativePath: 'aborted.bin', sizeBytes: 5000 }] },
    });
    expect(init1.status()).toBe(200);
    const d1 = await init1.json();

    const abortRes = await request.post(`${BASE_URL}/api/upload/abort`, {
      data: { recordId: d1.recordId, uploadToken: d1.uploadToken },
    });
    expect(abortRes.status()).toBe(200);

    let settingsCheck = await (
      await request.get(`${BASE_URL}/api/admin/settings`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    expect(settingsCheck.anonUpload.reservedBytes).toBe(0);

    // 2. Expired pending upload cleaned by POST /api/admin/cleanup
    const init2 = await request.post(`${BASE_URL}/api/upload/init`, {
      data: { files: [{ relativePath: 'stale.bin', sizeBytes: 8000 }] },
    });
    expect(init2.status()).toBe(200);
    const d2 = await init2.json();

    wranglerD1(`UPDATE file_items SET expires_at = 1 WHERE record_id = '${d2.recordId}';`);

    const cleanupRes = await request.post(`${BASE_URL}/api/admin/cleanup`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    expect(cleanupRes.status()).toBe(200);
    const cleanupJson = await cleanupRes.json();
    expect(cleanupJson.staleRecordsDeleted).toBeGreaterThanOrEqual(1);
    expect(cleanupJson.releasedAnonBytes).toBeGreaterThanOrEqual(8000);

    settingsCheck = await (
      await request.get(`${BASE_URL}/api/admin/settings`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    expect(settingsCheck.anonUpload.reservedBytes).toBe(0);

    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { anonUpload: { enabled: false } },
    });
  });

  test('renders Markdown for browsers and returns raw text for ?raw=1 and CLI UA', async ({
    page,
    request,
  }) => {
    await loginAsAdmin(page);
    await page.getByTestId('tab-text').click();
    await page.getByTestId('text-filename-input').fill('guide.md');
    await page
      .getByTestId('text-body-input')
      .fill('# CF-Drop Guide\n\n| ColA | ColB |\n|---|---|\n| foo | bar |');
    await page.getByTestId('submit-upload-button').click();

    await expect(page.getByTestId('upload-result-card')).toBeVisible();
    const slug = ((await page.getByTestId('upload-result-slug').textContent()) ?? '').replace(
      '/f/',
      ''
    );

    // Browser renders HTML Markdown
    await page.goto(`${BASE_URL}/f/${slug}`);
    await expect(page.locator('h1')).toHaveText('CF-Drop Guide');
    await expect(page.locator('table td').first()).toHaveText('foo');

    // ?raw=1 returns original Markdown
    const rawRes = await request.get(`${BASE_URL}/f/${slug}?raw=1`);
    expect(rawRes.status()).toBe(200);
    expect(rawRes.headers()['content-type']).toContain('text/markdown');
    expect(await rawRes.text()).toContain('# CF-Drop Guide');

    // Non-browser UA returns original Markdown
    const curlRes = await request.get(`${BASE_URL}/f/${slug}`, {
      headers: { 'User-Agent': 'curl/8.5.0' },
    });
    expect(curlRes.status()).toBe(200);
    expect(curlRes.headers()['content-type']).toContain('text/markdown');
    expect(await curlRes.text()).toContain('# CF-Drop Guide');
  });

  test('serves multi-file static site with 302 trailing slash, relative assets, traversal defense, and ZIP mode', async ({
    page,
    request,
  }) => {
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'cf-drop-site-'));
    const indexHtmlPath = path.join(tmpDir, 'index.html');
    const styleCssPath = path.join(tmpDir, 'style.css');
    const appJsPath = path.join(tmpDir, 'app.js');

    writeFileSync(
      indexHtmlPath,
      `<!doctype html><html><head><link rel="stylesheet" href="assets/style.css"></head><body><h1 id="title">Static Site</h1><script src="assets/app.js"></script></body></html>`
    );
    writeFileSync(styleCssPath, `#title { color: rgb(22, 163, 74); }`);
    writeFileSync(appJsPath, `document.getElementById('title').dataset.loaded = 'yes';`);

    try {
      await loginAsAdmin(page);

      // Upload multi-file static site via API init+part+complete with nested assets/ paths
      // and test UI ZIP packing mode right after!
      const initRes = await request.post(`${BASE_URL}/api/upload/init`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: {
          note: 'static site test',
          files: [
            { relativePath: 'index.html', sizeBytes: Buffer.byteLength(await (await import('node:fs/promises')).readFile(indexHtmlPath)) },
            { relativePath: 'assets/style.css', sizeBytes: Buffer.byteLength(await (await import('node:fs/promises')).readFile(styleCssPath)) },
            { relativePath: 'assets/app.js', sizeBytes: Buffer.byteLength(await (await import('node:fs/promises')).readFile(appJsPath)) },
          ],
        },
      });
      const initData = await initRes.json();
      const contents: Record<string, string> = {
        'index.html': `<!doctype html><html><head><link rel="stylesheet" href="assets/style.css"></head><body><h1 id="title">Static Site</h1><script src="assets/app.js"></script></body></html>`,
        'assets/style.css': `#title { color: rgb(22, 163, 74); }`,
        'assets/app.js': `document.getElementById('title').dataset.loaded = 'yes';`,
      };
      const completed = [];
      for (const f of initData.files) {
        const partRes = await request.put(
          `${BASE_URL}/api/upload/part?recordId=${initData.recordId}&fileId=${f.fileId}&partNumber=1`,
          {
            headers: {
              'X-Password': ADMIN_PASSWORD,
              'Content-Type': 'application/octet-stream',
            },
            data: Buffer.from(contents[f.relativePath]),
          }
        );
        const partJson = await partRes.json();
        completed.push({ fileId: f.fileId, parts: [partJson] });
      }
      await request.post(`${BASE_URL}/api/upload/complete`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { recordId: initData.recordId, files: completed },
      });

      const slug = initData.slug;

      // Verify 302 redirect on missing trailing slash
      const redirectRes = await request.get(`${BASE_URL}/f/${slug}`, { maxRedirects: 0 });
      expect(redirectRes.status()).toBe(302);
      expect(redirectRes.headers()['location']).toBe(`/f/${slug}/`);

      // Verify static site loads relative CSS and JS in browser
      await page.goto(`${BASE_URL}/f/${slug}`);
      await expect(page).toHaveURL(`${BASE_URL}/f/${slug}/`);
      await expect(page.locator('#title')).toHaveAttribute('data-loaded', 'yes');
      const color = await page.locator('#title').evaluate((el) => getComputedStyle(el).color);
      expect(color).toBe('rgb(22, 163, 74)');

      // Verify raw HTTP path traversal blocked with 400 on the wire (bypassing WHATWG URL client normalization)
      const rawStatus = (rawPath: string) =>
        new Promise<number>((resolve, reject) => {
          import('node:http').then(({ default: http }) => {
            const req = http.request(
              { host: '127.0.0.1', port: 8787, path: rawPath, method: 'GET' },
              (res) => {
                res.resume();
                resolve(res.statusCode ?? 0);
              }
            );
            req.on('error', reject);
            req.end();
          });
        });

      expect([400, 403, 404]).toContain(await rawStatus(`/f/${slug}/../secret`));
      expect(await rawStatus(`/f/${slug}/..%2fsecret`)).toBe(400);
      expect(await rawStatus(`/f/${slug}/%2e%2e%2fsecret`)).toBe(400);
      expect(await rawStatus(`/f/${slug}/..%5csecret`)).toBe(400);

      // Verify UI client-side ZIP mode
      await page.goto(`${BASE_URL}/admin`);
      await page.getByTestId('file-input').setInputFiles([styleCssPath, appJsPath]);
      await page.getByTestId('mode-zip').click();
      await page.getByTestId('submit-upload-button').click();
      await expect(page.getByTestId('upload-result-card')).toBeVisible();
      const zipSlug = ((await page.getByTestId('upload-result-slug').textContent()) ?? '').replace(
        '/f/',
        ''
      );
      const zipRes = await request.get(`${BASE_URL}/f/${zipSlug}`);
      expect(zipRes.status()).toBe(200);
      const zipBuf = await zipRes.body();
      expect(zipBuf.subarray(0, 2).toString('utf-8')).toBe('PK');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enforces concurrent anonymous quota strictly via Reserve-Commit and auto-disables on exhaustion', async ({
    request,
  }) => {
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: {
        anonUpload: { enabled: true, limitBytes: 1000, resetUsage: true, durationMinutes: 0 },
      },
    });

    // Fire 4 concurrent 400-byte reservations against 1000-byte cap -> at most 2 can succeed
    const responses = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        request.post(`${BASE_URL}/api/upload/init`, {
          data: { files: [{ relativePath: `c-${i}.txt`, sizeBytes: 400 }] },
        })
      )
    );

    const okStatuses = responses.filter((r) => r.status() === 200);
    const failStatuses = responses.filter((r) => r.status() === 403);
    expect(okStatuses.length).toBeLessThanOrEqual(2);
    expect(okStatuses.length + failStatuses.length).toBe(4);

    // Complete the successful uploads
    for (const okRes of okStatuses) {
      const initJson = await okRes.json();
      const f = initJson.files[0];
      const part = await (
        await request.put(
          `${BASE_URL}/api/upload/part?recordId=${initJson.recordId}&fileId=${f.fileId}&partNumber=1`,
          {
            headers: {
              'X-Upload-Token': initJson.uploadToken,
              'Content-Type': 'application/octet-stream',
            },
            data: Buffer.alloc(400, 65),
          }
        )
      ).json();
      await request.post(`${BASE_URL}/api/upload/complete`, {
        data: {
          recordId: initJson.recordId,
          uploadToken: initJson.uploadToken,
          files: [{ fileId: f.fileId, parts: [part] }],
        },
      });
    }

    // Consume remaining quota to hit 1000 bytes
    const remRes = await request.post(`${BASE_URL}/api/upload/text`, {
      data: { text: 'x'.repeat(1000 - okStatuses.length * 400), filename: 'fill.txt' },
    });
    expect(remRes.status()).toBe(200);

    // Verify anonUpload auto-disabled
    const pubCfg = await (await request.get(`${BASE_URL}/api/public/config`)).json();
    expect(pubCfg.anonUpload.enabled).toBe(false);
    expect(pubCfg.anonUpload.canSubmit).toBe(false);
  });

  test('admin manages drops: search, visibility toggle, batch tarball download, stats, and cascade delete', async ({
    page,
    request,
  }) => {
    await loginAsAdmin(page);
    await page.goto(`${BASE_URL}/admin/drops`);
    await expect(page.getByTestId('admin-drops-page')).toBeVisible();

    // Ensure at least one record exists and test toggle private + search
    const textRes = await request.post(`${BASE_URL}/api/upload/text`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { text: 'private secret doc', filename: 'secret.txt', note: 'findme-alpha' },
    });
    const textJson = await textRes.json();

    await page.getByTestId('drops-search-input').fill('findme-alpha');
    await expect(page.getByTestId(`record-row-${textJson.slug}`)).toBeVisible();
    await expect(page.getByTestId(`record-row-${textJson.slug}`)).toContainText('secret.txt');
    await expect(page.getByTestId('drop-preview-pane')).toContainText('private secret doc');

    // Toggle private
    await page.getByTestId(`toggle-public-${textJson.slug}`).click();
    await expect
      .poll(async () => {
        const guestResp = await request.get(`${BASE_URL}/f/${textJson.slug}`);
        return guestResp.status();
      })
      .toBe(403);

    // Clear search, wait for full list refresh including the newly created record, then select all -> browser tarball -> batch delete
    await page.getByTestId('drops-search-input').fill('');
    await page.getByRole('button', { name: '刷新' }).click();
    await expect(page.getByTestId(`record-row-${textJson.slug}`)).toBeVisible();
    await expect(page.getByTestId('select-all-records')).toBeVisible();

    const listJson = await (
      await request.get(`${BASE_URL}/api/admin/records`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    const allIds = listJson.items.map((i: { id: string }) => i.id);
    expect(allIds.length).toBeGreaterThan(0);

    const tarRes = await request.get(
      `${BASE_URL}/api/admin/records/tarball?ids=${encodeURIComponent(allIds.join(','))}`,
      { headers: { 'X-Password': ADMIN_PASSWORD } }
    );
    expect(tarRes.status()).toBe(200);
    expect(tarRes.headers()['content-type']).toBe('application/x-tar');
    const tarBuf = await tarRes.body();
    expect(tarBuf.subarray(257, 262).toString('utf-8')).toBe('ustar');

    // Batch select -> browser cookie tarball download (must succeed without Missing X-Requested-With) -> batch delete
    await page.getByTestId('select-all-records').click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('batch-tarball-button').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.tar$/);
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const dlBytes = readFileSync(dlPath!);
    expect(dlBytes.subarray(257, 262).toString('utf-8')).toBe('ustar');

    await page.getByTestId('batch-delete-button').click();
    await page.getByTestId('confirm-batch-delete').click();

    await expect
      .poll(async () => {
        const stats = await (
          await request.get(`${BASE_URL}/api/admin/stats`, {
            headers: { 'X-Password': ADMIN_PASSWORD },
          })
        ).json();
        return stats.filesBytes;
      })
      .toBe(0);
  });
});
