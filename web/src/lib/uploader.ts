import { ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE } from '@shared/schemas';
import { api } from '@/lib/api';
import type { StagedFileItem } from '@/lib/file-entry';
import { t } from '@/i18n/messages/upload';

export const CHUNK_SIZE_BYTES = 10 * 1024 * 1024; // 10MB per PRD §5.1.2

export async function packFilesAsZip(
  items: StagedFileItem[],
  zipName = `archive-${Date.now()}.zip`
): Promise<StagedFileItem> {
  const { zipSync } = await import('fflate');
  const entries: Record<string, Uint8Array> = {};
  for (const item of items) {
    const buf = new Uint8Array(await item.file.arrayBuffer());
    entries[item.relativePath] = buf;
  }
  const zipped = zipSync(entries, { level: 6 });
  const zipBytes = new Uint8Array(zipped.byteLength);
  zipBytes.set(zipped);
  const file = new File([zipBytes], zipName, { type: 'application/zip' });
  return { file, relativePath: zipName };
}

export interface UploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  currentLabel: string;
}

export interface UploadResult {
  recordId: string;
  slug: string;
  totalSize: number;
}

export async function uploadStagedFiles(opts: {
  items: StagedFileItem[];
  note?: string;
  isPublic?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
}): Promise<UploadResult> {
  const { items, note, isPublic, signal, onProgress } = opts;
  const totalBytes = items.reduce((acc, item) => acc + item.file.size, 0);

  onProgress?.({
    loadedBytes: 0,
    totalBytes,
    percent: 0,
    currentLabel: t('initMultipart'),
  });

  const initRes = await api.upload.init.$post({
    json: {
      note,
      isPublic,
      files: items.map((item) => ({
        relativePath: item.relativePath,
        sizeBytes: item.file.size,
        mimeType: item.file.type || undefined,
      })),
    },
  });

  if (!initRes.ok) {
    const errBody = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || t('initFailed', { status: initRes.status }));
  }

  const initData = await initRes.json();
  const { recordId, slug, uploadToken, files } = initData;

  const abortBeaconHandler = () => {
    try {
      const payload = JSON.stringify({ recordId, uploadToken });
      navigator.sendBeacon('/api/upload/abort', new Blob([payload], { type: 'application/json' }));
    } catch {}
  };
  window.addEventListener('beforeunload', abortBeaconHandler);

  const fileByPath = new Map(items.map((item) => [item.relativePath, item.file]));
  let uploadedBytes = 0;

  try {
    const completedFiles: Array<{
      fileId: string;
      parts: Array<{ partNumber: number; etag: string }>;
    }> = [];

    for (const remoteFile of files) {
      if (signal?.aborted) {
        throw new DOMException('Upload aborted', 'AbortError');
      }

      if (!remoteFile.needsMultipart) {
        completedFiles.push({ fileId: remoteFile.fileId, parts: [] });
        continue;
      }

      const localFile = fileByPath.get(remoteFile.relativePath);
      if (!localFile) {
        throw new Error(`Missing local file for ${remoteFile.relativePath}`);
      }

      const totalParts = Math.max(1, Math.ceil(localFile.size / CHUNK_SIZE_BYTES));
      const parts: Array<{ partNumber: number; etag: string }> = new Array(totalParts);
      let nextPartIndex = 0;

      const workerCount = Math.min(3, totalParts);
      const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
          if (signal?.aborted) {
            throw new DOMException('Upload aborted', 'AbortError');
          }
          const idx = nextPartIndex++;
          if (idx >= totalParts) return;

          const partNumber = idx + 1;
          const start = idx * CHUNK_SIZE_BYTES;
          const end = Math.min(localFile.size, start + CHUNK_SIZE_BYTES);
          const blob = localFile.slice(start, end);

          const url = new URL('/api/upload/part', window.location.origin);
          url.searchParams.set('recordId', recordId);
          url.searchParams.set('fileId', remoteFile.fileId);
          url.searchParams.set('partNumber', String(partNumber));

          const partRes = await fetch(url.toString(), {
            method: 'PUT',
            credentials: 'include',
            signal,
            headers: {
              [ADMIN_CSRF_HEADER]: ADMIN_CSRF_VALUE,
              'X-Upload-Token': uploadToken,
              'Content-Type': 'application/octet-stream',
            },
            body: blob,
          });

          if (!partRes.ok) {
            const errJson = (await partRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || t('partFailed', { part: partNumber, status: partRes.status }));
          }

          const partData = (await partRes.json()) as { partNumber: number; etag: string };
          parts[idx] = { partNumber: partData.partNumber, etag: partData.etag };

          uploadedBytes += blob.size;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)) : 100;
          onProgress?.({
            loadedBytes: uploadedBytes,
            totalBytes,
            percent: pct,
            currentLabel: t('uploadingPart', {
              path: remoteFile.relativePath,
              part: partNumber,
              total: totalParts,
            }),
          });
        }
      });

      await Promise.all(workers);
      completedFiles.push({ fileId: remoteFile.fileId, parts });
    }

    onProgress?.({
      loadedBytes: totalBytes,
      totalBytes,
      percent: 99,
      currentLabel: t('finalizing'),
    });

    const completeRes = await api.upload.complete.$post({
      json: {
        recordId,
        uploadToken,
        files: completedFiles,
      },
    });

    if (!completeRes.ok) {
      const errJson = (await completeRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errJson.error || t('completeFailed', { status: completeRes.status }));
    }

    const completeData = await completeRes.json();
    onProgress?.({
      loadedBytes: totalBytes,
      totalBytes,
      percent: 100,
      currentLabel: t('uploadDone'),
    });

    return {
      recordId: completeData.recordId,
      slug: completeData.slug || slug,
      totalSize: completeData.totalSize,
    };
  } catch (err) {
    await fetch('/api/upload/abort', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        [ADMIN_CSRF_HEADER]: ADMIN_CSRF_VALUE,
      },
      body: JSON.stringify({ recordId, uploadToken }),
    }).catch(() => {});
    throw err;
  } finally {
    window.removeEventListener('beforeunload', abortBeaconHandler);
  }
}

export async function uploadTextNote(opts: {
  text: string;
  filename?: string;
  note?: string;
  isPublic?: boolean;
}): Promise<UploadResult> {
  const res = await api.upload.text.$post({
    json: {
      text: opts.text,
      filename: opts.filename,
      note: opts.note,
      isPublic: opts.isPublic,
    },
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || t('textSaveFailed', { status: res.status }));
  }
  const data = await res.json();
  return {
    recordId: data.recordId,
    slug: data.slug,
    totalSize: data.sizeBytes,
  };
}
