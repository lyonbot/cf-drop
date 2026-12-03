import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  PowerOff,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatBytes, formatRelativeTime, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

function sanitizePipePreview(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);
  return cleaned || 'pipe';
}

export function AdminPipesPage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [newPipeId, setNewPipeId] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'closed'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyPipeId, setBusyPipeId] = useState<string | null>(null);

  const pipesQuery = useQuery({
    queryKey: ['admin', 'pipes'],
    queryFn: async () => {
      const res = await api.admin.pipes.$get();
      if (!res.ok) throw new Error('Failed to load pipes');
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.pipes.$post({ json: { id: id || undefined } });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '创建管道失败');
      }
      return res.json();
    },
    onSuccess: (data) => {
      setNewPipeId('');
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      toast.success(
        data.created
          ? `管道 /pipe/${data.id} 已创建`
          : `已打开现有管道 /pipe/${data.id}`
      );
      navigate(`/pipe/${encodeURIComponent(data.id)}`);
    },
    onError: (err) => {
      toast.error((err as Error).message || '创建管道失败');
    },
  });

  const closeMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyPipeId(id);
      const res = await api.admin.pipes[':id'].close.$post({ param: { id } });
      if (!res.ok) throw new Error('关闭管道失败');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('管道已关闭并归档');
    },
    onError: (err) => {
      toast.error((err as Error).message || '关闭管道失败');
    },
    onSettled: () => setBusyPipeId(null),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyPipeId(id);
      const res = await api.admin.pipes[':id'].$delete({ param: { id } });
      if (!res.ok) throw new Error('删除管道失败');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('管道及 R2 归档已删除');
    },
    onError: (err) => {
      toast.error((err as Error).message || '删除管道失败');
    },
    onSettled: () => setBusyPipeId(null),
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate(newPipeId.trim());
  }

  async function copyPipeUrl(id: string) {
    const url = `${window.location.origin}/pipe/${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      toast.success('管道链接已复制');
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      toast.error('复制失败');
    }
  }

  const allItems = pipesQuery.data?.items ?? [];
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...allItems]
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return b.createdAt - a.createdAt;
      })
      .filter((p) => {
        if (statusFilter !== 'all' && p.status !== statusFilter) return false;
        if (q && !p.id.toLowerCase().includes(q) && !(p.r2Key ?? '').toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
  }, [allItems, search, statusFilter]);

  const activeCount = allItems.filter((p) => p.status === 'active').length;
  const closedCount = allItems.length - activeCount;
  const sanitizedPreview = newPipeId.trim() ? sanitizePipePreview(newPipeId) : '';

  return (
    <div className="space-y-5" data-testid="admin-pipes-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">HTTP Pipes</h1>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => pipesQuery.refetch()}
          className="h-8 gap-1.5 text-xs"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', pipesQuery.isFetching && 'animate-spin')} />
          刷新
        </Button>
      </div>

      {/* Quick Create Bar */}
      <Card className="py-4 gap-3">
        <CardContent className="px-4 sm:px-5 space-y-2">
          <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={newPipeId}
              onChange={(e) => setNewPipeId(e.target.value)}
              placeholder="输入管道名称（留空自动生成）"
              className="flex-1 font-mono text-sm"
              data-testid="admin-new-pipe-input"
            />
            <Button
              type="submit"
              disabled={createMutation.isPending}
              data-testid="admin-create-pipe-button"
              className="gap-1.5 shrink-0"
            >
              {createMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              创建并打开
            </Button>
          </form>
          {sanitizedPreview && sanitizedPreview !== newPipeId.trim() ? (
            <p className="text-[11px] text-muted-foreground font-mono">
              规范化路径：/pipe/{sanitizedPreview}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* Pipe List */}
      <Card className="py-4 gap-3">
        <CardHeader className="px-4 sm:px-5 pb-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">全部管道 ({allItems.length})</CardTitle>
            <div className="flex items-center gap-1 rounded-lg border p-0.5 text-xs">
              {(
                [
                  ['all', `全部 (${allItems.length})`],
                  ['active', `活跃 (${activeCount})`],
                  ['closed', `已关闭 (${closedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={cn(
                    'rounded-md px-2.5 py-1 transition-colors',
                    statusFilter === key
                      ? 'bg-primary text-primary-foreground font-medium'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索管道名称..."
              className="h-8 pl-8 pr-8 text-xs font-mono"
            />
            {search ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="px-4 sm:px-5 space-y-2.5">
          {pipesQuery.isLoading ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-xl bg-muted/60" />
              ))}
            </div>
          ) : pipesQuery.isError ? (
            <div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
              <p>加载管道列表失败</p>
              <Button variant="outline" size="sm" onClick={() => pipesQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {allItems.length === 0 ? '暂无管道记录' : '无匹配的管道'}
            </div>
          ) : (
            filteredItems.map((pipe) => {
              const isBusy = busyPipeId === pipe.id;
              return (
                <div
                  key={pipe.id}
                  data-testid={`pipe-row-${pipe.id}`}
                  className="flex flex-col gap-3 rounded-xl border bg-background p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Radio
                        className={cn(
                          'h-4 w-4 shrink-0',
                          pipe.status === 'active' ? 'text-emerald-500' : 'text-muted-foreground'
                        )}
                      />
                      <Link
                        href={`/pipe/${encodeURIComponent(pipe.id)}`}
                        className="font-mono text-sm font-semibold hover:underline truncate"
                      >
                        /pipe/{pipe.id}
                      </Link>
                      <Badge variant={pipe.status === 'active' ? 'default' : 'secondary'}>
                        {pipe.status === 'active' ? '活跃中' : '已关闭'}
                      </Badge>
                      {pipe.isAnon ? <Badge variant="outline">匿名</Badge> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span>写入 {formatBytes(pipe.totalBytesWritten)}</span>
                      {pipe.r2Key ? <span>归档 {formatBytes(pipe.r2SizeBytes)}</span> : null}
                      <span title={formatTime(pipe.createdAt)}>
                        创建于 {formatRelativeTime(pipe.createdAt)}
                      </span>
                      {pipe.closedAt ? (
                        <span title={formatTime(pipe.closedAt)}>
                          关闭于 {formatRelativeTime(pipe.closedAt)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => copyPipeUrl(pipe.id)}
                      className="h-8 gap-1 px-2.5 text-xs"
                    >
                      {copiedId === pipe.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </Button>

                    <Button asChild variant="outline" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                      <Link href={`/pipe/${encodeURIComponent(pipe.id)}`}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        控制台
                      </Link>
                    </Button>

                    {pipe.r2Key && pipe.r2SizeBytes > 0 ? (
                      <Button asChild variant="outline" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                        <a
                          href={`/pipe/${encodeURIComponent(pipe.id)}?once=1`}
                          download={`${pipe.id}.bin`}
                        >
                          <Download className="h-3.5 w-3.5" />
                          归档
                        </a>
                      </Button>
                    ) : null}

                    {pipe.status === 'active' ? (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            className="h-8 gap-1 px-2.5 text-xs"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <PowerOff className="h-3.5 w-3.5" />
                            )}
                            关闭
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>关闭管道 /pipe/{pipe.id}？</AlertDialogTitle>
                            <AlertDialogDescription>
                              关闭后将归档数据至 R2 并终止所有连接。
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>取消</AlertDialogCancel>
                            <AlertDialogAction
                              variant="destructive"
                              onClick={() => closeMutation.mutate(pipe.id)}
                            >
                              确认关闭
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : null}

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={isBusy}
                          aria-label={`删除管道 ${pipe.id}`}
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>删除管道 /pipe/{pipe.id}？</AlertDialogTitle>
                          <AlertDialogDescription>
                            将永久删除管道记录及关联的 R2 归档数据，操作不可恢复。
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>取消</AlertDialogCancel>
                          <AlertDialogAction
                            variant="destructive"
                            onClick={() => deleteMutation.mutate(pipe.id)}
                          >
                            确认删除
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
