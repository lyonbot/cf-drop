import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  Archive,
  ArrowLeft,
  Check,
  Download,
  FileJson,
  FileText,
  Link2,
  Loader2,
  Lock,
  MessageSquare,
  Moon,
  MoreVertical,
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
  AlertDialogTrigger,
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
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme';

const LiveMarkdownEditor = lazy(() => import('@/components/live/LiveMarkdownEditor'));
const LiveTldrawEditor = lazy(() => import('@/components/live/LiveTldrawEditor'));
const LiveDrawioEditor = lazy(() => import('@/components/live/LiveDrawioEditor'));
const MarkdownViewer = lazy(() => import('@/components/drop/MarkdownViewer'));

const NICKNAME_STORAGE_KEY = 'cf-drop-live-nickname';

interface LivePageProps {
  liveId: string;
  onOpenLogin: () => void;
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
    () => localStorage.getItem(NICKNAME_STORAGE_KEY) || `Guest-${Math.random().toString(36).slice(2, 6)}`
  );
  const [nicknameDraft, setNicknameDraft] = useState(nickname);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [verifyingPassword, setVerifyingPassword] = useState(false);

  const [members, setMembers] = useState<LiveMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(() => isWideDesktop);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    setChatOpen(isWideDesktop);
  }, [isWideDesktop]);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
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
    queryFn: async (): Promise<{ kind: 'ok'; info: LiveRoomInfo } | { kind: 'private' } | { kind: 'not_found' }> => {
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

  // Fetch initial file text when room is already ended on arrival
  useEffect(() => {
    if (!roomInfo || roomInfo.status !== 'ended') return;
    setWsStatus('ended');
    if (roomInfo.editorType === 'markdown' || roomInfo.editorType === 'drawio') {
      fetch(`/f/${encodeURIComponent(roomInfo.recordSlug)}/${roomInfo.relativePath}?raw=1`, {
        credentials: 'include',
      })
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => {
          if (roomInfo.editorType === 'markdown') setEndedFallbackText(txt);
          else setDrawioXml(txt);
        })
        .catch(() => {});
    }
  }, [roomInfo?.id, roomInfo?.status]);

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
        toast.success('已保存最新内容至 R2');
      } else if (type === 'room:ended') {
        reconnectSuppressedRef.current = true;
        setWsStatus('ended');
        setDirty(false);
        queryClient.invalidateQueries({ queryKey: ['live', 'info', liveId] });
        toast.info('协作会话已结束并归档');
      }
    };

    ws.onclose = (ev) => {
      setActiveWs(null);
      wsRef.current = null;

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

      // Exponential backoff with jitter (1s, 2s, 4s, 8s, max 15s)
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
  }, [roomInfo?.id, roomInfo?.status, ticket, sessionId, liveId, reconnectTick]);

  const handleSave = useCallback(() => {
    if (!roomInfo?.isAdmin) {
      toast.info('仅管理员可保存至 R2');
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setSaving(true);
    ws.send(JSON.stringify({ type: 'admin:save' }));
  }, [roomInfo?.isAdmin]);

  // Global Cmd/Ctrl + S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    if (!passwordInput.trim()) {
      setPasswordError('请输入房间密码');
      return;
    }
    setVerifyingPassword(true);
    setPasswordError(null);
    try {
      const res = await api.live[':liveId'].ticket.$post({
        param: { liveId },
        json: { password: passwordInput, nickname },
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setPasswordError(err.error || '房间密码错误，请重试');
        return;
      }
      const data = await res.json();
      sessionStorage.setItem(`cf-drop:live-ticket:${liveId}`, data.ticket);
      sessionStorage.setItem(`cf-drop:live-session:${liveId}`, data.sessionId);
      setTicket(data.ticket);
      setSessionId(data.sessionId);
    } catch {
      setPasswordError('网络请求异常，请重试');
    } finally {
      setVerifyingPassword(false);
    }
  }

  function handleSaveNickname() {
    const trimmed = nicknameDraft.trim().slice(0, 24);
    if (!trimmed) {
      toast.error('昵称不能为空');
      return;
    }
    setNickname(trimmed);
    localStorage.setItem(NICKNAME_STORAGE_KEY, trimmed);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'presence:nickname', nickname: trimmed }));
    }
    toast.success('昵称已更新');
  }

  function handleKickMember(targetSessionId: string) {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'admin:kick', sessionId: targetSessionId }));
      toast.success('已移出该成员');
    }
  }

  function handleEndRoom() {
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
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    toast.success('已复制协作房间链接');
    setTimeout(() => setCopiedLink(false), 1800);
  }

  function handleToggleChat() {
    setChatOpen((prev) => {
      const next = !prev;
      if (next) setUnreadCount(0);
      return next;
    });
  }

  // Gate 1: Loading / Not Found
  if (infoQuery.isLoading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载协作房间...
        </div>
      </div>
    );
  }

  // Gate 2: Private Parent Record (403)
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
            <CardTitle>该协作文件已设为私有</CardTitle>
            <CardDescription>
              所属分享记录仅管理员可见，访客暂无法加入此 Live 协作房间。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-2">
            <Button
              type="button"
              onClick={onOpenLogin}
              data-testid="live-private-login-button"
            >
              管理员登录
            </Button>
            <Button asChild variant="outline" data-testid="live-private-home-button">
              <Link href="/">返回首页</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (infoQuery.data?.kind === 'not_found' || !roomInfo) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-4">
        <Card className="max-w-md w-full">
          <CardHeader>
            <CardTitle>协作房间不存在</CardTitle>
            <CardDescription>该 Live 链接无效或所属文件已被删除。</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/">返回首页</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Gate 3: Room Password
  if (roomInfo.status === 'active' && roomInfo.requiresPassword && !ticket) {
    return (
      <div
        data-testid="live-gate-password"
        className="flex h-dvh items-center justify-center bg-background p-4"
      >
        <Card className="max-w-md w-full">
          <CardHeader>
            <div className="mb-2 flex items-center gap-2">
              <div className="rounded-lg bg-primary/10 p-2 text-primary">
                <Lock className="h-4 w-4" />
              </div>
              <Badge variant="secondary">{roomInfo.fileName}</Badge>
              <Badge variant="outline">{roomInfo.editorType}</Badge>
            </div>
            <CardTitle>输入房间加入密码</CardTitle>
            <CardDescription>
              该 Live 协作房间受密码保护，验证后即可参与编辑与讨论。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <Input
                type="password"
                autoFocus
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="请输入房间密码..."
                data-testid="live-password-input"
              />
              {passwordError ? (
                <p className="text-xs font-medium text-destructive" data-testid="live-password-error">
                  {passwordError}
                </p>
              ) : null}
              <Button
                type="submit"
                className="w-full"
                disabled={verifyingPassword}
                data-testid="live-password-submit"
              >
                {verifyingPassword ? '验证中...' : '验证并进入'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Terminal 1: Kicked (4001)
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
            <CardTitle>您已被管理员移出该协作房间</CardTitle>
            <CardDescription>
              您的连接已被终止，自动重连已禁用。如有疑问请联系房间管理员。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" data-testid="live-kicked-home-button">
              <Link href="/">返回首页</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const EditorIcon =
    roomInfo.editorType === 'markdown'
      ? FileText
      : roomInfo.editorType === 'tldraw'
        ? PenTool
        : Workflow;

  const statusLabel =
    wsStatus === 'connected'
      ? isMobile
        ? '在线'
        : '已连接'
      : wsStatus === 'reconnecting'
        ? '重连中'
        : wsStatus === 'ended'
          ? '已结束'
          : '连接中';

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
          >
            <Link href={roomInfo.isAdmin ? '/admin/live' : '/'}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>

          <span
            data-testid="live-filename"
            title={roomInfo.relativePath}
            className="truncate text-sm font-medium max-w-[110px] sm:max-w-[200px] lg:max-w-[280px]"
          >
            {roomInfo.fileName}
          </span>

          <Badge
            variant="secondary"
            data-testid="live-editor-badge"
            className="hidden sm:inline-flex gap-1 text-xs shrink-0"
          >
            <EditorIcon className="h-3 w-3" />
            {roomInfo.editorType}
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
              >
                <Users className="h-3.5 w-3.5" />
                <span className="font-mono text-xs">{members.length || 1}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3" data-testid="live-presence-popover">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-muted-foreground">我的显示昵称</span>
                  <Badge variant={roomInfo.isAdmin ? 'default' : 'outline'}>
                    {roomInfo.isAdmin ? '管理员' : '访客'}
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
                    保存
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5 border-t pt-2">
                <div className="text-xs font-medium text-muted-foreground">
                  在线成员 ({members.length})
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
                          {m.sessionId === sessionId ? ' (我)' : ''}
                        </span>
                        <Badge variant={m.isAdmin ? 'default' : 'outline'} className="h-4 px-1 text-[10px]">
                          {m.isAdmin ? 'Admin' : 'Guest'}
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
                          移出
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Desktop Quick Actions */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopyLink}
            data-testid="live-copy-link-button"
            className="hidden md:inline-flex h-8 gap-1.5 px-2.5 text-xs"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
            复制链接
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            data-testid="live-theme-toggle"
            className="hidden md:inline-flex h-8 w-8"
            aria-label="切换主题"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          {/* Chat Toggle (Always visible on Desktop & Mobile) */}
          <Button
            type="button"
            variant={chatOpen ? 'secondary' : 'outline'}
            size="sm"
            onClick={handleToggleChat}
            data-testid="live-chat-toggle"
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">讨论</span>
            {unreadCount > 0 ? (
              <span
                data-testid="live-chat-unread-badge"
                className="rounded-full bg-primary px-1.5 text-[10px] font-mono text-primary-foreground"
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            ) : null}
          </Button>

          {/* Admin Save & End Room */}
          {roomInfo.isAdmin && !isEnded ? (
            <>
              <span
                data-testid="live-save-status"
                className="hidden lg:inline-flex items-center gap-1 text-xs text-muted-foreground"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    保存中...
                  </>
                ) : dirty ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    有未保存修改
                  </>
                ) : lastSavedAt ? (
                  `已保存 ${dayjs(lastSavedAt).format('HH:mm')}`
                ) : (
                  '已同步'
                )}
              </span>

              <Button
                type="button"
                size="sm"
                disabled={wsStatus !== 'connected' || saving}
                onClick={handleSave}
                data-testid="live-save-button"
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                <Save className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">保存</span>
              </Button>

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    data-testid="live-end-room-button"
                    className="hidden md:inline-flex h-8 gap-1.5 px-2.5 text-xs"
                  >
                    <Power className="h-3.5 w-3.5" />
                    结束房间
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent data-testid="live-end-room-dialog">
                  <AlertDialogHeader>
                    <AlertDialogTitle>结束协作房间？</AlertDialogTitle>
                    <AlertDialogDescription>
                      系统将把当前最新内容写回原文件、归档全部讨论消息为 .jsonl，并立即断开所有在线成员连接（只读归档模式）。此操作不可撤销。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel data-testid="live-end-room-cancel">取消</AlertDialogCancel>
                    <AlertDialogAction data-testid="live-end-room-confirm" onClick={handleEndRoom}>
                      确认结束并归档
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : null}

          {/* Mobile Overflow Menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="md:hidden h-8 w-8"
                data-testid="live-mobile-more-button"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={handleCopyLink}>
                <Link2 className="h-4 w-4 mr-2" />
                复制协作链接
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleTheme}>
                {resolvedTheme === 'dark' ? (
                  <Sun className="h-4 w-4 mr-2" />
                ) : (
                  <Moon className="h-4 w-4 mr-2" />
                )}
                切换主题
              </DropdownMenuItem>
              {roomInfo.isAdmin && !isEnded ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleEndRoom} className="text-destructive">
                    <Power className="h-4 w-4 mr-2" />
                    结束并归档房间
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Main Stage Row */}
      <div className="min-h-0 flex-1 flex overflow-hidden relative">
        <div
          data-testid="live-editor-stage"
          className="min-w-0 min-h-0 flex-1 flex flex-col relative overflow-hidden"
        >
          {/* Reconnecting Banner */}
          {wsStatus === 'reconnecting' ? (
            <div
              data-testid="live-reconnect-banner"
              className="shrink-0 border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2"
            >
              <span>连接已断开，正在尝试重连...（本地编辑保留）</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => setReconnectTick((t) => t + 1)}
                data-testid="live-reconnect-now"
              >
                <RefreshCw className="h-3 w-3 mr-1" />
                立即重连
              </Button>
            </div>
          ) : null}

          {/* Ended Read-Only Banner */}
          {isEnded ? (
            <div
              data-testid="live-ended-banner"
              className="shrink-0 border-b bg-muted px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs md:text-sm"
            >
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-primary" />
                <span>协作会话已结束 — 最新文件已写回存储，当前为只读模式</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant="outline" size="sm" className="h-7 gap-1 text-xs" data-testid="live-ended-download-file">
                  <a
                    href={`/f/${encodeURIComponent(roomInfo.recordSlug)}/${roomInfo.relativePath}?raw=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载最新文件
                  </a>
                </Button>
                {roomInfo.hasChatArchive ? (
                  <Button asChild variant="outline" size="sm" className="h-7 gap-1 text-xs" data-testid="live-ended-download-chat">
                    <a
                      href={`/api/live/${encodeURIComponent(liveId)}/chat-archive`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <FileJson className="h-3.5 w-3.5" />
                      下载讨论记录 (.jsonl)
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Lazy-Loaded Editor Surface */}
          <Suspense
            fallback={
              <div
                data-testid="live-loading-overlay"
                className="flex flex-1 items-center justify-center text-sm text-muted-foreground"
              >
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                正在按需加载 {roomInfo.editorType} 编辑器...
              </div>
            }
          >
            {isEnded && roomInfo.editorType === 'markdown' && !activeWs ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-8 max-w-4xl mx-auto w-full">
                <MarkdownViewer content={endedFallbackText} />
              </div>
            ) : isEnded && roomInfo.editorType === 'tldraw' && !activeWs ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center">
                <Card className="max-w-md w-full">
                  <CardHeader>
                    <CardTitle>tldraw 画布已归档</CardTitle>
                    <CardDescription>
                      最新 .tldr 快照已安全写回 R2 存储，可点击上方按钮下载文件。
                    </CardDescription>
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
            ) : roomInfo.editorType === 'tldraw' ? (
              sessionId ? (
                <LiveTldrawEditor
                  liveId={liveId}
                  ticket={ticket}
                  sessionId={sessionId}
                  nickname={nickname}
                  readOnly={isEnded}
                  onDirtyChange={setDirty}
                />
              ) : null
            ) : (
              <LiveDrawioEditor
                ws={activeWs}
                selfSessionId={sessionId}
                isAdmin={roomInfo.isAdmin}
                readOnly={isEnded}
                fileName={roomInfo.fileName}
                lockState={drawioLock}
                xml={drawioXml}
                onLocalXmlChange={(nextXml) => {
                  setDrawioXml(nextXml);
                  setDirty(true);
                }}
                onAdminSave={handleSave}
              />
            )}
          </Suspense>
        </div>

        {/* Discussion / Chat Panel */}
        <LiveChatPanel
          open={chatOpen}
          onOpenChange={setChatOpen}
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
