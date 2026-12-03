import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  Lock,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';
import type { EditorType } from '@shared/schemas';
import { ResponsiveModal } from '@/components/layout/ResponsiveModal';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

function inferEditorType(path: string): EditorType | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return 'markdown';
  }
  if (lower.endsWith('.tldr')) return 'tldraw';
  if (lower.endsWith('.drawio') || lower.endsWith('.xml')) return 'drawio';
  return null;
}

export function AdminDropsPage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'created_at' | 'size'>('created_at');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [liveTarget, setLiveTarget] = useState<{
    fileItemId: string;
    relativePath: string;
    editorType: EditorType;
  } | null>(null);
  const [livePassword, setLivePassword] = useState('');

  const startLiveMutation = useMutation({
    mutationFn: async (input: {
      fileItemId: string;
      editorType: EditorType;
      password?: string;
    }) => {
      const res = await api.admin.live.$post({ json: input });
      const data = await res.json();
      if (!res.ok) {
        const errData = data as { error?: string; existingLiveId?: string };
        if (res.status === 409 && errData.existingLiveId) {
          return { liveId: errData.existingLiveId, existed: true };
        }
        throw new Error(errData.error || '发起 Live 失败');
      }
      return { liveId: (data as { liveId: string }).liveId, existed: false };
    },
    onSuccess: (data) => {
      setLiveTarget(null);
      setLivePassword('');
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      toast.success(data.existed ? '已进入现有协作房间' : '已创建 Live 协作房间');
      navigate(`/live/${data.liveId}`);
    },
    onError: (err) => {
      toast.error((err as Error).message || '发起 Live 失败');
    },
  });

  const recordsQuery = useQuery({
    queryKey: ['admin', 'records', search, sortBy],
    queryFn: async () => {
      const res = await api.admin.records.$get({
        query: {
          q: search,
          sort: sortBy,
          order: 'desc',
        },
      });
      if (!res.ok) throw new Error('Failed to load records');
      return res.json();
    },
  });

  const patchMutation = useMutation({
    mutationFn: async (input: { id: string; isPublic: boolean }) => {
      const res = await api.admin.records[':id'].$patch({
        param: { id: input.id },
        json: { isPublic: input.isPublic },
      });
      if (!res.ok) throw new Error('Failed to update visibility');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      toast.success('访问权限已更新');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.admin.records['batch-delete'].$post({
        json: { ids },
      });
      if (!res.ok) throw new Error('Failed to delete records');
      return res.json();
    },
    onSuccess: (data) => {
      setSelectedIds([]);
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(`已删除 ${data.deletedCount} 条记录，清理 ${data.deletedR2Keys} 个 R2 对象`);
    },
  });

  const items = recordsQuery.data?.items ?? [];
  const allSelected = items.length > 0 && selectedIds.length === items.length;

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((item) => item.id));
    }
  }

  function handleBatchTarball() {
    if (selectedIds.length === 0) return;
    const url = `/api/admin/records/tarball?ids=${encodeURIComponent(selectedIds.join(','))}`;
    window.open(url, '_blank');
  }

  return (
    <div className="space-y-6" data-testid="admin-drops-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">文件与文本分享</h1>
          <p className="text-sm text-muted-foreground">
            管理全部上传批次、切换公开/私有状态、批量 Tarball 打包下载或级联清理
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => recordsQuery.refetch()}
          className="gap-1.5 self-start"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-1 items-center gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索 slug、文件名或备注..."
                  className="pl-9"
                  data-testid="drops-search-input"
                />
              </div>
              <Select
                value={sortBy}
                onValueChange={(val) => setSortBy(val as 'created_at' | 'size')}
              >
                <SelectTrigger className="w-36" data-testid="drops-sort-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="created_at">最新创建</SelectItem>
                  <SelectItem value="size">体积最大</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {selectedIds.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">已选 {selectedIds.length} 项</Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleBatchTarball}
                  data-testid="batch-tarball-button"
                  className="gap-1.5"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  打包下载 (.tar)
                </Button>

                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      data-testid="batch-delete-button"
                      className="gap-1.5"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      批量删除
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>确认批量删除？</AlertDialogTitle>
                      <AlertDialogDescription>
                        将永久删除所选 {selectedIds.length} 条记录及关联的 R2 文件与 Live 讨论区归档，操作不可恢复。
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>取消</AlertDialogCancel>
                      <AlertDialogAction
                        data-testid="confirm-batch-delete"
                        onClick={() => deleteMutation.mutate(selectedIds)}
                      >
                        确认删除
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {items.length > 0 ? (
            <div className="flex items-center gap-2 border-b pb-2 text-xs text-muted-foreground">
              <Checkbox
                checked={allSelected}
                onCheckedChange={toggleAll}
                data-testid="select-all-records"
              />
              <span>全选当前列表 ({items.length})</span>
            </div>
          ) : null}

          {recordsQuery.isLoading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">加载中...</div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              暂无匹配的分享记录
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((record) => {
                const expanded = Boolean(expandedIds[record.id]);
                const checked = selectedIds.includes(record.id);
                const shareHref = `/f/${record.slug}`;
                return (
                  <div
                    key={record.id}
                    data-testid={`record-row-${record.slug}`}
                    className="rounded-xl border bg-background p-4 transition-colors hover:bg-muted/20"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-3 min-w-0">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleSelect(record.id)}
                          className="mt-1"
                          data-testid={`select-record-${record.slug}`}
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedIds((prev) => ({ ...prev, [record.id]: !expanded }))
                              }
                              className="flex items-center gap-1 font-mono text-sm font-semibold hover:text-primary"
                            >
                              {expanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                              /f/{record.slug}
                            </button>
                            <Badge variant="secondary">{formatBytes(record.totalSize)}</Badge>
                            <Badge variant="outline">{record.files.length} 文件</Badge>
                            {record.isAnon ? <Badge variant="outline">匿名投递</Badge> : null}
                          </div>
                          {record.note ? (
                            <p className="truncate text-xs text-muted-foreground">{record.note}</p>
                          ) : null}
                          <p className="text-[11px] text-muted-foreground">
                            创建于 {formatTime(record.createdAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs">
                          {record.isPublic ? (
                            <Globe className="h-3.5 w-3.5 text-primary" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 text-amber-500" />
                          )}
                          <span>{record.isPublic ? '公开' : '私有'}</span>
                          <Switch
                            checked={record.isPublic}
                            data-testid={`toggle-public-${record.slug}`}
                            onCheckedChange={(val) =>
                              patchMutation.mutate({ id: record.id, isPublic: val })
                            }
                          />
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            await navigator.clipboard.writeText(
                              `${window.location.origin}${shareHref}`
                            );
                            toast.success('链接已复制');
                          }}
                          className="h-8 gap-1 px-2.5 text-xs"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          复制
                        </Button>

                        <Button asChild variant="outline" size="sm" className="h-8 gap-1 px-2.5 text-xs">
                          <a href={shareHref} target="_blank" rel="noreferrer">
                            <ExternalLink className="h-3.5 w-3.5" />
                            访问
                          </a>
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid={`delete-record-${record.slug}`}
                          onClick={() => deleteMutation.mutate([record.id])}
                          className="h-8 px-2 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {expanded && record.files.length > 0 ? (
                      <div className="mt-3 space-y-1.5 border-t pt-3">
                        {record.files.map((file) => {
                          const inferredEditor = inferEditorType(file.relativePath);
                          return (
                            <div
                              key={file.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-1.5 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="truncate font-mono">{file.relativePath}</span>
                                <span className="text-muted-foreground">({formatBytes(file.sizeBytes)})</span>
                              </div>
                              <div className="flex items-center gap-2">
                                {file.activeLiveId ? (
                                  <Button asChild variant="secondary" size="sm" className="h-7 gap-1 px-2 text-xs">
                                    <Link href={`/live/${file.activeLiveId}`}>
                                      <Activity className="h-3 w-3 text-emerald-500" />
                                      进入 Live
                                    </Link>
                                  </Button>
                                ) : inferredEditor ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    data-testid={`start-live-${file.id}`}
                                    onClick={() =>
                                      setLiveTarget({
                                        fileItemId: file.id,
                                        relativePath: file.relativePath,
                                        editorType: inferredEditor,
                                      })
                                    }
                                    className="h-7 gap-1 px-2 text-xs"
                                  >
                                    <Activity className="h-3 w-3" />
                                    发起 Live
                                  </Button>
                                ) : null}
                                <Button asChild variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
                                  <a
                                    href={`/f/${record.slug}/${file.relativePath}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    <Download className="h-3 w-3" />
                                    打开
                                  </a>
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <ResponsiveModal
        open={Boolean(liveTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setLiveTarget(null);
            setLivePassword('');
          }
        }}
        title="发起 Live 实时协作"
        description={liveTarget ? `文件：${liveTarget.relativePath}` : undefined}
      >
        {liveTarget ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>协作编辑器类型</Label>
              <Select
                value={liveTarget.editorType}
                onValueChange={(val) =>
                  setLiveTarget((prev) =>
                    prev ? { ...prev, editorType: val as EditorType } : null
                  )
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="markdown">Markdown (Yjs + CM6)</SelectItem>
                  <SelectItem value="tldraw">tldraw 白板 (@tldraw/sync)</SelectItem>
                  <SelectItem value="drawio">draw.io 流程图 (单写者锁)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="live-room-password">加入密码（可选，留空则持链接免密加入）</Label>
              <Input
                id="live-room-password"
                type="password"
                value={livePassword}
                onChange={(e) => setLivePassword(e.target.value)}
                placeholder="可选加入密码..."
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setLiveTarget(null)}>
                取消
              </Button>
              <Button
                disabled={startLiveMutation.isPending}
                onClick={() =>
                  startLiveMutation.mutate({
                    fileItemId: liveTarget.fileItemId,
                    editorType: liveTarget.editorType,
                    password: livePassword.trim() || undefined,
                  })
                }
              >
                {startLiveMutation.isPending ? '创建中...' : '创建并进入房间'}
              </Button>
            </div>
          </div>
        ) : null}
      </ResponsiveModal>
    </div>
  );
}

export default AdminDropsPage;
