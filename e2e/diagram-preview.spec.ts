import { expect, test } from '@playwright/test';

const ADMIN_PASSWORD = 'test-admin-password';
const BASE_URL = 'http://127.0.0.1:8787';

async function upload(
  request: import('@playwright/test').APIRequestContext,
  filename: string,
  text: string
) {
  const res = await request.post(`${BASE_URL}/api/upload/text`, {
    headers: { 'X-Password': ADMIN_PASSWORD },
    data: { filename, text, isPublic: true },
  });
  expect(res.status()).toBe(200);
  return (await res.json()) as { slug: string; recordId: string };
}

test.describe('Diagram share-page preview', () => {
  test('.excalidraw share page renders a read-only canvas, raw stays JSON', async ({
    page,
    request,
  }) => {
    const { slug } = await upload(
      request,
      'board.excalidraw',
      '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}'
    );
    await page.goto(`${BASE_URL}/f/${slug}`);
    await expect(page.getByTestId('excalidraw-preview')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('canvas.interactive')).toBeVisible({ timeout: 20_000 });

    const raw = await request.get(`${BASE_URL}/f/${slug}?raw=1`);
    expect(raw.headers()['content-type']).toContain('application/json');
  });

  test('.drawio share page mounts the draw.io preview frame', async ({ page, request }) => {
    const { slug } = await upload(
      request,
      'arch.drawio',
      '<mxfile><diagram id="d1" name="Page-1"><mxGraphModel/></diagram></mxfile>'
    );
    await page.goto(`${BASE_URL}/f/${slug}`);
    await expect(page.getByTestId('drawio-preview')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('iframe[title="draw.io preview"]')).toBeVisible();
  });

  test('nested multi-segment .drawio path renders preview instead of SPA 404', async ({
    page,
    request,
  }) => {
    const { slug } = await upload(
      request,
      '中文目录/nested-arch.drawio',
      '<mxfile><diagram id="d1" name="Page-1"><mxGraphModel/></diagram></mxfile>'
    );
    await page.goto(
      `${BASE_URL}/f/${slug}/${encodeURIComponent('中文目录')}/nested-arch.drawio`
    );
    await expect(page.getByTestId('drawio-preview')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('iframe[title="draw.io preview"]')).toBeVisible();
    await expect(page.getByText('中文目录/nested-arch.drawio')).toBeVisible();
    await expect(page.getByText('页面不存在')).toHaveCount(0);
  });

  test('Markdown share page renders ```mermaid blocks as SVG; bad syntax keeps an error', async ({
    page,
    request,
  }) => {
    const md = [
      '# Doc',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Start] --> B[End]',
      '```',
      '',
      '```mermaid',
      'definitely not a diagram',
      '```',
    ].join('\n');
    const { slug } = await upload(request, 'mm.md', md);
    await page.goto(`${BASE_URL}/f/${slug}`);
    await expect(page.locator('#md-root .mermaid-diagram svg.pele')).toHaveCount(1, {
      timeout: 20_000,
    });
    await expect(page.locator('#md-root .mermaid-error')).toHaveCount(1);
    await expect(page.locator('#md-root pre code.language-mermaid')).toHaveCount(0);
  });
});
