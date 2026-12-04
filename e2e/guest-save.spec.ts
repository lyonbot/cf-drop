import { expect, test, type APIRequestContext } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';
const ADMIN_HEADERS = { 'X-Password': ADMIN_PASSWORD };

async function createLive(
  request: APIRequestContext,
  filename: string,
  text: string,
  editorType: 'markdown' | 'excalidraw'
) {
  const up = await (
    await request.post(`${BASE_URL}/api/upload/text`, {
      headers: ADMIN_HEADERS,
      data: { filename, text, isPublic: true },
    })
  ).json();
  const rec = await (
    await request.get(`${BASE_URL}/api/admin/records?q=${up.slug}`, { headers: ADMIN_HEADERS })
  ).json();
  const fileItemId = rec.items.find((r: { id: string }) => r.id === up.recordId).files[0].id;
  const live = await (
    await request.post(`${BASE_URL}/api/admin/live`, {
      headers: ADMIN_HEADERS,
      data: { fileItemId, editorType },
    })
  ).json();
  return { slug: up.slug as string, liveId: live.liveId as string };
}

const raw = async (request: APIRequestContext, slug: string) =>
  (await request.get(`${BASE_URL}/f/${slug}?raw=1`)).text();

test.describe('Guest save (key in sessionStorage) and admin lock-out', () => {
  test('guest saves repeatedly with Ctrl+S; an admin save revokes the key', async ({
    browser,
    request,
  }) => {
    const { slug, liveId } = await createLive(
      request,
      `gs-${Date.now()}.md`,
      'base',
      'markdown'
    );

    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guest = await guestCtx.newPage();
    await guest.goto(`${BASE_URL}/live/${liveId}`);
    const guestEditor = guest.locator('[data-testid="md-editor-pane"] .cm-content');
    await expect(guestEditor).toContainText('base', { timeout: 20_000 });

    // 1st save: server issues a key which the page keeps in sessionStorage
    await guestEditor.click();
    await guest.keyboard.press('ControlOrMeta+End');
    await guest.keyboard.type(' one');
    await guest.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => raw(request, slug)).toBe('base one');
    const keyName = `cf-drop:live-save-key:${liveId}`;
    await expect
      .poll(() => guest.evaluate((k) => sessionStorage.getItem(k), keyName))
      .toBeTruthy();
    const key = await guest.evaluate((k) => sessionStorage.getItem(k), keyName);

    // 2nd save reuses the same key and overwrites the file again
    await guest.keyboard.type(' two');
    await guest.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => raw(request, slug)).toBe('base one two');
    expect(await guest.evaluate((k) => sessionStorage.getItem(k), keyName)).toBe(key);

    // Admin edits and saves -> keys dropped, file locked for guests
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const admin = await adminCtx.newPage();
    await admin.goto(BASE_URL);
    await admin.getByTestId('welcome-login-button').click();
    await admin.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await admin.getByTestId('login-submit-button').click();
    await expect(admin.getByTestId('admin-dashboard')).toBeVisible();
    await admin.goto(`${BASE_URL}/live/${liveId}`);
    const adminEditor = admin.locator('[data-testid="md-editor-pane"] .cm-content');
    await expect(adminEditor).toContainText('base one two', { timeout: 20_000 });
    await adminEditor.click();
    await admin.keyboard.press('ControlOrMeta+End');
    await admin.keyboard.type(' admin');
    await admin.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => raw(request, slug)).toBe('base one two admin');

    // Guest can no longer overwrite
    await guestEditor.click();
    await guest.keyboard.press('ControlOrMeta+End');
    await guest.keyboard.type(' late');
    await guest.keyboard.press('ControlOrMeta+s');
    await expect
      .poll(() => guest.evaluate((k) => sessionStorage.getItem(k), keyName), { timeout: 10_000 })
      .toBeNull();
    await expect(guest.getByTestId('live-save-button')).toBeDisabled();
    await expect(guest.getByTestId('live-save-button')).toHaveAttribute(
      'title',
      /无法再保存/
    );
    expect(await raw(request, slug)).toBe('base one two admin');

    await guestCtx.close();
    await adminCtx.close();
  });

  test('Ctrl+S saves an Excalidraw board for a guest', async ({ browser, request }) => {
    const { slug, liveId } = await createLive(
      request,
      `gb-${Date.now()}.excalidraw`,
      '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}',
      'excalidraw'
    );
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guest = await ctx.newPage();
    await guest.goto(`${BASE_URL}/live/${liveId}`);
    await expect(guest.getByTestId('excalidraw-container')).toBeVisible({ timeout: 20_000 });
    await guest.locator('canvas.interactive').click({ position: { x: 20, y: 400 } });
    await guest.keyboard.press('r');
    await guest.mouse.move(500, 300);
    await guest.mouse.down();
    await guest.mouse.move(700, 420, { steps: 6 });
    await guest.mouse.up();
    await guest.keyboard.press('ControlOrMeta+s');
    await expect
      .poll(async () => JSON.parse(await raw(request, slug)).elements.length)
      .toBe(1);
    await ctx.close();
  });
});
