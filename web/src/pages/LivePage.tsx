import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  Archive,
  ArrowLeft,
  Check,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileText,
  Link2,
  Loader2,
  Lock,
  MessageSquare,
  Moon,
  MoreVertical,
  Pencil,
  PenTool,
  Power,
  RefreshCw,
  Save,
  ShieldAlert,
  Sun,
  UserX,
  Users,
  Workflow,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { toast } from 'sonner';
import { LiveChatPanel } from '@/components/live/LiveChatPanel';
import type {
  ChatMessage,
  DrawioLockState,
  LiveMember,
  LiveRoomInfo,
  WsStatus,
} from '@/components/live/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMediaQuery } from '@/hooks/use-media-query';
import { t } from '@/i18n/messages/live';
import { tc } from '@/i18n/messages/common';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme';

const LiveMarkdownEditor = lazy(() => import('@/components/live/LiveMarkdownEditor'));
const LiveExcalidrawEditor = lazy(() => import('@/components/live/LiveExcalidrawEditor'));
const ExcalidrawPreview = lazy(() => import('@/components/drop/ExcalidrawPreview'));
const LiveDrawioEditor = lazy(() => import('@/components/live/LiveDrawioEditor'));
const MarkdownViewer = lazy(() => import('@/components/drop/MarkdownViewer'));

const NICKNAME_STORAGE_KEY = 'cf-drop-live-nickname';

interface LivePageProps {
  liveId: string;
  onOpenLogin: () => void;
}

function formatEditorLabel(editorType: LiveRoomInfo['editorType']): string {
  if (editorType === 'markdown') return 'Markdown';
  if (editorType === 'drawio') return 'draw.io';
  if (editorType === 'excalidraw') return 'Excalidraw';
  return t('editorRetired');
}

