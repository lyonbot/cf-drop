import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

function wranglerR2Put(key: string, content: string, contentType = 'text/plain; charset=utf-8') {
  const dir = mkdtempSync(path.join(tmpdir(), 'cf-drop-p5-'));
  const filePath = path.join(dir, 'payload');
  writeFileSync(filePath, content, 'utf-8');
  try {
    execFileSync(
      'pnpm',
      [
        'exec',
        'wrangler',
        'r2',
        'object',
        'put',
        `cf-drop/${key}`,
        '--local',
        '--file',
        filePath,
        '--content-type',
        contentType,
      ],
      { cwd: process.cwd(), stdio: 'pipe' }
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.describe('Phase 5 Acceptance (Legacy Migration & R2 Reconciliation)', () => {
  test('idempotently migrates legacy upload_record rows without copying R2 objects, and reconciles R2 orphans', async ({
    page,
    request,
  }) => {
    const legacyKey1 = `legacy/file-${Date.now()}.txt`;
    const legacyKey2a = `legacy/site-${Date.now()}/index.html`;
    const legacyKey2b = `legacy/site-${Date.now()}/app.js`;
    const orphanKey = `orphans/unreferenced-${Date.now()}.bin`;

    const file1Text = 'Hello from legacy single file!';
    const indexHtml = '<html><body><h1>Legacy Site</h1></body></html>';
    const appJs = 'console.log("legacy js");';

    wranglerR2Put(legacyKey1, file1Text);
    wranglerR2Put(legacyKey2a, indexHtml, 'text/html');
    wranglerR2Put(legacyKey2b, appJs, 'application/javascript');
    wranglerR2Put(orphanKey, 'orphan-bytes-12345');

    const slugSingle = `leg1${Date.now().toString().slice(-5)}`;
    const slugMulti = `leg2${Date.now().toString().slice(-5)}`;
    const slugText = `leg3${Date.now().toString().slice(-5)}`;

    wranglerD1(`
      CREATE TABLE IF NOT EXISTS upload_record (
        id INTEGER PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        uploader TEXT NOT NULL,
        ctime TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        size INTEGER DEFAULT 0,
        files TEXT DEFAULT '',
        message TEXT DEFAULT ''
      );
      DELETE FROM upload_record;
    `);

    const files1Json = JSON.stringify([
      { name: 'legacy-note.txt', size: Buffer.byteLength(file1Text), path: legacyKey1 },
    ]).replace(/'/g, "''");

    const files2Json = JSON.stringify([
      { name: 'index.html', size: Buffer.byteLength(indexHtml), path: legacyKey2a },
      { name: 'app.js', size: Buffer.byteLength(appJs), path: legacyKey2b },
    ]).replace(/'/g, "''");

    wranglerD1(`
      INSERT INTO upload_record (slug, uploader, size, files, message) VALUES
        ('${slugSingle}', 'admin', ${Buffer.byteLength(file1Text)}, '${files1Json}', 'legacy single'),
        ('${slugMulti}', 'anon', ${Buffer.byteLength(indexHtml) + Buffer.byteLength(appJs)}, '${files2Json}', 'legacy multi'),
        ('${slugText}', 'admin', 19, '[]', '# Legacy Text Note');
    `);

    // Login and open Admin Settings
    await page.goto(BASE_URL);
    await page.getByTestId('welcome-login-button').click();
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    await page.goto(`${BASE_URL}/admin/settings`);
    await expect(page.getByTestId('legacy-migration-card')).toBeVisible();

    // First migration run -> migrates all 3 records
    await page.getByTestId('run-legacy-migration').click();
    await expect(page.getByTestId('legacy-migration-result')).toContainText('新增迁移：3 条记录');
    await expect(page.getByTestId('legacy-migration-result')).toContainText('幂等跳过：0 条');

    // Second migration run -> idempotently skips all 3 records
    await page.getByTestId('run-legacy-migration').click();
    await expect(page.getByTestId('legacy-migration-result')).toContainText('新增迁移：0 条记录');
    await expect(page.getByTestId('legacy-migration-result')).toContainText('幂等跳过：3 条');

    // Verify migrated routes serve directly from existing R2 keys without copying
    expect(await (await request.get(`${BASE_URL}/f/${slugSingle}`)).text()).toBe(file1Text);
    expect(await (await request.get(`${BASE_URL}/f/${slugMulti}/app.js`)).text()).toBe(appJs);
    expect(await (await request.get(`${BASE_URL}/f/${slugText}?raw=1`)).text()).toBe(
      '# Legacy Text Note'
    );

    // Run R2 Reconciliation Scan -> detects orphanKey
    await page.getByTestId('scan-r2-reconcile').click();
    await expect(page.getByTestId('r2-reconcile-report')).toContainText(orphanKey);

    // Confirm Cleanup -> deletes orphanKey and second scan reports 0 orphans
    await page.getByTestId('cleanup-r2-orphans').click();
    await page.getByTestId('confirm-cleanup-orphans').click();
    await expect(page.getByTestId('r2-reconcile-report')).toContainText(
      '账本完全一致，未发现无主孤儿对象'
    );

    // Clean up migrated test records and legacy table
    const listJson = await (
      await request.get(`${BASE_URL}/api/admin/records?q=leg`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    const legIds = listJson.items
      .filter((r: { slug: string }) => [slugSingle, slugMulti, slugText].includes(r.slug))
      .map((r: { id: string }) => r.id);
    if (legIds.length > 0) {
      await request.post(`${BASE_URL}/api/admin/records/batch-delete`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { ids: legIds },
      });
    }
    wranglerD1('DROP TABLE IF EXISTS upload_record;');
  });
});
