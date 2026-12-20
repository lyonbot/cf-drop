import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  Lock,
  Pause,
  Play,
  PowerOff,
  Radio,
  RotateCcw,
  Send,
  Terminal,
  Trash2,
  Upload,
  WrapText,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { toast } from 'sonner';
import { ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE } from '@shared/schemas';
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
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { t } from '@/i18n/messages/pipe';
import { tc } from '@/i18n/messages/common';
import { api } from '@/lib/api';
import { formatBytes, formatRelativeTime, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MB rolling browser preview cap
const CLOSED_PARTIAL_PREVIEW_BYTES = 256 * 1024; // 256 KB partial preview for huge closed archives

function formatHexDump(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += 16) {
    const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + 16));
    const addr = offset.toString(16).padStart(8, '0');
    const hexParts: string[] = [];
    let ascii = '';
    for (let i = 0; i < 16; i++) {
      if (i < slice.byteLength) {
        const b = slice[i];
        hexParts.push(b.toString(16).padStart(2, '0'));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
      }
      if (i === 7) hexParts.push('');
    }
    lines.push(`${addr}  ${hexParts.join(' ')}  |${ascii}|`);
  }
  return lines.join('\n');
}

function parseHexInput(input: string): Uint8Array {
  const cleaned = input.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) {
    throw new Error(t('hexOddLength'));
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type StreamState = 'idle' | 'connecting' | 'live' | 'paused' | 'ended' | 'error';

interface PipeConsoleProps {
  pipeId: string;
  isAdmin: boolean;
  canCreateAnon: boolean;
  configLoading?: boolean;
  onOpenLogin?: () => void;
}

export function PipeConsole({
  pipeId,
  isAdmin,
  canCreateAnon,
  configLoading = false,
  onOpenLogin,
}: PipeConsoleProps) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'text' | 'hex'>('text');
  const [replay, setReplay] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [streamState, setStreamState] = useState<StreamState>('idle');
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [rawChunks, setRawChunks] = useState<Uint8Array[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [writeInput, setWriteInput] = useState('');
  const [appendNewline, setAppendNewline] = useState(false);
  const [enterToSend, setEnterToSend] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showCliBar, setShowCliBar] = useState(false);
  const [creatingHere, setCreatingHere] = useState(false);
  const [closingPipe, setClosingPipe] = useState(false);
  const [sending, setSending] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [largeArchiveRequested, setLargeArchiveRequested] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const outputRef = useRef<HTMLPreElement | null>(null);
  const fileUploadRef = useRef<HTMLInputElement | null>(null);

  const infoQuery = useQuery({
    queryKey: ['pipe', 'info', pipeId],
    queryFn: async () => {
      const res = await api.pipes[':id'].info.$get({ param: { id: pipeId } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('Failed to load pipe info');
      return res.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.status === 'closed' ? false : 4000;
    },
  });

  const info = infoQuery.data;
  const infoId = info?.id;
  const infoStatus = info?.status;
  const infoR2Size = info?.r2SizeBytes ?? 0;
  const isLargeClosedArchive = infoStatus === 'closed' && infoR2Size > MAX_PREVIEW_BYTES;

  const appendChunk = useCallback((chunk: Uint8Array) => {
    setRawChunks((prev) => {
      const next = [...prev, chunk];
      let total = next.reduce((acc, c) => acc + c.byteLength, 0);
      let didTrim = false;
      while (total > MAX_PREVIEW_BYTES && next.length > 1) {
        const shifted = next.shift()!;
        total -= shifted.byteLength;
        didTrim = true;
      }
      if (didTrim) setTruncated(true);
      return next;
    });
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    if (!infoId || !infoStatus) {
      setStreamState('idle');
      return;
    }

    if (isLargeClosedArchive && !largeArchiveRequested) {
      setStreamState('ended');
      return;
    }

    if (!streaming && infoStatus === 'active') {
      setStreamState('paused');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    // Clear previous buffer when opening a replay or closed archive snapshot so history never duplicates
    if (infoStatus === 'closed' || replay) {
      setRawChunks([]);
      setTruncated(false);
    }

    setStreamState('connecting');
    const query = infoStatus === 'closed' ? '?once=1' : replay ? '?replay=1' : '?raw=1';
    const headers: Record<string, string> = { Accept: 'application/octet-stream' };
    if (isLargeClosedArchive) {
      headers.Range = `bytes=0-${CLOSED_PARTIAL_PREVIEW_BYTES - 1}`;
      setTruncated(true);
    }

    fetch(`/pipe/${encodeURIComponent(pipeId)}${query}`, {
      signal: controller.signal,
      headers,
    })
      .then(async (res) => {
        if (!res.ok || !res.body) {
          setStreamState('error');
          return;
        }
        setStreamState(infoStatus === 'closed' ? 'ended' : 'live');
        const reader = res.body.getReader();
        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            if (!controller.signal.aborted) {
              setStreamState('ended');
              void queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
            }
            break;
          }
          if (value && value.byteLength > 0) {
            appendChunk(value);
          }
        }
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setStreamState('error');
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    pipeId,
    infoId,
    infoStatus,
    isLargeClosedArchive,
    largeArchiveRequested,
    replay,
    streaming,
    reconnectNonce,
    appendChunk,
    queryClient,
  ]);

  const combinedBytes = useMemo(() => {
    const total = rawChunks.reduce((acc, c) => acc + c.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of rawChunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }, [rawChunks]);

  const renderedOutput = useMemo(() => {
    if (combinedBytes.byteLength === 0) return '';
    if (mode === 'hex') return formatHexDump(combinedBytes);
    return new TextDecoder('utf-8', { fatal: false }).decode(combinedBytes);
  }, [combinedBytes, mode]);

  // Auto-scroll to bottom when new output arrives
  useEffect(() => {
    if (!autoScroll || !outputRef.current) return;
    outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [renderedOutput, autoScroll]);

  function handleOutputScroll() {
    const el = outputRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom > 36 && autoScroll) {
      setAutoScroll(false);
    } else if (distanceFromBottom <= 12 && !autoScroll) {
      setAutoScroll(true);
    }
  }

  const writeValidation = useMemo(() => {
    if (!writeInput) return { bytes: 0, error: null as string | null };
    if (mode === 'hex') {
      try {
        const parsed = parseHexInput(writeInput);
        return { bytes: parsed.byteLength, error: null as string | null };
      } catch (err) {
        return { bytes: 0, error: (err as Error).message };
      }
    }
    const textToSend = appendNewline ? `${writeInput}\n` : writeInput;
    return { bytes: new TextEncoder().encode(textToSend).byteLength, error: null as string | null };
  }, [writeInput, mode, appendNewline]);

  async function handleCreateHere() {
    if (creatingHere) return;
    setCreatingHere(true);
    try {
      const res = await api.pipes.$post({ json: { id: pipeId } });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(err.error || t('createPipeFailed'));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
      toast.success(t('pipeCreated', { id: pipeId }));
    } catch {
      toast.error(t('createFailed'));
    } finally {
      setCreatingHere(false);
    }
  }

  async function putBytesToPipe(bytes: Uint8Array): Promise<boolean> {
    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);
    const res = await fetch(`/pipe/${encodeURIComponent(pipeId)}`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/octet-stream',
        [ADMIN_CSRF_HEADER]: ADMIN_CSRF_VALUE,
      },
      body: new Blob([bodyCopy]),
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || t('writeFailed', { status: res.status }));
    }
    return true;
  }

  async function handleSend() {
    if (writeInput.length === 0 || writeValidation.error || sending) return;
    setSending(true);
    try {
      const payloadBytes =
        mode === 'hex'
          ? parseHexInput(writeInput)
          : new TextEncoder().encode(appendNewline ? `${writeInput}\n` : writeInput);
      await putBytesToPipe(payloadBytes);
      setWriteInput('');
      void queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
      toast.success(t('writtenBytes', { size: formatBytes(payloadBytes.byteLength) }));
    } catch (err) {
      toast.error((err as Error).message || t('sendFailed'));
    } finally {
      setSending(false);
    }
  }

  async function handleFileWrite(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSending(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      await putBytesToPipe(buf);
      void queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
      toast.success(t('fileWritten', { name: file.name, size: formatBytes(buf.byteLength) }));
    } catch (err) {
      toast.error((err as Error).message || t('writeFileFailed'));
    } finally {
      setSending(false);
    }
  }

  async function handleClosePipe() {
    if (closingPipe) return;
    setClosingPipe(true);
    try {
      const res = await api.admin.pipes[':id'].close.$post({ param: { id: pipeId } });
      if (!res.ok) {
        toast.error(t('closePipeFailed'));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(t('pipeClosedArchived'));
    } catch {
      toast.error(t('closePipeFailed'));
    } finally {
      setClosingPipe(false);
    }
  }

  async function handleCopy(key: string, value: string, label: string) {
    const ok = await copyText(value);
    if (!ok) {
      toast.error(tc('copyFailed'));
      return;
    }
    setCopiedKey(key);
    toast.success(label);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  }

  function handleWriteKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (enterToSend && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSend();
    }
  }

  if (infoQuery.isLoading || configLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('connecting')}
        </CardContent>
      </Card>
    );
  }

  if (infoQuery.isError) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <p className="text-sm text-muted-foreground">{t('loadInfoFailed')}</p>
          <Button variant="outline" size="sm" onClick={() => infoQuery.refetch()}>
            {tc('retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!info) {
    return (
      <Card data-testid="pipe-not-found" className="py-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Radio className="h-5 w-5 text-muted-foreground" />
            {t('notCreatedTitle', { id: pipeId })}
          </CardTitle>
          <CardDescription>
            {isAdmin || canCreateAnon
              ? t('notCreatedCanCreate')
              : t('notCreatedNoAnon')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          {isAdmin || canCreateAnon ? (
            <Button
              onClick={handleCreateHere}
              disabled={creatingHere}
              data-testid="init-pipe-button"
              className="gap-1.5"
            >
              {creatingHere ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {t('createHere', { id: pipeId })}
            </Button>
          ) : onOpenLogin ? (
            <Button variant="outline" onClick={onOpenLogin} className="gap-1.5">
              <Lock className="h-4 w-4" />
              {t('adminLogin')}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  const origin = window.location.origin;
  const pipeUrl = `${origin}/pipe/${encodeURIComponent(info.id)}`;
  const readReplayCmd = `curl -N "${pipeUrl}?replay=1"`;
  const readRawCmd = `curl -N "${pipeUrl}?raw=1"`;
  const writeCmd = `echo "hello pipe" | curl -X PUT --data-binary @- "${pipeUrl}"`;
  const downloadCmd = `curl -L "${pipeUrl}?once=1" -o "${info.id}.bin"`;

  const statusIndicator =
    streamState === 'live'
      ? { color: 'bg-emerald-500 animate-pulse', text: t('statusLive') }
      : streamState === 'connecting'
        ? { color: 'bg-amber-500 animate-pulse', text: t('statusConnecting') }
        : streamState === 'paused'
          ? { color: 'bg-amber-500', text: t('statusPaused') }
          : streamState === 'error'
            ? { color: 'bg-destructive', text: t('statusError') }
            : { color: 'bg-muted-foreground/50', text: t('statusEnded') };

  return (
    <div className="space-y-4" data-testid="pipe-console">
      {/* Compact Header + Telemetry */}
      <Card className="py-4 gap-3">
        <CardHeader className="px-4 sm:px-5 pb-0 space-y-2.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={cn('h-2.5 w-2.5 shrink-0 rounded-full', statusIndicator.color)}
                title={statusIndicator.text}
              />
              <h1 className="font-mono text-lg font-bold tracking-tight truncate">
                /pipe/{info.id}
              </h1>
              <Badge
                variant={info.status === 'active' ? 'default' : 'secondary'}
                data-testid="pipe-status-badge"
                className="text-xs"
              >
                {info.status === 'active' ? t('statusActive') : t('statusClosed')}
              </Badge>
              {info.isAnon ? (
                <Badge variant="outline" className="text-xs">
                  {t('anonymous')}
                </Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">{statusIndicator.text}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleCopy('url', pipeUrl, t('linkCopied'))}
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                {copiedKey === 'url' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {t('copyLink')}
              </Button>

              <Button
                type="button"
                variant={showCliBar ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setShowCliBar((v) => !v)}
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                <Terminal className="h-3.5 w-3.5" />
                CLI
                {showCliBar ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </Button>

              <div className="flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs">
                <span className={mode === 'text' ? 'font-semibold' : 'text-muted-foreground'}>
                  Text
                </span>
                <Switch
                  checked={mode === 'hex'}
                  onCheckedChange={(checked) => setMode(checked ? 'hex' : 'text')}
                  data-testid="pipe-mode-switch"
                />
                <span className={mode === 'hex' ? 'font-semibold' : 'text-muted-foreground'}>
                  Hex
                </span>
              </div>

              {isAdmin && info.status === 'active' ? (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={closingPipe}
                      data-testid="close-pipe-button"
                      className="h-8 gap-1.5 px-2.5 text-xs"
                    >
                      {closingPipe ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <PowerOff className="h-3.5 w-3.5" />
                      )}
                      {t('closeAndArchive')}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t('closeConfirmTitle')}</AlertDialogTitle>
                      <AlertDialogDescription>
                        {t('closeConfirmDesc', { id: info.id })}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{tc('cancel')}</AlertDialogCancel>
                      <AlertDialogAction
                        variant="destructive"
                        data-testid="confirm-close-pipe-button"
                        onClick={handleClosePipe}
                      >
                        {t('confirmClose')}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : null}
            </div>
          </div>

          {/* Telemetry Row */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>{t('written', { size: formatBytes(info.totalBytesWritten) })}</span>
            <span>{t('buffered', { size: formatBytes(info.bufferedBytes) })}</span>
            <span>
              {t('online', { writers: info.activeWriters, subscribers: info.activeSubscribers })}
            </span>
            <span title={formatTime(info.createdAt)}>
              {t('createdAt', { time: formatRelativeTime(info.createdAt) })}
            </span>
            {info.r2Key ? (
              <a
                href={`/pipe/${encodeURIComponent(info.id)}?once=1`}
                download={`${info.id}.bin`}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <Download className="h-3 w-3" />
                {t('downloadArchive', { size: formatBytes(info.r2SizeBytes) })}
              </a>
            ) : null}
          </div>

          {/* Collapsible CLI Commands */}
          {showCliBar ? (
            <Tabs defaultValue="replay" className="rounded-lg border bg-muted/30 p-3 gap-2">
              <TabsList className="h-8">
                <TabsTrigger value="replay" className="text-xs px-2.5">
                  {t('tabReplay')}
                </TabsTrigger>
                <TabsTrigger value="tail" className="text-xs px-2.5">
                  {t('tabTail')}
                </TabsTrigger>
                <TabsTrigger value="put" className="text-xs px-2.5">
                  {t('tabPut')}
                </TabsTrigger>
                <TabsTrigger value="once" className="text-xs px-2.5">
                  {t('tabOnce')}
                </TabsTrigger>
              </TabsList>
              {(
                [
                  ['replay', readReplayCmd],
                  ['tail', readRawCmd],
                  ['put', writeCmd],
                  ['once', downloadCmd],
                ] as const
              ).map(([tabKey, cmd]) => (
                <TabsContent key={tabKey} value={tabKey} className="mt-0">
                  <div className="flex items-center gap-2">
                    <code className="flex-1 overflow-x-auto whitespace-nowrap rounded bg-background px-2.5 py-1.5 font-mono text-xs border">
                      {cmd}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('copyCommand')}
                      onClick={() => handleCopy(tabKey, cmd, t('commandCopied'))}
                      className="h-8 w-8 shrink-0"
                    >
                      {copiedKey === tabKey ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </TabsContent>
              ))}
            </Tabs>
          ) : null}
        </CardHeader>
      </Card>

      {/* Main Full-Width Streaming Terminal */}
      <Card className="overflow-hidden py-0 gap-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium">{t('outputTitle')}</span>
            <span className="tabular-nums text-muted-foreground">
              ({formatBytes(combinedBytes.byteLength)})
            </span>
            {truncated ? (
              <Badge variant="outline" className="h-5 text-[10px] text-amber-600">
                {isLargeClosedArchive ? t('truncatedLarge') : t('truncatedRecent')}
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {info.status === 'active' ? (
              <>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-muted select-none">
                  <Switch
                    id="pipe-replay"
                    checked={replay}
                    onCheckedChange={setReplay}
                  />
                  <Label htmlFor="pipe-replay" className="cursor-pointer text-xs">
                    {t('replayHistory')}
                  </Label>
                </label>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStreaming((s) => !s)}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  {streaming ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {streaming ? t('pause') : t('resume')}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setReconnectNonce((n) => n + 1)}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t('reconnect')}
                </Button>
              </>
            ) : null}

            {mode === 'text' ? (
              <Button
                type="button"
                variant={wrapLines ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setWrapLines((w) => !w)}
                className="h-7 gap-1 px-2 text-xs"
                title={t('toggleWrap')}
              >
                <WrapText className="h-3 w-3" />
                {t('wrap')}
              </Button>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!renderedOutput}
              onClick={() => handleCopy('output', renderedOutput, t('outputCopied'))}
              className="h-7 gap-1 px-2 text-xs"
            >
              {copiedKey === 'output' ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {tc('copy')}
            </Button>

            <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
              <a href={`/pipe/${encodeURIComponent(info.id)}?once=1`} download={`${info.id}.bin`}>
                <Download className="h-3 w-3" />
                {t('snapshot')}
              </a>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('clearOutput')}
              title={t('clearOutput')}
              onClick={() => {
                setRawChunks([]);
                setTruncated(false);
              }}
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="relative">
          {isLargeClosedArchive && !largeArchiveRequested ? (
            <div className="flex h-[320px] flex-col items-center justify-center gap-3 bg-zinc-950 p-6 text-center text-zinc-200">
              <p className="text-sm font-medium">
                {t('largeArchive', { size: formatBytes(info.r2SizeBytes) })}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setLargeArchiveRequested(true)}
                >
                  {t('previewHead')}
                </Button>
                <Button asChild size="sm" className="gap-1.5">
                  <a
                    href={`/pipe/${encodeURIComponent(info.id)}?once=1`}
                    download={`${info.id}.bin`}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('downloadFullArchive')}
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <pre
              ref={outputRef}
              onScroll={handleOutputScroll}
              data-testid="pipe-read-output"
              className={cn(
                'h-[380px] sm:h-[440px] overflow-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100',
                mode === 'hex'
                  ? 'whitespace-pre'
                  : wrapLines
                    ? 'whitespace-pre-wrap break-all'
                    : 'whitespace-pre'
              )}
            >
              {renderedOutput || (
                <span className="text-zinc-500">
                  {info.status === 'closed'
                    ? t('emptyArchive')
                    : t('waiting')}
                </span>
              )}
            </pre>
          )}

          {!autoScroll && renderedOutput ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setAutoScroll(true);
                if (outputRef.current) {
                  outputRef.current.scrollTop = outputRef.current.scrollHeight;
                }
              }}
              className="absolute bottom-3 right-4 h-7 gap-1 rounded-full shadow-md text-xs"
            >
              <ArrowDown className="h-3 w-3" />
              {t('latest')}
            </Button>
          ) : null}
        </div>

        {/* Docked Write Composer */}
        {info.status === 'active' ? (
          <div className="border-t bg-card p-3 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {mode === 'hex' ? t('sendHex') : t('sendText')}
                </span>
                {writeValidation.error ? (
                  <span className="text-destructive">{writeValidation.error}</span>
                ) : writeInput ? (
                  <span className="tabular-nums text-muted-foreground">
                    {formatBytes(writeValidation.bytes)}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {mode === 'text' ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground select-none">
                    <Switch
                      checked={appendNewline}
                      onCheckedChange={setAppendNewline}
                    />
                    <span>{t('appendNewline')}</span>
                  </label>
                ) : null}

                <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground select-none">
                  <Switch
                    checked={enterToSend}
                    onCheckedChange={setEnterToSend}
                  />
                  <span>{t('enterToSend')}</span>
                </label>

                <input
                  ref={fileUploadRef}
                  type="file"
                  className="hidden"
                  onChange={handleFileWrite}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={sending}
                  onClick={() => fileUploadRef.current?.click()}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <Upload className="h-3 w-3" />
                  {t('sendFile')}
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Textarea
                rows={3}
                value={writeInput}
                disabled={sending}
                onChange={(e) => setWriteInput(e.target.value)}
                onKeyDown={handleWriteKeyDown}
                placeholder={
                  mode === 'hex'
                    ? t('hexPlaceholder')
                    : enterToSend
                      ? t('placeholderEnter')
                      : t('placeholderCmdEnter')
                }
                className="min-h-[76px] flex-1 resize-y font-mono text-xs"
                data-testid="pipe-write-input"
              />
              <Button
                type="button"
                disabled={
                  sending || writeInput.length === 0 || Boolean(writeValidation.error)
                }
                onClick={handleSend}
                data-testid="pipe-send-button"
                className="h-9 shrink-0 gap-1.5 px-4"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {sending ? t('sending') : t('writeToPipe')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="border-t bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            {t('closedNotice')}
          </div>
        )}
      </Card>
    </div>
  );
}
