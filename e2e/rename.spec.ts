import { expect, test, type APIRequestContext } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';
const ADMIN_HEADERS = { 'X-Password': ADMIN_PASSWORD };

async function fileNameOf(request: APIRequestContext, recordId: string, slug: string) {
  const rec = await (
    await request.get(`${BASE_URL}/api/admin/records?q=${slug}`, { headers: ADMIN_HEADERS })
  ).json();
  return rec.items.find((r: { id: string }) => r.id === recordId).files[0].relativePath as string;
}

async function adminLogin(page: import('@playwright/test').Page) {
  await page.goto(BASE_URL);
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await expect(page.getByTestId('admin-dashboard')).toBeVisible();
}

test.describe('Rename from the Live header', () => {
  test('admin renames a board created from the home quick entry', async ({ page, request }) => {
    await adminLogin(page);
    await page.getByTestId('new-board-excalidraw').click();
    await expect(page).toHaveURL(/\/live\/[^/]+$/);

    const title = page.getByTestId('live-filename');
    await expect(title).toContainText('.excalidraw');
    await title.click();
    const input = page.getByTestId('live-filename-input');
    await input.fill('架构草图.excalidraw');
    await input.press('Enter');
    await expect(title).toContainText('架构草图.excalidraw');

    // Extension changes are rejected and leave the name untouched
    await title.click();
    await page.getByTestId('live-filename-input').fill('x.md');
    await page.getByTestId('live-filename-input').press('Enter');
    await expect(title).toContainText('架构草图.excalidraw');

    const recs = await (
      await request.get(`${BASE_URL}/api/admin/records?q=excalidraw`, { headers: ADMIN_HEADERS })
    ).json();
    expect(
      recs.items.some((r: { files: Array<{ relativePath: string }> }) =>
        r.files.some((f) => f.relativePath === '架构草图.excalidraw')
      )
    ).toBe(true);
  });

  test('anonymous creator can rename with their key until an admin saves', async ({
    browser,
    request,
  }) => {
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: ADMIN_HEADERS,
      data: { anonUpload: { enabled: true, limitBytes: 1024 * 1024, resetUsage: true, durationMinutes: 0 } },
    });
    const anonUp = await (
      await request.post(`${BASE_URL}/api/upload/text`, {
        data: { filename: `anon-${Date.now()}.md`, text: 'anon base', isPublic: true },
      })
    ).json();
    await request.put(`${BASE_URL}/api/admin/settings`, {
      headers: ADMIN_HEADERS,
      data: { anonUpload: { enabled: false } },
    });
    const rec = await (
      await request.get(`${BASE_URL}/api/admin/records?q=${anonUp.slug}`, { headers: ADMIN_HEADERS })
    ).json();
    const fileItemId = rec.items.find((r: { id: string }) => r.id === anonUp.recordId).files[0].id;
    const live = await (
      await request.post(`${BASE_URL}/api/admin/live`, {
        headers: ADMIN_HEADERS,
        data: { fileItemId, editorType: 'markdown' },
      })
    ).json();

    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guest = await guestCtx.newPage();
    await guest.goto(`${BASE_URL}/live/${live.liveId}`);
    const editor = guest.locator('[data-testid="md-editor-pane"] .cm-content');
    await expect(editor).toContainText('anon base', { timeout: 20_000 });

    // No key yet: the title is plain text, not a rename button
    await expect(guest.getByTestId('live-filename')).not.toHaveAttribute('title', /点击重命名/);

    // First save issues the key -> rename becomes available
    await editor.click();
    await guest.keyboard.press('ControlOrMeta+s');
    await expect(guest.getByTestId('live-filename')).toHaveAttribute('title', /点击重命名/, {
      timeout: 10_000,
    });
    await guest.getByTestId('live-filename').click();
    await guest.getByTestId('live-filename-input').fill('my-notes.md');
    await guest.getByTestId('live-filename-input').press('Enter');
    await expect(guest.getByTestId('live-filename')).toContainText('my-notes.md');
    await expect
      .poll(() => fileNameOf(request, anonUp.recordId, anonUp.slug))
      .toBe('my-notes.md');

    // Admin saves -> key revoked -> guest can no longer rename
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const admin = await adminCtx.newPage();
    await adminLogin(admin);
    await admin.goto(`${BASE_URL}/live/${live.liveId}`);
    await expect(admin.locator('[data-testid="md-editor-pane"] .cm-content')).toContainText(
      'anon base',
      { timeout: 20_000 }
    );
    await admin.getByTestId('live-save-button').click();
    await expect(admin.getByTestId('live-save-status')).toContainText('已保存');

    await guest.locator('[data-testid="md-editor-pane"] .cm-content').click();
    await guest.keyboard.press('ControlOrMeta+s'); // denied -> clears key + locks
    await expect(guest.getByTestId('live-filename')).not.toHaveAttribute('title', /点击重命名/, {
      timeout: 10_000,
    });
    await guestCtx.close();
    await adminCtx.close();
  });
});