function guestSaveKeyStorage(liveId: string): string {
  return `cf-drop:live-save-key:${liveId}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function LivePage({ liveId, onOpenLogin }: LivePageProps) {
  const queryClient = useQueryClient();
  const isWideDesktop = useMediaQuery('(min-width: 1024px)');
  const isMobile = !useMediaQuery('(min-width: 768px)');
  const { resolvedTheme, toggleTheme } = useTheme();

  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [ticket, setTicket] = useState<string | null>(() =>
    sessionStorage.getItem(`cf-drop:live-ticket:${liveId}`)
  );
  const [sessionId, setSessionId] = useState<string | null>(() =>
    sessionStorage.getItem(`cf-drop:live-session:${liveId}`)
  );
  const [nickname, setNickname] = useState<string>(
    () =>
      localStorage.getItem(NICKNAME_STORAGE_KEY) || `Guest-${Math.random().toString(36).slice(2, 6)}`
  );
  const [nicknameDraft, setNicknameDraft] = useState(nickname);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [verifyingPassword, setVerifyingPassword] = useState(false);

  const [members, setMembers] = useState<LiveMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(() => isWideDesktop);
  const [unreadCount, setUnreadCount] = useState(0);
  const [endDialogOpen, setEndDialogOpen] = useState(false);

  const prevWideRef = useRef(isWideDesktop);
  useEffect(() => {
    if (prevWideRef.current !== isWideDesktop) {
      prevWideRef.current = isWideDesktop;
      setChatOpen(isWideDesktop);
    }
  }, [isWideDesktop]);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveLocked, setSaveLocked] = useState(false);
  const [hasGuestKey, setHasGuestKey] = useState(() => Boolean(sessionStorage.getItem(guestSaveKeyStorage(liveId))));
  const [fileNameOverride, setFileNameOverride] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [drawioLock, setDrawioLock] = useState<DrawioLockState>({
    holderSessionId: null,
    holderName: null,
    expiresAt: null,
  });
  const [drawioXml, setDrawioXml] = useState('');
  const [endedFallbackText, setEndedFallbackText] = useState<string>('');
  const [activeWs, setActiveWs] = useState<WebSocket | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const lastMsgIdRef = useRef(0);
  const reconnectSuppressedRef = useRef(false);
  const retryAttemptRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const infoQuery = useQuery({
    queryKey: ['live', 'info', liveId],
    queryFn: async (): Promise<
      { kind: 'ok'; info: LiveRoomInfo } | { kind: 'private' } | { kind: 'not_found' }
    > => {
      const res = await api.live[':liveId'].info.$get({ param: { liveId } });
      if (res.status === 403) return { kind: 'private' };
      if (res.status === 404) return { kind: 'not_found' };
      if (!res.ok) throw new Error('Failed to load Live room info');
      const info = (await res.json()) as LiveRoomInfo;
      return { kind: 'ok', info };
    },
    retry: false,
  });

  const roomInfo = infoQuery.data?.kind === 'ok' ? infoQuery.data.info : null;
  const isEnded = wsStatus === 'ended' || roomInfo?.status === 'ended';
  const isKicked = wsStatus === 'kicked';

  // Warn admin before closing tab with unsaved changes
  useEffect(() => {
    if (!roomInfo?.isAdmin || !dirty || isEnded) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [roomInfo?.isAdmin, dirty, isEnded]);

  // Fetch initial file text & archived chat when room is ended
  useEffect(() => {
    if (!roomInfo || roomInfo.status !== 'ended') return;
    setWsStatus('ended');
    if (
      roomInfo.editorType === 'markdown' ||
      roomInfo.editorType === 'excalidraw' ||
      roomInfo.editorType === 'drawio'
    ) {
      fetch(`/f/${encodeURIComponent(roomInfo.recordSlug)}/${roomInfo.relativePath}?raw=1`, {
        credentials: 'include',
      })
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => {
          if (roomInfo.editorType === 'markdown' || roomInfo.editorType === 'excalidraw') {
            setEndedFallbackText(txt);
          }
          else setDrawioXml(txt);
        })
        .catch(() => {});
    }

    if (roomInfo.hasChatArchive) {
      fetch(`/api/live/${encodeURIComponent(liveId)}/chat-archive`, {
        credentials: 'include',
      })
        .then((r) => (r.ok ? r.text() : ''))
        .then((jsonl) => {
          if (!jsonl.trim()) return;
          const parsed = jsonl
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
              try {
                return JSON.parse(line) as ChatMessage;
              } catch {
                return null;
              }
            })
            .filter((item): item is ChatMessage => Boolean(item));
          if (parsed.length > 0) {
            setMessages((prev) => (prev.length > 0 ? prev : parsed));
          }
        })
        .catch(() => {});
    }
  }, [roomInfo?.id, roomInfo?.status, roomInfo?.hasChatArchive, liveId]);

  // Auto-issue ticket when no password is needed (or Admin is logged in)
  useEffect(() => {
    if (!roomInfo || roomInfo.status !== 'active') return;
    if (roomInfo.requiresPassword && !ticket) return;
    if (ticket && sessionId) return;

    api.live[':liveId'].ticket
      .$post({
        param: { liveId },
        json: { nickname },
      })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        sessionStorage.setItem(`cf-drop:live-ticket:${liveId}`, data.ticket);
        sessionStorage.setItem(`cf-drop:live-session:${liveId}`, data.sessionId);
        setTicket(data.ticket);
        setSessionId(data.sessionId);
        if (data.isAdmin && !localStorage.getItem(NICKNAME_STORAGE_KEY)) {
          setNickname(data.nickname);
          setNicknameDraft(data.nickname);
        }
      })
      .catch(() => {});
  }, [roomInfo, ticket, sessionId, liveId]);

  // Connect WebSocket when info is active & ticket/sessionId ready
  useEffect(() => {
    if (!roomInfo || roomInfo.status !== 'active') return;
    if (roomInfo.requiresPassword && !ticket) return;
    if (!sessionId) return;
    if (reconnectSuppressedRef.current) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = new URL(`${proto}//${window.location.host}/live/${encodeURIComponent(liveId)}`);
    wsUrl.searchParams.set('sessionId', sessionId);
    wsUrl.searchParams.set('nickname', nickname);
    if (ticket) wsUrl.searchParams.set('ticket', ticket);

    setWsStatus(retryAttemptRef.current > 0 ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(wsUrl.toString());
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;
    setActiveWs(ws);

    ws.onopen = () => {
      retryAttemptRef.current = 0;
      setWsStatus('connected');
      if (lastMsgIdRef.current > 0) {
        ws.send(JSON.stringify({ type: 'chat:sync', sinceId: lastMsgIdRef.current }));
      }
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type ?? '');
      if (type === 'room:init') {
        setMembers((msg.members as LiveMember[]) ?? []);
        if (msg.lock) setDrawioLock(msg.lock as DrawioLockState);
        if (typeof msg.drawioXml === 'string') setDrawioXml(msg.drawioXml);
        if (typeof msg.lastSavedAt === 'number') setLastSavedAt(msg.lastSavedAt);
        const hist = (msg.chatHistory as ChatMessage[]) ?? [];
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]));
          for (const h of hist) map.set(h.id, h);
          const merged = Array.from(map.values()).sort((a, b) => a.id - b.id);
          if (merged.length > 0) lastMsgIdRef.current = merged[merged.length - 1].id;
          return merged;
        });
      } else if (type === 'presence:list') {
        setMembers((msg.members as LiveMember[]) ?? []);
      } else if (type === 'chat:message') {
        const item = msg.message as ChatMessage;
        setMessages((prev) => {
          if (prev.some((m) => m.id === item.id)) return prev;
          const next = [...prev, item];
          lastMsgIdRef.current = Math.max(lastMsgIdRef.current, item.id);
          return next;
        });
        if (!chatOpenRef.current && item.senderId !== sessionId) {
          setUnreadCount((c) => c + 1);
        }
      } else if (type === 'chat:history') {
        const hist = (msg.messages as ChatMessage[]) ?? [];
        setMessages((prev) => {
          const map = new Map(prev.map((m) => [m.id, m]));
          for (const h of hist) map.set(h.id, h);
          const merged = Array.from(map.values()).sort((a, b) => a.id - b.id);
          if (merged.length > 0) lastMsgIdRef.current = merged[merged.length - 1].id;
          return merged;
        });
      } else if (type === 'drawio:lock:state') {
        setDrawioLock(msg.lock as DrawioLockState);
      } else if (type === 'drawio:xml:sync') {
        if (typeof msg.xml === 'string') setDrawioXml(msg.xml);
      } else if (type === 'room:saved') {
        setSaving(false);
        setDirty(false);
        if (typeof msg.savedAt === 'number') setLastSavedAt(msg.savedAt);
        toast.success(t('savedToR2'));
      } else if (type === 'save:key') {
        if (typeof msg.saveKey === 'string') {
          sessionStorage.setItem(guestSaveKeyStorage(liveId), msg.saveKey);
          setHasGuestKey(true);
        }
      } else if (type === 'save:denied') {
        setSaving(false);
        if (msg.reason === 'locked') {
          setSaveLocked(true);
          setHasGuestKey(false);
          sessionStorage.removeItem(guestSaveKeyStorage(liveId));
          toast.error(t('saveLockedToast'));
        } else {
          setHasGuestKey(false);
          sessionStorage.removeItem(guestSaveKeyStorage(liveId));
          toast.error(t('saveKeyExpired'));
        }
      } else if (type === 'room:renamed') {
        if (typeof msg.fileName === 'string') setFileNameOverride(msg.fileName);
        queryClient.invalidateQueries({ queryKey: ['live', 'info', liveId] });
      } else if (type === 'rename:error') {
        const reasons: Record<string, string> = {
          'invalid-name': t('renameInvalidName'),
          extension: t('renameExtension'),
          exists: t('renameExists'),
          forbidden: t('renameForbidden'),
        };
        toast.error(reasons[String(msg.reason)] ?? t('renameFailed'));
      } else if (type === 'room:ended') {
        reconnectSuppressedRef.current = true;
        setSaving(false);
        setWsStatus('ended');
        setDirty(false);
        queryClient.invalidateQueries({ queryKey: ['live', 'info', liveId] });
        toast.info(t('roomEndedToast'));
      }
    };

    ws.onclose = (ev) => {
      setActiveWs(null);
      wsRef.current = null;
      setSaving(false);

      if (ev.code === 4001) {
        reconnectSuppressedRef.current = true;
        sessionStorage.removeItem(`cf-drop:live-ticket:${liveId}`);
        setTicket(null);
        setWsStatus('kicked');
        return;
      }

      if (ev.code === 4000 || reconnectSuppressedRef.current) {
        reconnectSuppressedRef.current = true;
        setWsStatus('ended');
        queryClient.invalidateQueries({ queryKey: ['live', 'info', liveId] });
        return;
      }

      const attempt = retryAttemptRef.current;
      retryAttemptRef.current = attempt + 1;
      const baseMs = Math.min(15_000, 1000 * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 400);
      setWsStatus('reconnecting');
      retryTimerRef.current = window.setTimeout(() => {
        setReconnectTick((t) => t + 1);
      }, baseMs + jitter);
    };

    return () => {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      ws.onclose = null;
      ws.close();
      wsRef.current = null;
      setActiveWs(null);
    };
  }, [roomInfo?.id, roomInfo?.status, ticket, sessionId, liveId, reconnectTick, queryClient]);

  const handleSave = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || saveLocked) return;
    setSaving(true);
    // Guests present the key the server issued on their first save (kept per browser tab).
    const saveKey = roomInfo?.isAdmin ? '' : (sessionStorage.getItem(guestSaveKeyStorage(liveId)) ?? '');
    ws.send(JSON.stringify({ type: 'room:save', saveKey }));
  }, [roomInfo?.isAdmin, liveId, saveLocked]);

  const commitRename = useCallback(() => {
    setRenaming(false);
    const name = renameDraft.trim();
    const ws = wsRef.current;
    if (!name || !ws || ws.readyState !== WebSocket.OPEN) return;
    const saveKey = roomInfo?.isAdmin ? '' : (sessionStorage.getItem(guestSaveKeyStorage(liveId)) ?? '');
    ws.send(JSON.stringify({ type: 'room:rename', name, saveKey }));
  }, [renameDraft, roomInfo?.isAdmin, liveId]);

  const handleLocalDrawioXmlChange = useCallback((nextXml: string) => {
    setDrawioXml(nextXml);
    setDirty(true);
  }, []);

  // Global Cmd/Ctrl + S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleSave]);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    if (!passwordInput.trim()) {
      setPasswordError(t('passwordRequired'));
      return;
    }
    setVerifyingPassword(true);
    setPasswordError(null);
    const chosenName = nicknameDraft.trim().slice(0, 24) || nickname;
    if (chosenName !== nickname) {
      setNickname(chosenName);
      localStorage.setItem(NICKNAME_STORAGE_KEY, chosenName);
    }

    try {
      const res = await api.live[':liveId'].ticket.$post({
        param: { liveId },
        json: { password: passwordInput, nickname: chosenName },
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        const msg =
          err.error === 'Invalid room password'
            ? t('passwordWrong')
            : err.error || t('passwordWrong');
        setPasswordError(msg);
        return;
      }
      const data = await res.json();
      sessionStorage.setItem(`cf-drop:live-ticket:${liveId}`, data.ticket);
      sessionStorage.setItem(`cf-drop:live-session:${liveId}`, data.sessionId);
      setTicket(data.ticket);
      setSessionId(data.sessionId);
    } catch {
      setPasswordError(t('passwordNetworkError'));
    } finally {
      setVerifyingPassword(false);
    }
  }

  function handleSaveNickname() {
    const trimmed = nicknameDraft.trim().slice(0, 24);
    if (!trimmed) {
      toast.error(t('nicknameEmpty'));
      return;
    }
    setNickname(trimmed);
    localStorage.setItem(NICKNAME_STORAGE_KEY, trimmed);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'presence:nickname', nickname: trimmed }));
    }
    toast.success(t('nicknameUpdated'));
  }

  function handleKickMember(targetSessionId: string) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'admin:kick', sessionId: targetSessionId }));
      toast.success(t('memberRemoved'));
    }
  }

  function handleEndRoom() {
    setEndDialogOpen(false);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'admin:end' }));
    } else {
      api.admin.live[':id'].end.$post({ param: { id: liveId } }).then(() => {
        queryClient.invalidateQueries({ queryKey: ['live', 'info', liveId] });
      });
    }
  }

  async function handleCopyLink() {
    const url = `${window.location.origin}/live/${encodeURIComponent(liveId)}`;
    const ok = await copyText(url);
    if (!ok) {
      toast.error(tc('copyFailed'));
      return;
    }
    setCopiedLink(true);
    toast.success(t('linkCopied'));
    setTimeout(() => setCopiedLink(false), 1800);
  }

  function handleChatOpenChange(next: boolean) {
    setChatOpen(next);
    if (next) setUnreadCount(0);
  }

  if (infoQuery.isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('loadingRoom')}
        </div>
      </div>
    );
  }

  if (infoQuery.isError) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-4">
        <Card className="max-w-md w-full text-center">
          <CardHeader>
            <CardTitle>{t('loadFailedTitle')}</CardTitle>
            <CardDescription>{t('loadFailedDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/">{t('backHome')}</Link>
            </Button>
            <Button size="sm" onClick={() => infoQuery.refetch()} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              {tc('retry')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (infoQuery.data?.kind === 'private') {
    return (
      <div
        data-testid="live-gate-private"
        className="flex h-dvh items-center justify-center bg-background p-4"
      >
        <Card className="max-w-md w-full text-center">
          <CardHeader className="items-center">
            <div className="mb-2 rounded-full bg-muted p-3">
              <ShieldAlert className="h-6 w-6 text-amber-500" />
            </div>
            <CardTitle>{t('privateTitle')}</CardTitle>
            <CardDescription>{t('privateDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-2">
            <Button
              type="button"
              onClick={onOpenLogin}
              data-testid="live-private-login-button"
            >
              {t('adminLogin')}
            </Button>
            <Button asChild variant="outline" data-testid="live-private-home-button">
              <Link href="/">{t('backHome')}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (infoQuery.data?.kind === 'not_found' || !roomInfo) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-4">
        <Card className="max-w-md w-full text-center">
          <CardHeader>
            <CardTitle>{t('notFoundTitle')}</CardTitle>
            <CardDescription>{t('notFoundDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/">{t('backHome')}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (roomInfo.status === 'active' && roomInfo.requiresPassword && !ticket) {
    return (
      <div
        data-testid="live-gate-password"
        className="flex h-dvh items-center justify-center bg-background p-4"
      >
        <Card className="max-w-md w-full">
          <CardHeader>
            <div className="mb-1 flex items-center gap-2">
              <div className="rounded-lg bg-primary/10 p-2 text-primary">
                <Lock className="h-4 w-4" />
              </div>
              <Badge variant="secondary">{roomInfo.fileName}</Badge>
              <Badge variant="outline">{formatEditorLabel(roomInfo.editorType)}</Badge>
            </div>
            <CardTitle>{t('passwordTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoFocus={!isMobile}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (passwordError) setPasswordError(null);
                  }}
                  placeholder={t('passwordPlaceholder')}
                  className="pr-10"
                  data-testid="live-password-input"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <Input
                value={nicknameDraft}
                onChange={(e) => setNicknameDraft(e.target.value)}
                placeholder={t('nicknamePlaceholder')}
                className="text-xs"
              />
              {passwordError ? (
                <p className="text-xs font-medium text-destructive" data-testid="live-password-error">
                  {passwordError}
                </p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button asChild variant="outline" className="sm:w-28">
                  <Link href="/">{t('backHome')}</Link>
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={verifyingPassword}
                  data-testid="live-password-submit"
                >
                  {verifyingPassword ? t('verifying') : t('enterRoom')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isKicked) {
    return (
      <div
        data-testid="live-terminal-kicked"
        className="flex h-dvh items-center justify-center bg-background p-4"
      >
        <Card className="max-w-md w-full text-center">
          <CardHeader className="items-center">
            <div className="mb-2 rounded-full bg-destructive/10 p-3 text-destructive">
              <UserX className="h-6 w-6" />
            </div>
            <CardTitle>{t('kickedTitle')}</CardTitle>
            <CardDescription>{t('kickedDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" data-testid="live-kicked-home-button">
              <Link href="/">{t('backHome')}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const displayFileName = fileNameOverride ?? roomInfo.fileName;
  // Admins always; guests only for anonymously created files while their save key is valid.
  const canRename =
    !isEnded && (roomInfo.isAdmin || (roomInfo.isAnonRecord && hasGuestKey && !saveLocked));

  const EditorIcon =
    roomInfo.editorType === 'markdown'
      ? FileText
      : roomInfo.editorType === 'excalidraw'
        ? PenTool
        : Workflow;

  const statusLabel =
    wsStatus === 'connected'
      ? isMobile
        ? t('statusOnline')
        : t('statusConnected')
      : wsStatus === 'reconnecting'
        ? t('statusReconnecting')
        : wsStatus === 'ended'
          ? t('statusEnded')
          : t('statusConnecting');

  return (
    <div
      data-testid="live-workspace"
      className="h-dvh w-full flex flex-col overflow-hidden overscroll-none bg-background text-foreground"
    >
      {/* Top Collaboration Toolbar */}
      <header className="flex h-12 md:h-13 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-2.5 md:px-4 backdrop-blur z-30">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            data-testid="live-exit-link"
            aria-label={roomInfo.isAdmin ? t('backToAdmin') : t('backHome')}
            title={roomInfo.isAdmin ? t('backToAdmin') : t('backHome')}
          >
            <Link href={roomInfo.isAdmin ? '/admin/live' : '/'}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>

          {renaming ? (
            <Input
              autoFocus
              data-testid="live-filename-input"
              value={renameDraft}
              maxLength={120}
              onChange={(e) => setRenameDraft(e.target.value)}
              onFocus={(e) => {
                const dot = e.target.value.lastIndexOf('.');
                e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
              }}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setRenaming(false);
              }}
              className="h-7 w-[160px] sm:w-[240px] text-sm"
            />
          ) : canRename ? (
            <button
              type="button"
              data-testid="live-filename"
              title={t('clickToRename', { name: displayFileName })}
              onClick={() => {
                setRenameDraft(displayFileName);
                setRenaming(true);
              }}
              className="group flex min-w-0 items-center gap-1 rounded px-1 text-sm font-medium hover:bg-muted"
            >
              <span className="truncate max-w-[110px] sm:max-w-[200px] lg:max-w-[280px]">
                {displayFileName}
              </span>
              <Pencil className="h-3 w-3 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100" />
            </button>
          ) : (
            <span
              data-testid="live-filename"
              title={roomInfo.relativePath}
              className="truncate text-sm font-medium max-w-[120px] sm:max-w-[220px] lg:max-w-[300px]"
            >
              {displayFileName}
            </span>
          )}

          <Badge
            variant="secondary"
            data-testid="live-editor-badge"
            className="hidden sm:inline-flex gap-1 text-xs shrink-0"
          >
            <EditorIcon className="h-3 w-3" />
            {formatEditorLabel(roomInfo.editorType)}
          </Badge>

          <Badge
            variant="outline"
            data-testid="live-ws-status"
            data-status={wsStatus}
            className="gap-1.5 text-xs shrink-0"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                wsStatus === 'connected'
                  ? 'bg-emerald-500'
                  : wsStatus === 'ended'
                    ? 'bg-muted-foreground'
                    : 'bg-amber-500 animate-pulse'
              }`}
            />
            {statusLabel}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
          {/* Presence Popover */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 px-2"
                data-testid="live-presence-trigger"
                aria-label={t('presence')}
                title={t('presence')}
              >
                <Users className="h-3.5 w-3.5" />
                <span className="font-mono text-xs tabular-nums">{members.length || 1}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3" data-testid="live-presence-popover">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">{t('myNickname')}</span>
                  <Badge variant={roomInfo.isAdmin ? 'default' : 'outline'}>
                    {roomInfo.isAdmin ? t('roleAdmin') : t('roleGuest')}
                  </Badge>
                </div>
                <div className="flex gap-1.5">
                  <Input
                    value={nicknameDraft}
                    onChange={(e) => setNicknameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveNickname();
                    }}
                    className="h-8 text-xs"
                    data-testid="live-nickname-input"
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 px-2.5 text-xs"
                    onClick={handleSaveNickname}
                    data-testid="live-nickname-save"
                  >
                    {tc('save')}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5 border-t pt-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {t('membersCount', { n: members.length })}
                </div>
                <div className="max-h-48 space-y-1 overflow-y-auto" data-testid="live-member-list">
                  {members.map((m) => (
                    <div
                      key={m.sessionId}
                      data-testid={`live-member-item-${m.sessionId}`}
                      className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate font-medium">
                          {m.nickname}
                          {m.sessionId === sessionId ? t('selfSuffix') : ''}
                        </span>
                        <Badge variant={m.isAdmin ? 'default' : 'outline'} className="h-4 px-1 text-[10px]">
                          {m.isAdmin ? t('roleAdmin') : t('roleGuest')}
                        </Badge>
                      </div>
                      {roomInfo.isAdmin && !m.isAdmin && m.sessionId !== sessionId ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleKickMember(m.sessionId)}
                          data-testid={`live-kick-button-${m.sessionId}`}
                          className="h-6 px-1.5 text-xs text-destructive hover:bg-destructive/10"
                        >
                          <UserX className="h-3 w-3 mr-1" />
                          {t('kick')}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopyLink}
            data-testid="live-copy-link-button"
            className="hidden md:inline-flex h-8 gap-1.5 px-2.5 text-xs"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                {tc('copied')}
              </>
            ) : (
              <>
                <Link2 className="h-3.5 w-3.5" />
                {t('copyLink')}
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            data-testid="live-theme-toggle"
            className="hidden md:inline-flex h-8 w-8"
            aria-label={t('toggleTheme')}
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <Button
            type="button"
            variant={chatOpen ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => handleChatOpenChange(!chatOpen)}
            data-testid="live-chat-toggle"
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('chat')}</span>
            {unreadCount > 0 ? (
              <span
                data-testid="live-chat-unread-badge"
                className="rounded-full bg-primary px-1.5 text-[10px] font-mono text-primary-foreground"
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            ) : null}
          </Button>

          {!isEnded ? (
            <>
              <span
                data-testid="live-save-status"
                className="hidden sm:inline-flex items-center gap-1 text-xs text-muted-foreground"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {tc('saving')}
                  </>
                ) : dirty ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    {t('unsaved')}
                  </>
                ) : lastSavedAt ? (
                  t('savedAt', { time: dayjs(lastSavedAt).format('HH:mm') })
                ) : (
                  t('synced')
                )}
              </span>

              <Button
                type="button"
                size="sm"
                variant={dirty ? 'default' : 'outline'}
                disabled={wsStatus !== 'connected' || saving || saveLocked}
                onClick={handleSave}
                data-testid="live-save-button"
                aria-label={t('saveToR2')}
                title={
                  saveLocked ? t('saveLockedTitle') : t('saveToR2Shortcut')
                }
                className="relative h-8 gap-1.5 px-2.5 text-xs"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{tc('save')}</span>
                {dirty && !saving ? (
                  <span className="sm:hidden absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500" />
                ) : null}
              </Button>

              {roomInfo.isAdmin ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setEndDialogOpen(true)}
                  data-testid="live-end-room-button"
                  className="hidden md:inline-flex h-8 gap-1.5 px-2.5 text-xs"
                >
                  <Power className="h-3.5 w-3.5" />
                  {t('endRoom')}
                </Button>
              ) : null}
            </>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="md:hidden h-8 w-8"
                aria-label={t('moreActions')}
                data-testid="live-mobile-more-button"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={handleCopyLink}>
                <Link2 className="h-4 w-4 mr-2" />
                {t('copyRoomLink')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleTheme}>
                {resolvedTheme === 'dark' ? (
                  <Sun className="h-4 w-4 mr-2" />
                ) : (
                  <Moon className="h-4 w-4 mr-2" />
                )}
                {t('toggleTheme')}
              </DropdownMenuItem>
              {roomInfo.isAdmin && !isEnded ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setEndDialogOpen(true)}
                    className="text-destructive"
                  >
                    <Power className="h-4 w-4 mr-2" />
                    {t('endAndArchive')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Shared End-Room Confirmation Dialog (Desktop & Mobile) */}
      <AlertDialog open={endDialogOpen} onOpenChange={setEndDialogOpen}>
        <AlertDialogContent data-testid="live-end-room-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('endDialogTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('endDialogDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="live-end-room-cancel">{tc('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="live-end-room-confirm"
              onClick={handleEndRoom}
            >
              {t('confirmEnd')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Main Stage Row */}
      <div className="min-h-0 flex-1 flex overflow-hidden relative">
        <div
          data-testid="live-editor-stage"
          className="min-w-0 min-h-0 flex-1 flex flex-col relative overflow-hidden"
        >
          {wsStatus === 'reconnecting' ? (
            <div
              data-testid="live-reconnect-banner"
              className="shrink-0 border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2"
            >
              <span>{t('reconnectBanner')}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => {
                  retryAttemptRef.current = 0;
                  setReconnectTick((t) => t + 1);
                }}
                data-testid="live-reconnect-now"
              >
                <RefreshCw className="h-3 w-3 mr-1" />
                {t('reconnectNow')}
              </Button>
            </div>
          ) : null}

          {isEnded ? (
            <div
              data-testid="live-ended-banner"
              className="shrink-0 border-b bg-muted px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs md:text-sm"
            >
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-primary" />
                <span>{t('endedBanner')}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  data-testid="live-ended-download-file"
                >
                  <a
                    href={`/f/${encodeURIComponent(roomInfo.recordSlug)}/${roomInfo.relativePath}?raw=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('downloadFile')}
                  </a>
                </Button>
                {roomInfo.hasChatArchive ? (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    data-testid="live-ended-download-chat"
                  >
                    <a
                      href={`/api/live/${encodeURIComponent(liveId)}/chat-archive`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <FileJson className="h-3.5 w-3.5" />
                      {t('chatArchive')}
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          <Suspense
            fallback={
              <div
                data-testid="live-loading-overlay"
                className="flex flex-1 items-center justify-center text-sm text-muted-foreground"
              >
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                {t('loadingEditor', { editor: formatEditorLabel(roomInfo.editorType) })}
              </div>
            }
          >
            {isEnded && roomInfo.editorType === 'markdown' && !activeWs && endedFallbackText ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-8 max-w-4xl mx-auto w-full">
                <MarkdownViewer content={endedFallbackText} />
              </div>
            ) : isEnded && roomInfo.editorType === 'excalidraw' && !activeWs ? (
              <div className="min-h-0 flex-1">
                <ExcalidrawPreview content={endedFallbackText} />
              </div>
            ) : isEnded &&
              roomInfo.editorType !== 'markdown' &&
              roomInfo.editorType !== 'drawio' &&
              roomInfo.editorType !== 'excalidraw' ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center">
                <Card className="max-w-md w-full">
                  <CardHeader>
                    <CardTitle>{t('unsupportedTitle')}</CardTitle>
                    <CardDescription>{t('unsupportedDesc')}</CardDescription>
                  </CardHeader>
                </Card>
              </div>
            ) : roomInfo.editorType === 'markdown' ? (
              <LiveMarkdownEditor
                ws={activeWs}
                nickname={nickname}
                sessionId={sessionId}
                readOnly={isEnded}
                onDirtyChange={setDirty}
                fallbackText={endedFallbackText}
              />
            ) : roomInfo.editorType === 'excalidraw' ? (
              <LiveExcalidrawEditor
                ws={activeWs}
                nickname={nickname}
                sessionId={sessionId}
                readOnly={isEnded}
                onDirtyChange={setDirty}
              />
            ) : (
              <LiveDrawioEditor
                ws={activeWs}
                selfSessionId={sessionId}
                isAdmin={roomInfo.isAdmin}
                readOnly={isEnded}
                fileName={displayFileName}
                lockState={drawioLock}
                xml={drawioXml}
                onLocalXmlChange={handleLocalDrawioXmlChange}
                onAdminSave={handleSave}
              />
            )}
          </Suspense>
        </div>

        <LiveChatPanel
          open={chatOpen}
          onOpenChange={handleChatOpenChange}
          messages={messages}
          selfSessionId={sessionId}
          wsStatus={wsStatus}
          roomEnded={isEnded}
          onSendMessage={(text) => {
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'chat:send', text }));
            }
          }}
        />
      </div>
    </div>
  );
}

export default LivePage;
