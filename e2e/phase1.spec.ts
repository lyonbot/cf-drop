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

function wranglerR2Put(key: string, content: string, contentType: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cf-drop-e2e-'));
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

test.describe('Phase 1 Acceptance', () => {
  test('unauthenticated /api/admin/* returns 401 and public config leaks no private details', async ({
    request,
  }) => {
    const pingRes = await request.get(`${BASE_URL}/api/admin/ping`);
    expect(pingRes.status()).toBe(401);

    const settingsRes = await request.get(`${BASE_URL}/api/admin/settings`);
    expect(settingsRes.status()).toBe(401);

    const statsRes = await request.get(`${BASE_URL}/api/admin/stats`);
    expect(statsRes.status()).toBe(401);

    const pubRes = await request.get(`${BASE_URL}/api/public/config`);
    expect(pubRes.status()).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson).toEqual({
      authenticated: false,
      anonUpload: {
        enabled: expect.any(Boolean),
        canSubmit: expect.any(Boolean),
      },
      anonPipe: {
        enabled: expect.any(Boolean),
        canCreate: expect.any(Boolean),
      },
    });
  });

  test('Bearer and X-Password API auth work and Cookie login/logout persists', async ({
    page,
    context,
    request,
  }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // X-Password & Bearer
    const xpwRes = await request.get(`${BASE_URL}/api/admin/ping`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    expect(xpwRes.status()).toBe(200);

    const bearerRes = await request.get(`${BASE_URL}/api/admin/ping`, {
      headers: { Authorization: `Bearer ${ADMIN_PASSWORD}` },
    });
    expect(bearerRes.status()).toBe(200);

    // UI Cookie Login
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(BASE_URL);
    await page.getByTestId('welcome-login-button').click();
    await expect(page.getByTestId('responsive-modal-dialog')).toBeVisible();
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();

    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) => c.name === 'cf_drop_session');
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.path).toBe('/api');

    // Persists across reload
    await page.reload();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    // Logout clears cookie
    await page.getByTestId('logout-button').click();
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    const afterLogoutCookies = await context.cookies();
    expect(afterLogoutCookies.find((c) => c.name === 'cf_drop_session')).toBeFalsy();
    expect(consoleErrors).toEqual([]);
  });

  test('XSS isolation prevents /f/:slug/evil.html from calling /api/admin/* via cookie', async ({
    page,
    request,
  }) => {
    const slug = 'xssprobe1';
    const recId = 'rec_xss_probe_1';
    const fileId = 'file_xss_probe_1';
    const r2Key = `test/${recId}/evil.html`;
    const now = Date.now();

    const maliciousHtml = `<!doctype html>
<html>
<body>
<div id="result">pending</div>
<script>
  (async () => {
    try {
      const r = await fetch('/api/admin/settings', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'cf-drop'
        },
        body: JSON.stringify({ anonUpload: { enabled: true } })
      });
      document.getElementById('result').textContent = 'status:' + r.status;
    } catch (e) {
      document.getElementById('result').textContent = 'blocked:' + String(e);
    }
  })();
</script>
</body>
</html>`;

    wranglerR2Put(r2Key, maliciousHtml, 'text/html; charset=utf-8');
    wranglerD1(
      `INSERT OR REPLACE INTO upload_records (id, slug, user_id, note, total_size, is_public, status, is_anon, anon_epoch, created_at, updated_at) VALUES ('${recId}', '${slug}', 'admin', 'xss test', ${Buffer.byteLength(maliciousHtml)}, 1, 'active', 0, 0, ${now}, ${now});`
    );
    wranglerD1(
      `INSERT OR REPLACE INTO file_items (id, record_id, user_id, kind, relative_path, r2_key, mime_type, size_bytes, upload_status, r2_upload_id, expires_at, created_at, updated_at) VALUES ('${fileId}', '${recId}', 'admin', 'file', 'evil.html', '${r2Key}', 'text/html; charset=utf-8', ${Buffer.byteLength(maliciousHtml)}, 'completed', NULL, NULL, ${now}, ${now});`
    );

    // Ensure anonUpload is initially false
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { anonUpload: { enabled: false }, anonPipe: { enabled: false } },
    });

    // Log in as Admin in browser context
    await page.goto(BASE_URL);
    await page.getByTestId('welcome-login-button').click();
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    // Navigate to malicious HTML served under /f/:slug/evil.html
    const resp = await page.goto(`${BASE_URL}/f/${slug}/evil.html`);
    expect(resp?.headers()['x-content-type-options']).toBe('nosniff');
    expect(resp?.headers()['content-security-policy']).toContain('sandbox');
    expect(resp?.headers()['content-security-policy']).not.toContain('allow-same-origin');

    await expect(page.locator('#result')).not.toHaveText('pending');
    const text = await page.locator('#result').textContent();
    expect(text).not.toBe('status:200');

    // Confirm admin setting was NOT modified
    const check = await request.get(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    const settingsJson = await check.json();
    expect(settingsJson.anonUpload.enabled).toBe(false);

    // Clean up test rows
    wranglerD1(`DELETE FROM upload_records WHERE id = '${recId}';`);
  });

  test('responsive AppShell (Sidebar vs Sheet) and ResponsiveModal (Dialog vs Bottom Drawer)', async ({
    page,
  }) => {
    // Anonymous Desktop: clean header login opens Dialog
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(BASE_URL);
    await expect(page.getByTestId('desktop-sidebar')).toHaveCount(0);
    await page.getByTestId('welcome-login-button').click();
    await expect(page.getByTestId('responsive-modal-dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    // Anonymous Mobile: header login opens Bottom Drawer without overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('mobile-login-button').click();
    await expect(page.getByTestId('responsive-modal-drawer')).toBeVisible();

    const anonOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(anonOverflow).toBe(false);

    // Log in as Admin and verify responsive Sidebar (Desktop) vs Sheet (Mobile)
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit-button').click();
    await expect(page.getByTestId('admin-dashboard')).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('desktop-sidebar')).toBeVisible();
    await expect(page.getByTestId('mobile-topbar')).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('desktop-sidebar')).toBeHidden();
    await expect(page.getByTestId('mobile-topbar')).toBeVisible();

    await page.getByTestId('mobile-menu-trigger').click();
    await expect(page.getByTestId('mobile-sheet-nav')).toBeVisible();
    await page.keyboard.press('Escape');

    // Check no horizontal overflow on mobile
    const adminOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(adminOverflow).toBe(false);
  });

  test('welcome page dynamically toggles anon Drop and anon Pipe cards', async ({
    page,
    request,
  }) => {
    // Turn both OFF
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { anonUpload: { enabled: false }, anonPipe: { enabled: false } },
    });

    await page.goto(BASE_URL);
    await expect(page.getByTestId('private-instance-card')).toBeVisible();
    await expect(page.getByTestId('anon-drop-card')).toHaveCount(0);
    await expect(page.getByTestId('anon-pipe-card')).toHaveCount(0);

    // Turn both ON
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: {
        anonUpload: { enabled: true, limitBytes: 50 * 1024 * 1024, resetUsage: true, durationMinutes: 0 },
        anonPipe: { enabled: true, limitBytes: 50 * 1024 * 1024, resetUsage: true, durationMinutes: 0 },
      },
    });

    await page.reload();
    await expect(page.getByTestId('anon-drop-card')).toBeVisible();
    await expect(page.getByTestId('anon-pipe-card')).toBeVisible();

    // Reset back to OFF
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { anonUpload: { enabled: false }, anonPipe: { enabled: false } },
    });
  });

  test('Workbox Service Worker intercepts /api/share_target/ POST into IndexedDB and redirects to /?share=1', async ({
    page,
  }) => {
    await page.goto(BASE_URL);

    // Wait until Workbox SW is registered and controlling the page
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller && reg.active) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
            once: true,
          });
        });
      }
    });

    // Submit real multipart/form-data POST form to /api/share_target/
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/api/share_target/';
      form.enctype = 'multipart/form-data';

      const titleInput = document.createElement('input');
      titleInput.name = 'title';
      titleInput.value = 'Shared Note Title';
      form.appendChild(titleInput);

      const textInput = document.createElement('input');
      textInput.name = 'text';
      textInput.value = 'Hello from PWA Share Target';
      form.appendChild(textInput);

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.name = 'files';
      const dt = new DataTransfer();
      dt.items.add(new File(['shared file body'], 'shared.txt', { type: 'text/plain' }));
      fileInput.files = dt.files;
      form.appendChild(fileInput);

      document.body.appendChild(form);
      form.submit();
    });

    await expect(page.getByTestId('pending-share-banner')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('pending-share-text')).toContainText('Shared Note Title');
    await expect(page.getByTestId('pending-share-text')).toContainText(
      'Hello from PWA Share Target'
    );
    await expect(page.getByTestId('pending-share-files')).toContainText('shared.txt');
  });
});
