import type { Generated } from 'kysely';

export interface UploadRecordsTable {
  id: string;
  slug: string;
  user_id: string;
  note: string;
  total_size: number;
  is_public: number;
  status: string;
  is_anon: number;
  anon_epoch: number;
  created_at: number;
  updated_at: number;
}

export interface FileItemsTable {
  id: string;
  record_id: string;
  user_id: string;
  kind: string;
  relative_path: string;
  r2_key: string;
  mime_type: string;
  size_bytes: number;
  upload_status: string;
  r2_upload_id: string | null;
  expires_at: number | null;
  anon_write_locked: Generated<number>;
  created_at: number;
  updated_at: number;
}

export interface AnonWriteKeysTable {
  key_hash: string;
  file_item_id: string;
  created_at: number;
}

export interface LiveSessionsTable {
  id: string;
  file_item_id: string;
  user_id: string;
  editor_type: string;
  password_hash: string | null;
  status: string;
  chat_r2_key: string | null;
  chat_size_bytes: number;
  created_at: number;
  ended_at: number | null;
}

export interface PipesTable {
  id: string;
  user_id: string;
  status: string;
  is_anon: number;
  anon_epoch: number;
  total_bytes_written: number;
  r2_key: string | null;
  r2_size_bytes: number;
  created_at: number;
  closed_at: number | null;
}

export interface SystemSettingsTable {
  key: string;
  user_id: string;
  value_json: string;
  updated_at: number;
}

export interface Database {
  upload_records: UploadRecordsTable;
  file_items: FileItemsTable;
  live_sessions: LiveSessionsTable;
  anon_write_keys: AnonWriteKeysTable;
  pipes: PipesTable;
  system_settings: SystemSettingsTable;
}

export type { Generated };
