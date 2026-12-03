import { DEFAULT_USER_ID } from '../../shared/schemas';
import { createDb } from '../db';
import type { Env } from '../env';
import { createEntityId } from './id';
import { detectMimeType } from './mime';
import { normalizeRelativePath } from './path';

interface LegacyRow {
  id: number;
  slug: string;
  uploader: string;
  ctime: string | number;
  size: number;
  files: string;
  message: string;
}

interface LegacyFileEntry {
  name?: string;
  size?: number;
  path?: string;
  type?: string;
}

export interface LegacyMigrationReport {
  legacyTableFound: boolean;
  migratedRecords: number;
  skippedRecords: number;
  migratedFiles: number;
  totalBytesMigrated: number;
}

function parseLegacyTimestamp(raw: string | number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  const str = String(raw ?? '').trim();
  if (!str) return Date.now();
  // SQLite CURRENT_TIMESTAMP is UTC 'YYYY-MM-DD HH:MM:SS'
  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
    ? `${str.replace(' ', 'T')}Z`
    : str;
  const parsed = Date.parse(isoCandidate);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export async function migrateLegacyUploadRecords(env: Env): Promise<LegacyMigrationReport> {
  const tableCheck = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'upload_record'"
  ).first<{ name: string }>();

  if (!tableCheck) {
    return {
      legacyTableFound: false,
      migratedRecords: 0,
      skippedRecords: 0,
      migratedFiles: 0,
      totalBytesMigrated: 0,
    };
  }

  const legacyRowsResult = await env.DB.prepare(
    'SELECT id, slug, uploader, ctime, size, files, message FROM upload_record ORDER BY id ASC'
  ).all<LegacyRow>();

  const rows = legacyRowsResult.results ?? [];
  const db = createDb(env.DB);

  let migratedRecords = 0;
  let skippedRecords = 0;
  let migratedFiles = 0;
  let totalBytesMigrated = 0;

  for (const row of rows) {
    if (!row.slug) continue;

    const existing = await db
      .selectFrom('upload_records')
      .select('id')
      .where('slug', '=', row.slug)
      .executeTakeFirst();

    if (existing) {
      skippedRecords += 1;
      continue;
    }

    let parsedFiles: LegacyFileEntry[] = [];
    if (row.files) {
      try {
        const arr = JSON.parse(row.files);
        if (Array.isArray(arr)) parsedFiles = arr;
      } catch {}
    }

    const recordId = createEntityId();
    const createdAt = parseLegacyTimestamp(row.ctime);
    const note = String(row.message ?? '').trim();
    const isAnon = row.uploader && row.uploader !== DEFAULT_USER_ID ? 1 : 0;

    await db
      .insertInto('upload_records')
      .values({
        id: recordId,
        slug: row.slug,
        user_id: DEFAULT_USER_ID,
        note,
        total_size: 0,
        is_public: 1,
        status: 'active',
        is_anon: isAnon,
        anon_epoch: 0,
        created_at: createdAt,
        updated_at: createdAt,
      })
      .execute();

    let recordTotalBytes = 0;
    const usedRelPaths = new Set<string>();

    for (let idx = 0; idx < parsedFiles.length; idx++) {
      const entry = parsedFiles[idx];
      if (!entry?.path) continue;

      let relPath: string;
      try {
        relPath = normalizeRelativePath(entry.name || entry.path);
      } catch {
        relPath = `file-${idx + 1}`;
      }
      if (usedRelPaths.has(relPath)) {
        relPath = `${idx + 1}-${relPath}`;
      }
      usedRelPaths.add(relPath);

      const head = await env.MY_BUCKET.head(entry.path).catch(() => null);
      const sizeBytes = head ? head.size : Math.max(0, Number(entry.size) || 0);
      const mimeType = entry.type || detectMimeType(relPath);

      await db
        .insertInto('file_items')
        .values({
          id: createEntityId(),
          record_id: recordId,
          user_id: DEFAULT_USER_ID,
          kind: 'file',
          relative_path: relPath,
          r2_key: entry.path, // Reuse existing R2 key directly (zero-copy migration)
          mime_type: mimeType,
          size_bytes: sizeBytes,
          upload_status: 'completed',
          r2_upload_id: null,
          expires_at: null,
          created_at: createdAt,
          updated_at: createdAt,
        })
        .execute();

      recordTotalBytes += sizeBytes;
      migratedFiles += 1;
    }

    // Text-only legacy record -> create note.md in R2 so Drop/Live/Stats work uniformly
    if (usedRelPaths.size === 0 && note.length > 0) {
      const fileId = createEntityId();
      const textBytes = new TextEncoder().encode(note);
      const r2Key = `drops/${recordId}/${fileId}/note.md`;

      await env.MY_BUCKET.put(r2Key, textBytes, {
        httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
      });

      await db
        .insertInto('file_items')
        .values({
          id: fileId,
          record_id: recordId,
          user_id: DEFAULT_USER_ID,
          kind: 'text',
          relative_path: 'note.md',
          r2_key: r2Key,
          mime_type: 'text/markdown; charset=utf-8',
          size_bytes: textBytes.byteLength,
          upload_status: 'completed',
          r2_upload_id: null,
          expires_at: null,
          created_at: createdAt,
          updated_at: createdAt,
        })
        .execute();

      recordTotalBytes += textBytes.byteLength;
      migratedFiles += 1;
    }

    await db
      .updateTable('upload_records')
      .set({ total_size: recordTotalBytes })
      .where('id', '=', recordId)
      .execute();

    totalBytesMigrated += recordTotalBytes;
    migratedRecords += 1;
  }

  return {
    legacyTableFound: true,
    migratedRecords,
    skippedRecords,
    migratedFiles,
    totalBytesMigrated,
  };
}
