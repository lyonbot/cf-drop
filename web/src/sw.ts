/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { savePendingShare, type PendingShareFile } from './lib/share-store';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

registerRoute(
  ({ url }) => url.pathname === '/api/share_target/' || url.pathname === '/api/share_target',
  async ({ request }) => {
    try {
      const formData = await request.formData();
      const title = String(formData.get('title') ?? '');
      const text = String(formData.get('text') ?? '');
      const url = String(formData.get('url') ?? '');
      const rawFiles = formData.getAll('files');

      const files: PendingShareFile[] = [];
      for (const item of rawFiles) {
        if (item instanceof File && item.size >= 0) {
          files.push({
            name: item.name || 'shared-file',
            type: item.type || 'application/octet-stream',
            lastModified: item.lastModified || Date.now(),
            blob: item,
          });
        }
      }

      await savePendingShare({ title, text, url, files });
    } catch (err) {
      console.error('[sw] share_target capture failed:', err);
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: '/?share=1',
      },
    });
  },
  'POST'
);
