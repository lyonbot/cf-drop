import { createDb, executeInChunks, queryInChunks } from '../db';
import type { Env } from '../env';
import { deleteR2Keys } from './r2';
import { releaseAnonQuota } from './settings';

export interface CleanupSummary {
  expiredFilesAborted: number;
  staleRecordsDeleted: number;
  releasedAnonBytes: number;
}

export async function cleanupExpiredUploads(
  env: Env,
  now = Date.now()
): Promise<CleanupSummary> {
  const db = createDb(env.DB);

  const expiredFiles = await db
    .selectFrom('file_items')
    .select(['id', 'record_id', 'r2_key', 'r2_upload_id', 'size_bytes'])
    .where('upload_status', '=', 'uploading')
    .where('expires_at', 'is not', null)
    .where('expires_at', '<', now)
    .execute();

  if (expiredFiles.length === 0) {
    return { expiredFilesAborted: 0, staleRecordsDeleted: 0, releasedAnonBytes: 0 };
  }

  const affectedRecordIds = Array.from(new Set(expiredFiles.map((f) => f.record_id)));
  const pendingRecords = await queryInChunks(affectedRecordIds, (chunk) =>
    db
      .selectFrom('upload_records')
      .select(['id', 'is_anon', 'anon_epoch', 'status'])
      .where('id', 'in', chunk)
      .where('status', '=', 'pending')
      .execute()
  );

  const pendingRecordMap = new Map(pendingRecords.map((r) => [r.id, r]));

  // Abort multipart uploads in R2
  for (const file of expiredFiles) {
    if (file.r2_upload_id) {
      try {
        await env.MY_BUCKET.resumeMultipartUpload(file.r2_key, file.r2_upload_id).abort();
      } catch {
        // Ignore if already aborted/expired in R2
      }
    }
  }

  let releasedAnonBytes = 0;
  let staleRecordsDeleted = 0;

  for (const recordId of affectedRecordIds) {
    const rec = pendingRecordMap.get(recordId);
    if (!rec) continue;

    const allRecordFiles = await db
      .selectFrom('file_items')
      .select(['id', 'r2_key', 'r2_upload_id', 'size_bytes', 'upload_status'])
      .where('record_id', '=', recordId)
      .execute();

    for (const f of allRecordFiles) {
      if (f.r2_upload_id && f.upload_status === 'uploading') {
        try {
          await env.MY_BUCKET.resumeMultipartUpload(f.r2_key, f.r2_upload_id).abort();
        } catch {}
      }
    }

    await deleteR2Keys(
      env.MY_BUCKET,
      allRecordFiles.map((f) => f.r2_key)
    );

    if (rec.is_anon === 1) {
      const reservedSum = allRecordFiles.reduce((acc, f) => acc + f.size_bytes, 0);
      if (reservedSum > 0) {
        await releaseAnonQuota(db, 'anon_upload', rec.anon_epoch, reservedSum);
        releasedAnonBytes += reservedSum;
      }
    }

    await db.deleteFrom('upload_records').where('id', '=', recordId).execute();
    staleRecordsDeleted += 1;
  }

  // Mark any leftover non-pending orphaned uploading rows as aborted
  const leftoverIds = expiredFiles
    .filter((f) => !pendingRecordMap.has(f.record_id))
    .map((f) => f.id);
  if (leftoverIds.length > 0) {
    await executeInChunks(leftoverIds, async (chunk) => {
      await db
        .updateTable('file_items')
        .set({ upload_status: 'aborted', r2_upload_id: null, updated_at: now })
        .where('id', 'in', chunk)
        .execute();
    });
  }

  return {
    expiredFilesAborted: expiredFiles.length,
    staleRecordsDeleted,
    releasedAnonBytes,
  };
}
