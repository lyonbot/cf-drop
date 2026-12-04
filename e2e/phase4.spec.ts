import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

async function loginCookieContext(context: import('@playwright/test').BrowserContext) {
  const page = await context.newPage();
  await page.goto(BASE_URL);
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit-button').click();
  await expect(page.getByTestId('admin-dashboard')).toBeVisible();
  return page;
}

async function createTextFile(
  request: import('@playwright/test').APIRequestContext,
  filename: string,
  text: string
) {
  const res = await request.post(`${BASE_URL}/api/upload/text`, {
    headers: { 'X-Password': ADMIN_PASSWORD },
    data: { filename, text, isPublic: true },
  });
  expect(res.status()).toBe(200);
  const uploadJson = await res.json();

  const recRes = await request.get(`${BASE_URL}/api/admin/records?q=${uploadJson.slug}`, {
    headers: { 'X-Password': ADMIN_PASSWORD },
  });
  const recJson = await recRes.json();
  const record = recJson.items.find((r: { id: string }) => r.id === uploadJson.recordId);
  return {
    recordId: uploadJson.recordId as string,
    slug: uploadJson.slug as string,
    fileItemId: record.files[0].id as string,
  };
}

test.describe('Phase 4 Acceptance (Live Collaboration Module)', () => {
  test('enforces 1:1 active Live uniqueness (409), password gate, and private-record gate', async ({
    browser,
    request,
  }) => {
    const file = await createTextFile(request, 'gate-test.md', '# Initial');

    // Create first active Live with password
    const live1Res = await request.post(`${BASE_URL}/api/admin/live`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: {
        fileItemId: file.fileItemId,
        editorType: 'markdown',
        password: 'room-secret',
      },
    });
    expect(live1Res.status()).toBe(200);
    const { liveId } = await live1Res.json();

    // Second active Live on same FileItem -> 409
    const live2Res = await request.post(`${BASE_URL}/api/admin/live`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { fileItemId: file.fileItemId, editorType: 'markdown' },
    });
    expect(live2Res.status()).toBe(409);
    const live2Json = await live2Res.json();
    expect(live2Json.existingLiveId).toBe(liveId);

    // Guest sees Password Gate; wrong password rejected; right password enters
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`${BASE_URL}/live/${liveId}`);
    await expect(guestPage.getByTestId('live-gate-password')).toBeVisible();

    await guestPage.getByTestId('live-password-input').fill('wrong-pw');
    await guestPage.getByTestId('live-password-submit').click();
    await expect(guestPage.getByTestId('live-password-error')).toBeVisible();

    await guestPage.getByTestId('live-password-input').fill('room-secret');
    await guestPage.getByTestId('live-password-submit').click();
    await expect(guestPage.getByTestId('live-workspace')).toBeVisible();
    await expect(guestPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );
    await guestContext.close();

    // Private parent record blocks new guest with 403 gate
    await request.patch(`${BASE_URL}/api/admin/records/${file.recordId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { isPublic: false },
    });

    const guestContext2 = await browser.newContext();
    const guestPage2 = await guestContext2.newPage();
    await guestPage2.goto(`${BASE_URL}/live/${liveId}`);
    await expect(guestPage2.getByTestId('live-gate-private')).toBeVisible();
    await guestContext2.close();

    // Cleanup
    await request.post(`${BASE_URL}/api/admin/live/${liveId}/end`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    await request.delete(`${BASE_URL}/api/admin/records/${file.recordId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });

  test('Markdown Yjs + CM6 collaboration, manual Save to R2, chat backfill, kick 4001, end 4000 & mobile layout', async ({
    browser,
    request,
  }) => {
    const file = await createTextFile(request, 'collab.md', 'Initial line');
    const createLiveRes = await request.post(`${BASE_URL}/api/admin/live`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
      data: { fileItemId: file.fileItemId, editorType: 'markdown' },
    });
    const { liveId } = await createLiveRes.json();

    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    const adminPage = await loginCookieContext(adminCtx);
    await adminPage.goto(`${BASE_URL}/live/${liveId}`);
    await expect(adminPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );

    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`${BASE_URL}/live/${liveId}`);
    await expect(guestPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );

    // Guest edits nickname via presence popover
    await guestPage.getByTestId('live-presence-trigger').click();
    await guestPage.getByTestId('live-nickname-input').fill('AliceGuest');
    await guestPage.getByTestId('live-nickname-save').click();
    await guestPage.keyboard.press('Escape');

    await adminPage.getByTestId('live-presence-trigger').click();
    await expect(adminPage.getByTestId('live-member-list')).toContainText('AliceGuest');
    await adminPage.keyboard.press('Escape');

    // Concurrent Markdown edits converge on both clients
    await adminPage.locator('[data-testid="md-editor-pane"] .cm-content').click();
    await adminPage.keyboard.press('End');
    await adminPage.keyboard.type('\n# Admin Heading');

    await guestPage.locator('[data-testid="md-editor-pane"] .cm-content').click();
    await guestPage.keyboard.press('End');
    await guestPage.keyboard.type('\nGuest line');

    await expect(adminPage.getByTestId('md-preview-pane')).toContainText('Admin Heading');
    await expect(adminPage.getByTestId('md-preview-pane')).toContainText('Guest line');
    await expect(guestPage.getByTestId('md-preview-pane')).toContainText('Admin Heading');
    await expect(guestPage.getByTestId('md-preview-pane')).toContainText('Guest line');

    // Verify R2 has NOT been written yet during live collaboration
    const rawBeforeSave = await (await request.get(`${BASE_URL}/f/${file.slug}?raw=1`)).text();
    expect(rawBeforeSave).toBe('Initial line');

    // Admin clicks Save -> R2 & D1 size_bytes update
    await adminPage.getByTestId('live-save-button').click();
    await expect(adminPage.getByTestId('live-save-status')).toContainText('已保存');

    const rawAfterSave = await (await request.get(`${BASE_URL}/f/${file.slug}?raw=1`)).text();
    expect(rawAfterSave).toContain('Admin Heading');
    expect(rawAfterSave).toContain('Guest line');

    // Verify mobile layout on Guest page (390x844) -> Edit/Preview tabs & Chat Sheet
    await guestPage.setViewportSize({ width: 390, height: 844 });
    await expect(guestPage.getByTestId('md-mobile-tabs')).toBeVisible();
    await guestPage.getByRole('tab', { name: '预览' }).click();
    await expect(guestPage.getByTestId('md-preview-pane')).toBeVisible();
    const overflow = await guestPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflow).toBe(false);

    // Chat sync + reload backfill
    await adminPage.getByTestId('live-chat-input').fill('Hello from Admin');
    await adminPage.getByTestId('live-chat-send').click();

    await guestPage.getByTestId('live-chat-toggle').click();
    await expect(guestPage.getByTestId('live-chat-sheet')).toBeVisible();
    await expect(guestPage.getByTestId('live-chat-messages')).toContainText('Hello from Admin');

    await guestPage.reload();
    await expect(guestPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );
    await guestPage.getByTestId('live-chat-toggle').click();
    await expect(guestPage.getByTestId('live-chat-messages')).toContainText('Hello from Admin');
    await guestPage.keyboard.press('Escape');

    // Admin kicks Guest -> Close Code 4001 terminal state & no auto-reconnect
    await adminPage.getByTestId('live-presence-trigger').click();
    await adminPage.locator('[data-testid^="live-kick-button-"]').first().click();
    await expect(guestPage.getByTestId('live-terminal-kicked')).toBeVisible();
    await adminPage.keyboard.press('Escape');

    // Admin ends room -> 4000 read-only & chat archived to .jsonl
    await adminPage.getByTestId('live-end-room-button').click();
    await adminPage.getByTestId('live-end-room-confirm').click();
    await expect(adminPage.getByTestId('live-ended-banner')).toBeVisible();
    await expect(adminPage.getByTestId('live-ended-download-chat')).toBeVisible();

    // Stats reflect chatSizeBytes > 0, and independent chat delete drops liveChatsBytes to 0
    const statsWithChat = await (
      await request.get(`${BASE_URL}/api/admin/stats`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
      })
    ).json();
    expect(statsWithChat.liveChatsBytes).toBeGreaterThan(0);

    await adminPage.goto(`${BASE_URL}/admin/live`);
    await expect(adminPage.getByTestId(`live-row-${liveId}`)).toBeVisible();
    await adminPage.getByTestId(`delete-live-chat-${liveId}`).click();

    await expect
      .poll(async () => {
        const s = await (
          await request.get(`${BASE_URL}/api/admin/stats`, {
            headers: { 'X-Password': ADMIN_PASSWORD },
          })
        ).json();
        return s.liveChatsBytes;
      })
      .toBe(0);

    await adminCtx.close();
    await guestCtx.close();
    await request.delete(`${BASE_URL}/api/admin/records/${file.recordId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });

  test('Excalidraw syncs between clients and saves to R2, and draw.io lease lock + XML sync works', async ({
    browser,
    request,
  }) => {
    // 1. Excalidraw room test
    const exFile = await createTextFile(
      request,
      'board.excalidraw',
      '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}'
    );
    const exLive = await (
      await request.post(`${BASE_URL}/api/admin/live`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { fileItemId: exFile.fileItemId, editorType: 'excalidraw' },
      })
    ).json();

    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    const adminPage = await loginCookieContext(adminCtx);
    await adminPage.goto(`${BASE_URL}/live/${exLive.liveId}`);
    await expect(adminPage.getByTestId('excalidraw-container')).toBeVisible({ timeout: 20_000 });
    await expect(adminPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );

    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`${BASE_URL}/live/${exLive.liveId}`);
    await expect(guestPage.getByTestId('excalidraw-container')).toBeVisible({ timeout: 20_000 });
    await expect(guestPage.getByTestId('live-ws-status')).toHaveAttribute(
      'data-status',
      'connected'
    );

    // Admin draws a rectangle; the guest's scene must receive it.
    const canvas = adminPage.locator('canvas.interactive');
    await canvas.click({ position: { x: 20, y: 400 } });
    await adminPage.keyboard.press('r');
    await adminPage.mouse.move(500, 300);
    await adminPage.mouse.down();
    await adminPage.mouse.move(700, 420, { steps: 6 });
    await adminPage.mouse.up();
    await expect(guestPage.getByTestId('excalidraw-container')).toHaveAttribute(
      'data-element-count',
      '1',
      { timeout: 20_000 }
    );

    // Save Excalidraw scene to R2
    await adminPage.getByTestId('live-save-button').click();
    await expect(adminPage.getByTestId('live-save-status')).toContainText('已保存');

    const saved = await (await request.get(`${BASE_URL}/f/${exFile.slug}?raw=1`)).json();
    expect(saved.type).toBe('excalidraw');
    expect(saved.elements).toHaveLength(1);

    await request.post(`${BASE_URL}/api/admin/live/${exLive.liveId}/end`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });

    // 2. draw.io lease lock & XML sync test
    const drawFile = await createTextFile(
      request,
      'arch.drawio',
      '<mxfile><diagram id="d1" name="Page-1"><mxGraphModel/></diagram></mxfile>'
    );
    const drawLive = await (
      await request.post(`${BASE_URL}/api/admin/live`, {
        headers: { 'X-Password': ADMIN_PASSWORD },
        data: { fileItemId: drawFile.fileItemId, editorType: 'drawio' },
      })
    ).json();

    await adminPage.goto(`${BASE_URL}/live/${drawLive.liveId}`);
    await guestPage.goto(`${BASE_URL}/live/${drawLive.liveId}`);
    await expect(adminPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'unlocked'
    );
    await expect(guestPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'unlocked'
    );

    // Guest acquires lock
    await guestPage.getByTestId('drawio-acquire-lock').click();
    await expect(guestPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'self'
    );
    await expect(adminPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'other'
    );

    // Simulate draw.io autosave postMessage from Guest -> wait for 350ms debounce + WS broadcast to Admin
    const updatedXml =
      '<mxfile><diagram id="d1" name="Synced"><mxGraphModel><root/></mxGraphModel></diagram></mxfile>';
    await guestPage.evaluate((xml) => {
      window.postMessage(JSON.stringify({ event: 'autosave', xml }), '*');
    }, updatedXml);
    await expect(adminPage.getByTestId('drawio-download-xml')).toBeVisible();
    await adminPage.waitForTimeout(600);

    // Admin takes over lock and saves
    await adminPage.getByTestId('drawio-takeover-lock').click();
    await adminPage.getByTestId('drawio-confirm-takeover').click();
    await expect(adminPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'self'
    );
    await expect(guestPage.getByTestId('drawio-lock-banner')).toHaveAttribute(
      'data-lock-state',
      'other'
    );

    await adminPage.getByTestId('live-save-button').click();
    await expect(adminPage.getByTestId('live-save-status')).toContainText('已保存');
    const savedDrawio = await (await request.get(`${BASE_URL}/f/${drawFile.slug}?raw=1`)).text();
    expect(savedDrawio).toContain('Synced');

    await request.post(`${BASE_URL}/api/admin/live/${drawLive.liveId}/end`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });

    await adminCtx.close();
    await guestCtx.close();
    await request.delete(`${BASE_URL}/api/admin/records/${exFile.recordId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
    await request.delete(`${BASE_URL}/api/admin/records/${drawFile.recordId}`, {
      headers: { 'X-Password': ADMIN_PASSWORD },
    });
  });
});
