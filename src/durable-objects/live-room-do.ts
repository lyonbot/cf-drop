import { DurableObject } from 'cloudflare:workers';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  EXCALIDRAW_ELEMENTS_KEY,
  EXCALIDRAW_FILES_KEY,
  parseExcalidrawFile,
  serializeExcalidrawFile,
  type ExcalidrawElementLike,
  type ExcalidrawFileLike,
} from '../../shared/excalidraw-doc';
import { createDb } from '../db';
import type { Env } from '../env';

const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (PRD §5.2.1)
const DRAWIO_LOCK_TTL_MS = 30 * 1000; // 30s lease TTL
const YJS_COMPACT_THRESHOLD = 25;

interface RoomMeta {
  liveId: string;
  fileItemId: string;
  recordId: string;
  r2Key: string;
  mimeType: string;
  editorType: 'markdown' | 'excalidraw' | 'drawio';
  status: 'active' | 'ended';
  lockSessionId: string | null;
  lockName: string | null;
  lockExpiresAt: number | null;
  drawioXml: string;
  lastSavedAt: number | null;
}

interface WsAttachment {
  channel: 'control';
  sessionId: string;
  userId: string;
  nickname: string;
  isAdmin: boolean;
  joinedAt: number;
}

type ChatRow = Record<string, SqlStorageValue> & {
  id: number;
  sender_id: string;
  sender_name: string;
  is_admin: number;
  text: string;
  created_at: number;
};

/** Markdown and Excalidraw rooms share one Yjs doc, persisted as `yjs_updates` rows. */
function isYjsEditor(type: RoomMeta['editorType']): boolean {
  return type === 'markdown' || type === 'excalidraw';
}

