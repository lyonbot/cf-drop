-- Phase 1 Core Schema for cf-drop (PRD §3.1)

-- 1. 上传批次主表（一次分享/文本笔记对应一条 Record）
CREATE TABLE IF NOT EXISTS upload_records (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL DEFAULT 'admin',
  note TEXT NOT NULL DEFAULT '',
  total_size INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  is_anon INTEGER NOT NULL DEFAULT 0,
  anon_epoch INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_records_user_created ON upload_records(user_id, created_at DESC);

-- 2. 文件明细表（UploadRecord 1:N FileItem）
CREATE TABLE IF NOT EXISTS file_items (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES upload_records(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL DEFAULT 'admin',
  kind TEXT NOT NULL DEFAULT 'file',
  relative_path TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  upload_status TEXT NOT NULL DEFAULT 'uploading',
  r2_upload_id TEXT,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(record_id, relative_path)
);
CREATE INDEX IF NOT EXISTS idx_files_record ON file_items(record_id);
CREATE INDEX IF NOT EXISTS idx_files_cleanup ON file_items(upload_status, expires_at);

-- 3. 实时协作会话表（FileItem 1:1 active LiveSession）
CREATE TABLE IF NOT EXISTS live_sessions (
  id TEXT PRIMARY KEY,
  file_item_id TEXT NOT NULL REFERENCES file_items(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL DEFAULT 'admin',
  editor_type TEXT NOT NULL,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  chat_r2_key TEXT,
  chat_size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_live_active_file
  ON live_sessions(file_item_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_live_user ON live_sessions(user_id, created_at DESC);

-- 4. HTTP Pipe 管道表
CREATE TABLE IF NOT EXISTS pipes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL DEFAULT 'active',
  is_anon INTEGER NOT NULL DEFAULT 0,
  anon_epoch INTEGER NOT NULL DEFAULT 0,
  total_bytes_written INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  r2_size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pipes_user_created ON pipes(user_id, created_at DESC);

-- 5. 系统配置与匿名配额表
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'admin',
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
