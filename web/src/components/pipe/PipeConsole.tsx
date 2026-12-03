import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Pause,
  Play,
  PowerOff,
  Radio,
  RotateCcw,
  Send,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE } from '@shared/schemas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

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
    throw new Error('Hex 输入长度必须为偶数个十六进制字符');
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

interface PipeConsoleProps {
  pipeId: string;
  isAdmin: boolean;
  canCreateAnon: boolean;
}

export function PipeConsole({ pipeId, isAdmin, canCreateAnon }: PipeConsoleProps) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'text' | 'hex'>('text');
  const [replay, setReplay] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [rawChunks, setRawChunks] = useState<Uint8Array[]>([]);
  const [writeInput, setWriteInput] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const infoQuery = useQuery({
    queryKey: ['pipe', 'info', pipeId],
    queryFn: async () => {
      const res = await api.pipes[':id'].info.$get({ param: { id: pipeId } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('Failed to load pipe info');
      return res.json();
    },
    refetchInterval: 4000,
  });

  const info = infoQuery.data;

  const startStream = useCallback(() => {
    abortRef.current?.abort();
    if (!info) return;

    const controller = new AbortController();
    abortRef.current = controller;

    const query = info.status === 'closed' ? '?once=1' : replay ? '?replay=1' : '?raw=1';
    fetch(`/pipe/${encodeURIComponent(pipeId)}${query}`, {
      signal: controller.signal,
      headers: { Accept: 'application/octet-stream' },
    })
      .then(async (res) => {
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            setRawChunks((prev) => {
              const next = [...prev, value];
              // Keep browser console view bounded to last 200 chunks
              return next.length > 200 ? next.slice(-200) : next;
            });
          }
        }
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          console.warn('Pipe stream ended:', err);
        }
      });
  }, [info?.id, info?.status, pipeId, replay]);

  useEffect(() => {
    if (!streaming || !info) {
      abortRef.current?.abort();
      return;
    }
    startStream();
    return () => {
      abortRef.current?.abort();
    };
  }, [streaming, startStream, info]);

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
    return new TextDecoder().decode(combinedBytes);
  }, [combinedBytes, mode]);

  async function handleCreateHere() {
    const res = await api.pipes.$post({ json: { id: pipeId } });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(err.error || '创建 Pipe 失败');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
    toast.success(`Pipe "${pipeId}" 已创建`);
  }

  async function handleSend() {
    if (!writeInput.trim()) return;
    setSending(true);
    try {
      const payloadBytes =
        mode === 'hex' ? parseHexInput(writeInput) : new TextEncoder().encode(writeInput);
      const bodyCopy = new Uint8Array(payloadBytes.byteLength);
      bodyCopy.set(payloadBytes);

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
        throw new Error(err.error || `写入失败 (${res.status})`);
      }

      setWriteInput('');
      queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
      toast.success(`已写入 ${payloadBytes.byteLength} 字节`);
    } catch (err) {
      toast.error((err as Error).message || '发送失败');
    } finally {
      setSending(false);
    }
  }

  async function handleClosePipe() {
    const res = await api.admin.pipes[':id'].close.$post({ param: { id: pipeId } });
    if (!res.ok) {
      toast.error('关闭管道失败');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['pipe', 'info', pipeId] });
    await queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    toast.success('管道已关闭并完成 R2 归档');
  }

  async function copyCommand(label: string, cmd: string) {
    await navigator.clipboard.writeText(cmd);
    setCopiedCmd(label);
    toast.success(`已复制 ${label} 命令`);
    setTimeout(() => setCopiedCmd(null), 1500);
  }

  if (infoQuery.isLoading) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          正在连接管道 {pipeId}...
        </CardContent>
      </Card>
    );
  }

  if (!info) {
    return (
      <Card data-testid="pipe-not-found">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-muted-foreground" />
            管道 /{pipeId} 尚未创建
          </CardTitle>
          <CardDescription>
            {isAdmin || canCreateAnon
              ? '点击下方按钮立即初始化该实时流式多播管道。'
              : '当前未开启匿名创建管道权限，请先登录管理员账号。'}
          </CardDescription>
        </CardHeader>
        {isAdmin || canCreateAnon ? (
          <CardContent>
            <Button onClick={handleCreateHere} data-testid="init-pipe-button">
              创建管道 /{pipeId}
            </Button>
          </CardContent>
        ) : null}
      </Card>
    );
  }

  const origin = window.location.origin;
  const pipeUrl = `${origin}/pipe/${encodeURIComponent(info.id)}`;
  const readCmd = `curl -N "${pipeUrl}?replay=1"`;
  const writeCmd = `echo "hello pipe" | curl -X PUT --data-binary @- "${pipeUrl}"`;

  return (
    <div className="space-y-6" data-testid="pipe-console">
      {/* Header Status */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Radio className="h-5 w-5 text-primary" />
                <CardTitle className="font-mono text-xl">/pipe/{info.id}</CardTitle>
                <Badge
                  variant={info.status === 'active' ? 'default' : 'secondary'}
                  data-testid="pipe-status-badge"
                >
                  {info.status === 'active' ? '活跃中' : '已关闭'}
                </Badge>
                {info.isAnon ? <Badge variant="outline">匿名管道</Badge> : null}
              </div>
              <CardDescription>
                累计写入 {formatBytes(info.totalBytesWritten)} · 环形缓冲{' '}
                {formatBytes(info.bufferedBytes)} · 订阅者 {info.activeSubscribers} · 创建于{' '}
                {formatTime(info.createdAt)}
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
                <span className={mode === 'text' ? 'font-semibold text-foreground' : 'text-muted-foreground'}>
                  Text
                </span>
                <Switch
                  checked={mode === 'hex'}
                  onCheckedChange={(checked) => setMode(checked ? 'hex' : 'text')}
                  data-testid="pipe-mode-switch"
                />
                <span className={mode === 'hex' ? 'font-semibold text-foreground' : 'text-muted-foreground'}>
                  Binary (Hex)
                </span>
              </div>

              {isAdmin && info.status === 'active' ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleClosePipe}
                  data-testid="close-pipe-button"
                  className="gap-1.5"
                >
                  <PowerOff className="h-3.5 w-3.5" />
                  关闭并归档
                </Button>
              ) : null}
            </div>
          </div>

          {info.r2Key ? (
            <div className="mt-2 rounded-lg border bg-muted/30 px-3 py-2 font-mono text-xs text-muted-foreground">
              R2 归档对象: {info.r2Key} ({formatBytes(info.r2SizeBytes)})
            </div>
          ) : null}
        </CardHeader>
      </Card>

      {/* curl Snippets */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Terminal className="h-4 w-4 text-primary" />
              CLI 消费 (GET)
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-2">
            <code className="truncate rounded bg-muted px-2.5 py-1.5 font-mono text-xs flex-1">
              {readCmd}
            </code>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => copyCommand('GET', readCmd)}
            >
              {copiedCmd === 'GET' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Terminal className="h-4 w-4 text-primary" />
              CLI 写入 (PUT)
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-2">
            <code className="truncate rounded bg-muted px-2.5 py-1.5 font-mono text-xs flex-1">
              {writeCmd}
            </code>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => copyCommand('PUT', writeCmd)}
            >
              {copiedCmd === 'PUT' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Streaming Read & Write Panels */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">Streaming Read</CardTitle>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  <Label htmlFor="pipe-replay" className="text-xs">
                    Replay
                  </Label>
                  <Switch
                    id="pipe-replay"
                    checked={replay}
                    onCheckedChange={setReplay}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStreaming((s) => !s)}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  {streaming ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {streaming ? '暂停' : '继续'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRawChunks([]);
                    if (streaming) startStream();
                  }}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <RotateCcw className="h-3 w-3" />
                  重连
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRawChunks([])}
                  className="h-7 px-2 text-xs"
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex-1">
            <pre
              data-testid="pipe-read-output"
              className="h-72 overflow-auto rounded-xl border bg-zinc-950 p-3 font-mono text-xs text-zinc-100 whitespace-pre-wrap break-all"
            >
              {renderedOutput || '等待管道数据流...'}
            </pre>
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Streaming Write ({mode === 'hex' ? 'Hex 字节模式' : 'UTF-8 文本模式'})
            </CardTitle>
            <CardDescription>
              {mode === 'hex'
                ? '输入十六进制字节（如 48 65 6c 6c 6f 或 deadbeef），底层按原始二进制发送。'
                : '输入文本块并发送至管道，所有在线订阅端将实时接收。'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            <Textarea
              rows={9}
              value={writeInput}
              disabled={info.status === 'closed' || sending}
              onChange={(e) => setWriteInput(e.target.value)}
              placeholder={
                mode === 'hex' ? '例如: 48 65 6c 6c 6f 0a' : '输入要广播的内容...'
              }
              className="flex-1 font-mono text-xs"
              data-testid="pipe-write-input"
            />
            <div className="flex justify-end">
              <Button
                type="button"
                disabled={info.status === 'closed' || sending || !writeInput.trim()}
                onClick={handleSend}
                data-testid="pipe-send-button"
                className="gap-1.5"
              >
                <Send className="h-4 w-4" />
                {sending ? '发送中...' : '写入管道'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