export class LiveRoomDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private meta: RoomMeta | null = null;
  private readonly ydoc = new Y.Doc();
  private yjsUpdateCount = 0;
  private persistChain: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          live_id TEXT NOT NULL,
          file_item_id TEXT NOT NULL,
          record_id TEXT NOT NULL,
          r2_key TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          editor_type TEXT NOT NULL,
          status TEXT NOT NULL,
          lock_session_id TEXT,
          lock_name TEXT,
          lock_expires_at INTEGER,
          drawio_xml TEXT NOT NULL DEFAULT '',
          last_saved_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS yjs_updates (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          data BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chat_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id TEXT NOT NULL,
          sender_name TEXT NOT NULL,
          is_admin INTEGER NOT NULL,
          text TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);

      const rows = this.sql
        .exec<{
          live_id: string;
          file_item_id: string;
          record_id: string;
          r2_key: string;
          mime_type: string;
          editor_type: string;
          status: string;
          lock_session_id: string | null;
          lock_name: string | null;
          lock_expires_at: number | null;
          drawio_xml: string;
          last_saved_at: number | null;
        }>('SELECT * FROM room_meta WHERE id = 1')
        .toArray();

      if (rows.length > 0) {
        const r = rows[0];
        this.meta = {
          liveId: r.live_id,
          fileItemId: r.file_item_id,
          recordId: r.record_id,
          r2Key: r.r2_key,
          mimeType: r.mime_type,
          editorType: r.editor_type as RoomMeta['editorType'],
          status: r.status === 'ended' ? 'ended' : 'active',
          lockSessionId: r.lock_session_id,
          lockName: r.lock_name,
          lockExpiresAt: r.lock_expires_at,
          drawioXml: r.drawio_xml ?? '',
          lastSavedAt: r.last_saved_at,
        };
        this.initialized = true;

        if (isYjsEditor(this.meta.editorType)) {
          const updates = this.sql
            .exec<{ data: ArrayBuffer }>('SELECT data FROM yjs_updates ORDER BY seq ASC')
            .toArray();
          this.yjsUpdateCount = updates.length;
          for (const u of updates) {
            Y.applyUpdate(this.ydoc, new Uint8Array(u.data), 'storage');
          }
        }
      }

      this.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === 'storage' || origin === 'init') return;
        const copy = new Uint8Array(update.byteLength);
        copy.set(update);
        this.sql.exec('INSERT INTO yjs_updates (data) VALUES (?)', copy.buffer);
        this.yjsUpdateCount += 1;

        if (this.yjsUpdateCount >= YJS_COMPACT_THRESHOLD) {
          this.compactYjsUpdates();
        }

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        syncProtocol.writeUpdate(encoder, update);
        const frame = encoding.toUint8Array(encoder);
        this.broadcastBinary('control', frame, origin instanceof WebSocket ? origin : undefined);
      });
    });
  }

  private getIdleTimeoutMs(): number {
    const raw = Number(this.env.LIVE_IDLE_TIMEOUT_MS);
    if (Number.isFinite(raw) && raw > 0) return raw;
    return DEFAULT_IDLE_TIMEOUT_MS;
  }

  private withPersistLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.persistChain.then(fn, fn);
    this.persistChain = next.catch(() => {});
    return next;
  }

  private persistMeta(): void {
    if (!this.meta) return;
    this.sql.exec(
      `INSERT OR REPLACE INTO room_meta
       (id, live_id, file_item_id, record_id, r2_key, mime_type, editor_type, status, lock_session_id, lock_name, lock_expires_at, drawio_xml, last_saved_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.meta.liveId,
      this.meta.fileItemId,
      this.meta.recordId,
      this.meta.r2Key,
      this.meta.mimeType,
      this.meta.editorType,
      this.meta.status,
      this.meta.lockSessionId,
      this.meta.lockName,
      this.meta.lockExpiresAt,
      this.meta.drawioXml,
      this.meta.lastSavedAt
    );
  }

  private compactYjsUpdates(): void {
    const rows = this.sql
      .exec<{ data: ArrayBuffer }>('SELECT data FROM yjs_updates ORDER BY seq ASC')
      .toArray();
    if (rows.length <= 1) return;
    const merged = Y.mergeUpdates(rows.map((r) => new Uint8Array(r.data)));
    this.sql.exec('DELETE FROM yjs_updates');
    this.sql.exec('INSERT INTO yjs_updates (data) VALUES (?)', merged.slice().buffer);
    this.yjsUpdateCount = 1;
  }

  private persistYjsSnapshot(): void {
    const stateUpdate = Y.encodeStateAsUpdate(this.ydoc);
    this.sql.exec('INSERT INTO yjs_updates (data) VALUES (?)', stateUpdate.slice().buffer);
    this.yjsUpdateCount = 1;
  }

  private async ensureInitializedFromInitPayload(payload: {
    liveId: string;
    fileItemId: string;
    recordId: string;
    r2Key: string;
    mimeType: string;
    editorType: RoomMeta['editorType'];
  }): Promise<RoomMeta> {
    if (this.initialized && this.meta) return this.meta;

    const r2Obj = await this.env.MY_BUCKET.get(payload.r2Key);
    const rawText = r2Obj ? await r2Obj.text() : '';

    this.meta = {
      liveId: payload.liveId,
      fileItemId: payload.fileItemId,
      recordId: payload.recordId,
      r2Key: payload.r2Key,
      mimeType: payload.mimeType,
      editorType: payload.editorType,
      status: 'active',
      lockSessionId: null,
      lockName: null,
      lockExpiresAt: null,
      drawioXml: payload.editorType === 'drawio' ? rawText : '',
      lastSavedAt: null,
    };

    if (payload.editorType === 'markdown') {
      const ytext = this.ydoc.getText('content');
      if (rawText && ytext.length === 0) {
        this.ydoc.transact(() => {
          ytext.insert(0, rawText);
        }, 'init');
        this.persistYjsSnapshot();
      }
    } else if (payload.editorType === 'excalidraw') {
      const yEls = this.ydoc.getMap<ExcalidrawElementLike>(EXCALIDRAW_ELEMENTS_KEY);
      const yFiles = this.ydoc.getMap<ExcalidrawFileLike>(EXCALIDRAW_FILES_KEY);
      if (yEls.size === 0) {
        const { elements, files } = parseExcalidrawFile(rawText);
        if (elements.length > 0) {
          this.ydoc.transact(() => {
            for (const el of elements) yEls.set(el.id, el);
            for (const [id, file] of Object.entries(files)) yFiles.set(id, file);
          }, 'init');
          this.persistYjsSnapshot();
        }
      }
    }

    this.initialized = true;
    this.persistMeta();
    await this.updateIdleAlarm();
    return this.meta;
  }

  private async updateIdleAlarm(): Promise<void> {
    if (!this.meta || this.meta.status === 'ended') {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.setAlarm(Date.now() + this.getIdleTimeoutMs());
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private getControlMembers(): Array<{
    sessionId: string;
    userId: string;
    nickname: string;
    isAdmin: boolean;
  }> {
    const bySession = new Map<
      string,
      { sessionId: string; userId: string; nickname: string; isAdmin: boolean }
    >();
    for (const ws of this.ctx.getWebSockets('control')) {
      const att = ws.deserializeAttachment() as WsAttachment | null;
      if (!att) continue;
      bySession.set(att.sessionId, {
        sessionId: att.sessionId,
        userId: att.userId,
        nickname: att.nickname,
        isAdmin: att.isAdmin,
      });
    }
    return Array.from(bySession.values());
  }

  private getLockState(): {
    holderSessionId: string | null;
    holderName: string | null;
    expiresAt: number | null;
  } {
    if (!this.meta) return { holderSessionId: null, holderName: null, expiresAt: null };
    const now = Date.now();
    if (this.meta.lockExpiresAt && now >= this.meta.lockExpiresAt) {
      this.meta.lockSessionId = null;
      this.meta.lockName = null;
      this.meta.lockExpiresAt = null;
      this.persistMeta();
    }
    return {
      holderSessionId: this.meta.lockSessionId,
      holderName: this.meta.lockName,
      expiresAt: this.meta.lockExpiresAt,
    };
  }

  private broadcastJson(channel: 'control', payload: unknown, exclude?: WebSocket): void {
    const text = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets(channel)) {
      if (exclude && ws === exclude) continue;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(text);
        } catch {}
      }
    }
  }

  private broadcastBinary(channel: 'control', data: Uint8Array, exclude?: WebSocket): void {
    for (const ws of this.ctx.getWebSockets(channel)) {
      if (exclude && ws === exclude) continue;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(data);
        } catch {}
      }
    }
  }

  private broadcastPresence(): void {
    this.broadcastJson('control', {
      type: 'presence:list',
      members: this.getControlMembers(),
    });
  }

  private async saveContentToR2(): Promise<{ savedAt: number; sizeBytes: number }> {
    if (!this.meta) {
      throw new Error('Live room not initialized');
    }

    let contentText = '';
    if (this.meta.editorType === 'markdown') {
      contentText = this.ydoc.getText('content').toString();
    } else if (this.meta.editorType === 'excalidraw') {
      contentText = serializeExcalidrawFile(
        Array.from(this.ydoc.getMap<ExcalidrawElementLike>(EXCALIDRAW_ELEMENTS_KEY).values()),
        Object.fromEntries(this.ydoc.getMap<ExcalidrawFileLike>(EXCALIDRAW_FILES_KEY).entries())
      );
    } else {
      contentText = this.meta.drawioXml;
    }

    const bytes = new TextEncoder().encode(contentText);
    await this.env.MY_BUCKET.put(this.meta.r2Key, bytes, {
      httpMetadata: { contentType: this.meta.mimeType },
    });

    const now = Date.now();
    this.meta.lastSavedAt = now;
    this.persistMeta();

    const db = createDb(this.env.DB);
    await db
      .updateTable('file_items')
      .set({ size_bytes: bytes.byteLength, updated_at: now })
      .where('id', '=', this.meta.fileItemId)
      .execute();

    const allRecordFiles = await db
      .selectFrom('file_items')
      .select(['size_bytes'])
      .where('record_id', '=', this.meta.recordId)
      .where('upload_status', '=', 'completed')
      .execute();

    const nextTotal = allRecordFiles.reduce((acc, f) => acc + f.size_bytes, 0);
    await db
      .updateTable('upload_records')
      .set({ total_size: nextTotal, updated_at: now })
      .where('id', '=', this.meta.recordId)
      .execute();

    return { savedAt: now, sizeBytes: bytes.byteLength };
  }

  private async hashSaveKey(key: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Admin edited the file: lock it and drop every guest key so guests can't overwrite it. */
  private async revokeAnonWrite(): Promise<void> {
    if (!this.meta) return;
    const db = createDb(this.env.DB);
    await db.deleteFrom('anon_write_keys').where('file_item_id', '=', this.meta.fileItemId).execute();
    await db
      .updateTable('file_items')
      .set({ anon_write_locked: 1 })
      .where('id', '=', this.meta.fileItemId)
      .execute();
  }

  /**
   * Guest write access: 'locked' once an admin edited the file; with a key it must be one we
   * issued for this file ('invalid' otherwise); without a key, a first save is allowed ('ok').
   */
  private async checkGuestWrite(saveKey: string): Promise<'ok' | 'locked' | 'invalid'> {
    if (!this.meta) return 'invalid';
    const db = createDb(this.env.DB);
    const file = await db
      .selectFrom('file_items')
      .select('anon_write_locked')
      .where('id', '=', this.meta.fileItemId)
      .executeTakeFirst();
    if (!file || file.anon_write_locked === 1) return 'locked';
    if (!saveKey) return 'ok';
    const known = await db
      .selectFrom('anon_write_keys')
      .select('key_hash')
      .where('key_hash', '=', await this.hashSaveKey(saveKey))
      .where('file_item_id', '=', this.meta.fileItemId)
      .executeTakeFirst();
    return known ? 'ok' : 'invalid';
  }

  /**
   * Rename keeps the directory and extension (the editor type depends on it). Admins always may;
   * guests only for files created by an anonymous uploader and with a still-valid write key.
   */
  private async handleRenameRequest(
    ws: WebSocket,
    att: WsAttachment,
    rawName: string,
    saveKey: string
  ): Promise<void> {
    if (!this.meta) return;
    const fail = (reason: string) => {
      try {
        ws.send(JSON.stringify({ type: 'rename:error', reason }));
      } catch {}
    };

    const name = rawName.trim();
    if (!name || name.length > 120 || /[\\/\x00-\x1f\x7f]/.test(name) || name === '.' || name === '..') {
      fail('invalid-name');
      return;
    }

    const db = createDb(this.env.DB);
    if (!att.isAdmin) {
      const record = await db
        .selectFrom('upload_records')
        .select('is_anon')
        .where('id', '=', this.meta.recordId)
        .executeTakeFirst();
      if (!record || record.is_anon !== 1 || !saveKey) {
        fail('forbidden');
        return;
      }
      if ((await this.checkGuestWrite(saveKey)) !== 'ok') {
        fail('forbidden');
        return;
      }
    }

    const file = await db
      .selectFrom('file_items')
      .select('relative_path')
      .where('id', '=', this.meta.fileItemId)
      .executeTakeFirst();
    if (!file) return;
    const slash = file.relative_path.lastIndexOf('/');
    const dir = slash >= 0 ? file.relative_path.slice(0, slash + 1) : '';
    const oldName = file.relative_path.slice(slash + 1);
    const extOf = (n: string) => (n.includes('.') ? n.slice(n.lastIndexOf('.')).toLowerCase() : '');
    if (extOf(name) !== extOf(oldName)) {
      fail('extension');
      return;
    }
    if (name === oldName) return;

    const newPath = dir + name;
    const clash = await db
      .selectFrom('file_items')
      .select('id')
      .where('record_id', '=', this.meta.recordId)
      .where('relative_path', '=', newPath)
      .executeTakeFirst();
    if (clash) {
      fail('exists');
      return;
    }

    await db
      .updateTable('file_items')
      .set({ relative_path: newPath, updated_at: Date.now() })
      .where('id', '=', this.meta.fileItemId)
      .execute();
    this.broadcastJson('control', { type: 'room:renamed', fileName: name, relativePath: newPath });
  }

  /**
   * Admins save freely (and lock out guests). Guests save with a key the server issues on their
   * first save and they keep in sessionStorage; no key is issued once the file is locked.
   */
  private async handleSaveRequest(
    ws: WebSocket,
    att: WsAttachment,
    saveKey: string
  ): Promise<void> {
    if (!this.meta) return;
    const send = (payload: unknown) => {
      try {
        ws.send(JSON.stringify(payload));
      } catch {}
    };

    let issuedKey: string | null = null;
    if (!att.isAdmin) {
      const access = await this.checkGuestWrite(saveKey);
      if (access === 'locked') {
        send({ type: 'save:denied', reason: 'locked' });
        return;
      }
      if (access === 'invalid') {
        send({ type: 'save:denied', reason: 'invalid-key' });
        return;
      }
      if (!saveKey) {
        const bytes = crypto.getRandomValues(new Uint8Array(24));
        issuedKey = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        await createDb(this.env.DB)
          .insertInto('anon_write_keys')
          .values({
            key_hash: await this.hashSaveKey(issuedKey),
            file_item_id: this.meta.fileItemId,
            created_at: Date.now(),
          })
          .execute();
      }
    }

    const saved = await this.withPersistLock(async () => {
      const result = await this.saveContentToR2();
      if (att.isAdmin) await this.revokeAnonWrite();
      return result;
    });
    if (issuedKey) send({ type: 'save:key', saveKey: issuedKey });
    this.broadcastJson('control', {
      type: 'room:saved',
      savedAt: saved.savedAt,
      sizeBytes: saved.sizeBytes,
    });
  }

  private async endSession(): Promise<{
    savedAt: number;
    sizeBytes: number;
    chatR2Key: string | null;
    chatSizeBytes: number;
  }> {
    if (!this.meta) {
      throw new Error('Live room not initialized');
    }

    if (this.meta.status === 'ended') {
      const db = createDb(this.env.DB);
      const row = await db
        .selectFrom('live_sessions')
        .select(['chat_r2_key', 'chat_size_bytes'])
        .where('id', '=', this.meta.liveId)
        .executeTakeFirst();
      return {
        savedAt: this.meta.lastSavedAt ?? Date.now(),
        sizeBytes: 0,
        chatR2Key: row?.chat_r2_key ?? null,
        chatSizeBytes: row?.chat_size_bytes ?? 0,
      };
    }

    const saved = await this.saveContentToR2();

    const chatRows = this.sql
      .exec<ChatRow>('SELECT * FROM chat_messages ORDER BY id ASC')
      .toArray();

    let chatR2Key: string | null = null;
    let chatSizeBytes = 0;

    if (chatRows.length > 0) {
      const jsonl =
        chatRows
          .map((row) =>
            JSON.stringify({
              id: row.id,
              senderId: row.sender_id,
              senderName: row.sender_name,
              isAdmin: row.is_admin === 1,
              text: row.text,
              createdAt: row.created_at,
            })
          )
          .join('\n') + '\n';

      const chatBytes = new TextEncoder().encode(jsonl);
      chatR2Key = `live-chats/${this.meta.liveId}.jsonl`;
      chatSizeBytes = chatBytes.byteLength;
      await this.env.MY_BUCKET.put(chatR2Key, chatBytes, {
        httpMetadata: { contentType: 'application/x-ndjson; charset=utf-8' },
      });
    }

    const endedAt = Date.now();
    this.meta.status = 'ended';
    this.meta.lockSessionId = null;
    this.meta.lockName = null;
    this.meta.lockExpiresAt = null;
    this.persistMeta();
    await this.ctx.storage.deleteAlarm();

    const db = createDb(this.env.DB);
    await db
      .updateTable('live_sessions')
      .set({
        status: 'ended',
        chat_r2_key: chatR2Key,
        chat_size_bytes: chatSizeBytes,
        ended_at: endedAt,
      })
      .where('id', '=', this.meta.liveId)
      .execute();

    this.broadcastJson('control', {
      type: 'room:ended',
      savedAt: saved.savedAt,
      sizeBytes: saved.sizeBytes,
      chatR2Key,
      chatSizeBytes,
      endedAt,
    });

    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4000, 'Session ended');
      } catch {}
    }

    return {
      savedAt: saved.savedAt,
      sizeBytes: saved.sizeBytes,
      chatR2Key,
      chatSizeBytes,
    };
  }

  async alarm(): Promise<void> {
    if (!this.meta || this.meta.status === 'ended') return;
    if (this.ctx.getWebSockets().length > 0) {
      await this.updateIdleAlarm();
      return;
    }
    await this.withPersistLock(() => this.endSession());
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      const body = (await request.json()) as {
        liveId: string;
        fileItemId: string;
        recordId: string;
        r2Key: string;
        mimeType: string;
        editorType: RoomMeta['editorType'];
      };
      const meta = await this.ensureInitializedFromInitPayload(body);
      return Response.json({ ok: true, status: meta.status, editorType: meta.editorType });
    }

    if (url.pathname === '/end' && request.method === 'POST') {
      if (!this.meta) {
        return Response.json({ error: 'Room not initialized' }, { status: 404 });
      }
      const result = await this.withPersistLock(() => this.endSession());
      return Response.json({ ok: true, ...result });
    }

    if (url.pathname === '/status' && request.method === 'GET') {
      return Response.json({
        initialized: Boolean(this.meta),
        status: this.meta?.status ?? 'active',
        members: this.getControlMembers(),
        lock: this.getLockState(),
        lastSavedAt: this.meta?.lastSavedAt ?? null,
      });
    }

    if (url.pathname === '/ws' && request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      if (!this.meta || this.meta.status === 'ended') {
        return new Response('Live session has ended', { status: 410 });
      }

      const sessionId = url.searchParams.get('sessionId') || crypto.randomUUID();
      const userId = url.searchParams.get('userId') || `guest-${sessionId.slice(0, 6)}`;
      const nickname = url.searchParams.get('nickname') || 'Guest';
      const isAdmin = url.searchParams.get('isAdmin') === '1';

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const attachment: WsAttachment = {
        channel: 'control',
        sessionId,
        userId,
        nickname,
        isAdmin,
        joinedAt: Date.now(),
      };

      this.ctx.acceptWebSocket(server, ['control']);
      server.serializeAttachment(attachment);
      await this.updateIdleAlarm();

      const chatHistory = this.sql
        .exec<ChatRow>('SELECT * FROM chat_messages ORDER BY id ASC LIMIT 200')
        .toArray()
        .map((r) => ({
          id: r.id,
          senderId: r.sender_id,
          senderName: r.sender_name,
          isAdmin: r.is_admin === 1,
          text: r.text,
          createdAt: r.created_at,
        }));

      server.send(
        JSON.stringify({
          type: 'room:init',
          liveId: this.meta.liveId,
          editorType: this.meta.editorType,
          status: this.meta.status,
          selfSessionId: sessionId,
          members: this.getControlMembers(),
          lock: this.getLockState(),
          drawioXml: this.meta.editorType === 'drawio' ? this.meta.drawioXml : undefined,
          lastSavedAt: this.meta.lastSavedAt,
          chatHistory,
        })
      );

      if (isYjsEditor(this.meta.editorType)) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        syncProtocol.writeSyncStep1(encoder, this.ydoc);
        server.send(encoding.toUint8Array(encoder));
      }

      this.broadcastPresence();

      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.meta || this.meta.status === 'ended') return;
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (!att) return;

    // Binary Yjs frames on control channel
    if (message instanceof ArrayBuffer) {
      const bytes = new Uint8Array(message);
      if (bytes.byteLength === 0) return;
      const decoder = decoding.createDecoder(bytes);
      const msgType = decoding.readVarUint(decoder);

      if (msgType === 0 && isYjsEditor(this.meta.editorType)) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        syncProtocol.readSyncMessage(decoder, encoder, this.ydoc, ws);
        if (encoding.length(encoder) > 1) {
          ws.send(encoding.toUint8Array(encoder));
        }
      } else if (msgType === 1 && isYjsEditor(this.meta.editorType)) {
        // Relay awareness binary update to all other control clients
        this.broadcastBinary('control', bytes, ws);
      }
      return;
    }

    // JSON control/chat/drawio messages
    if (typeof message !== 'string') return;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(data.type ?? '');

    if (type === 'presence:nickname') {
      const nextName = String(data.nickname ?? '').trim().slice(0, 40);
      if (nextName) {
        att.nickname = nextName;
        ws.serializeAttachment(att);
        this.broadcastPresence();
      }
      return;
    }

    if (type === 'chat:send') {
      const text = String(data.text ?? '').trim().slice(0, 4000);
      if (!text) return;
      const now = Date.now();
      this.sql.exec(
        'INSERT INTO chat_messages (sender_id, sender_name, is_admin, text, created_at) VALUES (?, ?, ?, ?, ?)',
        att.sessionId,
        att.nickname,
        att.isAdmin ? 1 : 0,
        text,
        now
      );
      const inserted = this.sql
        .exec<{ id: number }>('SELECT last_insert_rowid() as id')
        .toArray();
      const id = inserted[0]?.id ?? now;
      this.broadcastJson('control', {
        type: 'chat:message',
        message: {
          id,
          senderId: att.sessionId,
          senderName: att.nickname,
          isAdmin: att.isAdmin,
          text,
          createdAt: now,
        },
      });
      return;
    }

    if (type === 'chat:sync') {
      const sinceId = Number(data.sinceId) || 0;
      const rows = this.sql
        .exec<ChatRow>('SELECT * FROM chat_messages WHERE id > ? ORDER BY id ASC LIMIT 200', sinceId)
        .toArray()
        .map((r) => ({
          id: r.id,
          senderId: r.sender_id,
          senderName: r.sender_name,
          isAdmin: r.is_admin === 1,
          text: r.text,
          createdAt: r.created_at,
        }));
      ws.send(JSON.stringify({ type: 'chat:history', messages: rows }));
      return;
    }

    if (type === 'drawio:lock:acquire' && this.meta.editorType === 'drawio') {
      const lock = this.getLockState();
      if (!lock.holderSessionId || lock.holderSessionId === att.sessionId) {
        this.meta.lockSessionId = att.sessionId;
        this.meta.lockName = att.nickname;
        this.meta.lockExpiresAt = Date.now() + DRAWIO_LOCK_TTL_MS;
        this.persistMeta();
        this.broadcastJson('control', { type: 'drawio:lock:state', lock: this.getLockState() });
      }
      return;
    }

    if (type === 'drawio:lock:heartbeat' && this.meta.editorType === 'drawio') {
      if (this.meta.lockSessionId === att.sessionId) {
        this.meta.lockExpiresAt = Date.now() + DRAWIO_LOCK_TTL_MS;
        this.persistMeta();
      }
      return;
    }

    if (type === 'drawio:lock:release' && this.meta.editorType === 'drawio') {
      if (this.meta.lockSessionId === att.sessionId || att.isAdmin) {
        this.meta.lockSessionId = null;
        this.meta.lockName = null;
        this.meta.lockExpiresAt = null;
        this.persistMeta();
        this.broadcastJson('control', { type: 'drawio:lock:state', lock: this.getLockState() });
      }
      return;
    }

    if (type === 'drawio:lock:takeover' && this.meta.editorType === 'drawio') {
      if (att.isAdmin) {
        this.meta.lockSessionId = att.sessionId;
        this.meta.lockName = att.nickname;
        this.meta.lockExpiresAt = Date.now() + DRAWIO_LOCK_TTL_MS;
        this.persistMeta();
        this.broadcastJson('control', { type: 'drawio:lock:state', lock: this.getLockState() });
      }
      return;
    }

    if (type === 'drawio:xml:update' && this.meta.editorType === 'drawio') {
      const lock = this.getLockState();
      if (lock.holderSessionId !== att.sessionId) return;
      const xml = String(data.xml ?? '');
      this.meta.drawioXml = xml;
      this.meta.lockExpiresAt = Date.now() + DRAWIO_LOCK_TTL_MS;
      this.persistMeta();
      this.broadcastJson('control', { type: 'drawio:xml:sync', xml }, ws);
      return;
    }

    if (type === 'room:rename') {
      await this.handleRenameRequest(
        ws,
        att,
        typeof data.name === 'string' ? data.name : '',
        typeof data.saveKey === 'string' ? data.saveKey : ''
      );
      return;
    }

    if (type === 'room:save') {
      await this.handleSaveRequest(ws, att, typeof data.saveKey === 'string' ? data.saveKey : '');
      return;
    }

    if (type === 'admin:kick' && att.isAdmin) {
      const targetSessionId = String(data.sessionId ?? '');
      if (!targetSessionId || targetSessionId === att.sessionId) return;
      for (const sock of this.ctx.getWebSockets()) {
        const sockAtt = sock.deserializeAttachment() as WsAttachment | null;
        if (sockAtt?.sessionId === targetSessionId) {
          try {
            sock.close(4001, 'Removed by administrator');
          } catch {}
        }
      }
      if (this.meta.lockSessionId === targetSessionId) {
        this.meta.lockSessionId = null;
        this.meta.lockName = null;
        this.meta.lockExpiresAt = null;
        this.persistMeta();
        this.broadcastJson('control', { type: 'drawio:lock:state', lock: this.getLockState() });
      }
      this.broadcastPresence();
      return;
    }

    if (type === 'admin:end' && att.isAdmin) {
      await this.withPersistLock(async () => {
        await this.endSession();
        await this.revokeAnonWrite();
      });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (att?.channel === 'control' && this.meta) {
      if (this.meta.lockSessionId === att.sessionId) {
        this.meta.lockSessionId = null;
        this.meta.lockName = null;
        this.meta.lockExpiresAt = null;
        this.persistMeta();
        this.broadcastJson('control', { type: 'drawio:lock:state', lock: this.getLockState() });
      }
      this.broadcastPresence();
    }
    await this.updateIdleAlarm();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
