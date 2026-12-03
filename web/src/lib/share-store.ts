import { openDB, type DBSchema } from 'idb';

export interface PendingShareFile {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

export interface PendingSharePayload {
  id: string;
  title: string;
  text: string;
  url: string;
  files: PendingShareFile[];
  createdAt: number;
}

interface ShareDbSchema extends DBSchema {
  pending_shares: {
    key: string;
    value: PendingSharePayload;
  };
}

const DB_NAME = 'cf-drop-share-db';
const DB_VERSION = 1;
const STORE_NAME = 'pending_shares';
const LATEST_KEY = 'latest';

async function getShareDb() {
  return openDB<ShareDbSchema>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    },
  });
}

export async function savePendingShare(payload: Omit<PendingSharePayload, 'id' | 'createdAt'>): Promise<void> {
  const db = await getShareDb();
  const existing = await db.get(STORE_NAME, LATEST_KEY);
  const mergedText = [existing?.text, payload.title, payload.text, payload.url]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join('\n\n');
  const mergedFiles = [...(existing?.files ?? []), ...payload.files];

  await db.put(STORE_NAME, {
    id: LATEST_KEY,
    title: payload.title,
    text: mergedText,
    url: payload.url,
    files: mergedFiles,
    createdAt: Date.now(),
  });
}

export async function readPendingShare(): Promise<PendingSharePayload | null> {
  const db = await getShareDb();
  return (await db.get(STORE_NAME, LATEST_KEY)) ?? null;
}

export async function clearPendingShare(): Promise<void> {
  const db = await getShareDb();
  await db.delete(STORE_NAME, LATEST_KEY);
}
