export type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'ended' | 'kicked';

export interface LiveMember {
  sessionId: string;
  userId: string;
  nickname: string;
  isAdmin: boolean;
}

export interface ChatMessage {
  id: number;
  senderId: string;
  senderName: string;
  isAdmin: boolean;
  text: string;
  createdAt: number;
}

export interface DrawioLockState {
  holderSessionId: string | null;
  holderName: string | null;
  expiresAt: number | null;
}

export interface LiveRoomInfo {
  id: string;
  editorType: 'markdown' | 'excalidraw' | 'drawio';
  status: 'active' | 'ended';
  requiresPassword: boolean;
  isAdmin: boolean;
  relativePath: string;
  fileName: string;
  recordSlug: string;
  /** File was created by an anonymous uploader: its key holders may rename it. */
  isAnonRecord: boolean;
  sizeBytes: number;
  hasChatArchive: boolean;
  chatSizeBytes: number;
  createdAt: number;
  endedAt: number | null;
}
