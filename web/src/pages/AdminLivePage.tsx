import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileText,
  Globe,
  Loader2,
  Lock,
  PenTool,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';
import type { EditorType } from '@shared/schemas';
import { inferEditorType } from '@/components/drop/drop-tree-utils';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { formatBytes, formatRelativeTime, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

interface ChatLogItem {
  id: number;
  senderName: string;
  isAdmin: boolean;
  text: string;
  createdAt: number;
}

const DEFAULT_TEMPLATES: Record<EditorType, { filename: string; content: string; label: string }> = {
  markdown: {
    filename: 'collab-note.md',
    content: '# 协作文档\n\n在这里开始实时编辑...\n',
    label: 'Markdown 文档',
  },
  excalidraw: {
    filename: 'board.excalidraw',
    content: JSON.stringify({
      type: 'excalidraw',
      version: 2,
      source: 'cf-drop',
      elements: [],
      appState: {},
      files: {},
    }),
    label: 'Excalidraw 白板',
  },
  drawio: {
    filename: 'diagram.drawio',
    content:
      '<mxfile host="app.diagrams.net"><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>',
    label: 'draw.io 流程图',
  },
};

function getEditorMeta(editorType: string) {
  if (editorType === 'markdown') return { label: 'Markdown', Icon: FileText };
  if (editorType === 'drawio') return { label: 'draw.io', Icon: Workflow };
  if (editorType === 'excalidraw') return { label: 'Excalidraw', Icon: PenTool };
  return { label: '白板（已停用）', Icon: PenTool };
}

export function AdminLivePage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'ended'>('all');
  const [editorFilter, setEditorFilter] = useState<'all' | EditorType>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [chatPreviewId, setChatPreviewId] = useState<string | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatLogItem[]>([]);

  // Create new room modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<'blank' | 'existing'>('blank');
  const [blankEditor, setBlankEditor] = useState<EditorType>('markdown');
  const [blankFilename, setBlankFilename] = useState(DEFAULT_TEMPLATES.markdown.filename);
  const [blankPublic, setBlankPublic] = useState(true);
  const [blankPassword, setBlankPassword] = useState('');
  const [existingSearch, setExistingSearch] = useState('');

  const liveQuery = useQuery({
    queryKey: ['admin', 'live'],
    queryFn: async () => {
      const res = await api.admin.live.$get();
      if (!res.ok) throw new Error('Failed to load live sessions');
      return res.json();
    },
  });

  const existingFilesQuery = useQuery({
    queryKey: ['admin', 'records', 'for-live', existingSearch],
    enabled: createOpen && createTab === 'existing',
    queryFn: async () => {
      const res = await api.admin.records.$get({
        query: { q: existingSearch, limit: '30', sort: 'created_at', order: 'desc' },
      });
      if (!res.ok) throw new Error('Failed to load files');
      return res.json();
    },
  });

  const createBlankMutation = useMutation({
    mutationFn: async () => {
      const tpl = DEFAULT_TEMPLATES[blankEditor];
      const fname = blankFilename.trim() || tpl.filename;
      const uploadRes = await api.upload.text.$post({
        json: {
          text: tpl.content,
          filename: fname,
          isPublic: blankPublic,
        },
      });
      if (!uploadRes.ok) {
        const err = (await uploadRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '创建文档失败');
      }
      const uploadData = await uploadRes.json();
      const liveRes = await api.admin.live.$post({
        json: {
          fileItemId: uploadData.fileId,
          editorType: blankEditor,
          password: blankPassword.trim() || undefined,
        },
      });
      if (!liveRes.ok) {
        const err = (await liveRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '创建协作房间失败');
      }
      return (await liveRes.json()) as { liveId: string };
    },
    onSuccess: (data) => {
      setCreateOpen(false);
      setBlankPassword('');
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('协作房间已创建');
      navigate(`/live/${data.liveId}`);
    },
    onError: (err) => {
      toast.error((err as Error).message || '创建失败');
    },
  });

  const startFromExistingMutation = useMutation({
    mutationFn: async (input: { fileItemId: string; editorType: EditorType }) => {
      const res = await api.admin.live.$post({
        json: {
          fileItemId: input.fileItemId,
          editorType: input.editorType,
          password: blankPassword.trim() || undefined,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        const errData = data as { error?: string; existingLiveId?: string };
        if (res.status === 409 && errData.existingLiveId) {
          return { liveId: errData.existingLiveId };
        }
        throw new Error(errData.error || '发起 Live 失败');
      }
      return { liveId: (data as { liveId: string }).liveId };
    },
    onSuccess: (data) => {
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      navigate(`/live/${data.liveId}`);
    },
    onError: (err) => {
      toast.error((err as Error).message || '发起 Live 失败');
    },
  });

  const endMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyId(id);
      const res = await api.admin.live[':id'].end.$post({ param: { id } });
      if (!res.ok) throw new Error('结束会话失败');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('Live 会话已结束并归档');
    },
    onError: (err) => {
      toast.error((err as Error).message || '结束失败');
    },
    onSettled: () => setBusyId(null),
  });

  const deleteChatMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyId(id);
      const res = await api.admin.live[':id'].chat.$delete({ param: { id } });
      if (!res.ok) throw new Error('删除归档失败');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('已删除讨论区归档');
    },
    onError: (err) => {
      toast.error((err as Error).message || '删除归档失败');
    },
    onSettled: () => setBusyId(null),
  });

  async function openChatPreview(id: string) {
    setChatPreviewId(id);
    setChatMessages([]);
    setChatLoading(true);
    try {
      const res = await api.admin.live[':id'].chat.$get({ param: { id } });
      if (!res.ok) throw new Error('读取讨论记录失败');
      const data = await res.json();
      setChatMessages(data.messages as ChatLogItem[]);
    } catch {
      toast.error('读取讨论记录失败');
      setChatPreviewId(null);
    } finally {
      setChatLoading(false);
    }
  }

  async function copyLiveUrl(id: string) {
    const url = `${window.location.origin}/live/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      toast.success('房间链接已复制');
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      toast.error('复制失败');
    }
  }

  const allItems = liveQuery.data?.items ?? [];
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...allItems]
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return b.createdAt - a.createdAt;
      })
      .filter((s) => {
        if (statusFilter !== 'all' && s.status !== statusFilter) return false;
        if (editorFilter !== 'all' && s.editorType !== editorFilter) return false;
        if (
          q &&
          !s.relativePath.toLowerCase().includes(q) &&
          !s.id.toLowerCase().includes(q) &&
          !s.recordSlug.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [allItems, statusFilter, editorFilter, search]);

  const activeCount = allItems.filter((s) => s.status === 'active').length;
  const endedCount = allItems.length - activeCount;

  const existingCandidateFiles = useMemo(() => {
    const records = existingFilesQuery.data?.items ?? [];
    const list: Array<{
      id: string;
      relativePath: string;
      recordSlug: string;
      sizeBytes: number;
      editorType: EditorType;
      activeLiveId: string | null;
    }> = [];
    for (const r of records) {
      for (const f of r.files) {
        const ed = inferEditorType(f.relativePath);
        if (!ed) continue;
        list.push({
          id: f.id,
          relativePath: f.relativePath,
          recordSlug: r.slug,
          sizeBytes: f.sizeBytes,
          editorType: ed,
          activeLiveId: f.activeLiveId,
        });
      }
    }
    return list;
  }, [existingFilesQuery.data]);

  return (
    <div className="space-y-5" data-testid="admin-live-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">Live 协作</h1>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => liveQuery.refetch()}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', liveQuery.isFetching && 'animate-spin')} />
            刷新
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="h-8 gap-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            新建房间
          </Button>
        </div>
      </div>

      <Card className="py-4 gap-3">
        <CardHeader className="px-4 sm:px-5 pb-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">协作房间 ({allItems.length})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border p-0.5 text-xs">
                {(
                  [
                    ['all', `全部 (${allItems.length})`],
                    ['active', `进行中 (${activeCount})`],
                    ['ended', `已结束 (${endedCount})`],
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

              <div className="flex items-center gap-1 rounded-lg border p-0.5 text-xs">
                {(
                  [
                    ['all', '全部类型'],
                    ['markdown', 'Markdown'],
                    ['excalidraw', 'Excalidraw'],
                    ['drawio', 'draw.io'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setEditorFilter(key)}
                    className={cn(
                      'rounded-md px-2 py-1 transition-colors',
                      editorFilter === key
                        ? 'bg-secondary text-secondary-foreground font-medium'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索文件名、房间 ID..."
              className="h-8 pl-8 pr-8 text-xs"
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
          {liveQuery.isLoading ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-xl bg-muted/60" />
              ))}
            </div>
          ) : liveQuery.isError ? (
            <div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
              <p>加载协作列表失败</p>
              <Button variant="outline" size="sm" onClick={() => liveQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground space-y-2">
              <p>{allItems.length === 0 ? '暂无协作房间' : '无匹配的协作房间'}</p>
              {allItems.length === 0 ? (
                <div className="flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
                    新建空白房间
                  </Button>
                  <Button asChild size="sm" variant="ghost">
                    <Link href="/admin/drops">前往文件与笔记</Link>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            filteredItems.map((session) => {
              const meta = getEditorMeta(session.editorType);
              const EditorIcon = meta.Icon;
              const fileName = session.relativePath.split('/').pop() || session.relativePath;
              const isBusy = busyId === session.id;

              return (
                <div
                  key={session.id}
                  data-testid={`live-row-${session.id}`}
                  className="flex flex-col gap-3 rounded-xl border bg-background p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <EditorIcon className="h-4 w-4 shrink-0 text-primary" />
                      <Link
                        href={`/live/${session.id}`}
                        className="text-sm font-semibold hover:underline truncate"
                      >
                        {fileName}
                      </Link>
                      <Badge variant={session.status === 'active' ? 'default' : 'secondary'}>
                        {session.status === 'active' ? '进行中' : '已结束'}
                      </Badge>
                      <Badge variant="outline">{meta.label}</Badge>
                      {session.isPublic ? (
                        <Badge variant="outline" className="gap-1">
                          <Globe className="h-3 w-3 text-primary" />
                          公开
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="gap-1 text-amber-600">
                          <Lock className="h-3 w-3" />
                          私有
                        </Badge>
                      )}
                      {session.hasPassword ? (
                        <Badge variant="outline" className="gap-1">
                          <Lock className="h-3 w-3" />
                          密码
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                      <span className="font-mono">/live/{session.id}</span>
                      <span>{formatBytes(session.fileSizeBytes)}</span>
                      <span title={formatTime(session.createdAt)}>
                        创建于 {formatRelativeTime(session.createdAt)}
                      </span>
                      {session.endedAt ? (
                        <span title={formatTime(session.endedAt)}>
                          结束于 {formatRelativeTime(session.endedAt)}
                        </span>
                      ) : null}
                      {session.chatSizeBytes > 0 ? (
                        <span>讨论归档 {formatBytes(session.chatSizeBytes)}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => copyLiveUrl(session.id)}
                      className="h-8 gap-1 px-2.5 text-xs"
                    >
                      {copiedId === session.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </Button>

                    <Button
                      asChild
                      variant={session.status === 'active' ? 'default' : 'outline'}
                      size="sm"
                      className="h-8 gap-1 px-2.5 text-xs"
                    >
                      <Link href={`/live/${session.id}`}>
                        <ExternalLink className="h-3.5 w-3.5" />
                        {session.status === 'active' ? '进入' : '查看'}
                      </Link>
                    </Button>

                    {session.status === 'active' ? (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isBusy}
                            data-testid={`admin-end-live-${session.id}`}
                            className="h-8 gap-1 px-2.5 text-xs"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <PowerOff className="h-3.5 w-3.5" />
                            )}
                            结束
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>结束协作房间？</AlertDialogTitle>
                            <AlertDialogDescription>
                              将保存当前内容、归档讨论消息并断开所有连接。
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>取消</AlertDialogCancel>
                            <AlertDialogAction
                              variant="destructive"
                              onClick={() => endMutation.mutate(session.id)}
                            >
                              确认结束
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : null}

                    {session.chatSizeBytes > 0 ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openChatPreview(session.id)}
                          data-testid={`view-live-chat-${session.id}`}
                          className="h-8 gap-1 px-2.5 text-xs"
                        >
                          <FileJson className="h-3.5 w-3.5" />
                          讨论记录
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={isBusy}
                          onClick={() => deleteChatMutation.mutate(session.id)}
                          data-testid={`delete-live-chat-${session.id}`}
                          aria-label="删除讨论区归档"
                          title="删除讨论区归档"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* New Live Room Modal */}
      <ResponsiveModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新建 Live 协作房间"
      >
        <Tabs value={createTab} onValueChange={(v) => setCreateTab(v as 'blank' | 'existing')}>
          <TabsList className="grid w-full grid-cols-2 mb-4">
            <TabsTrigger value="blank">空白房间</TabsTrigger>
            <TabsTrigger value="existing">从已有文件发起</TabsTrigger>
          </TabsList>

          <TabsContent value="blank" className="space-y-4 mt-0">
            <div className="grid grid-cols-3 gap-2">
              {(['markdown', 'excalidraw', 'drawio'] as const).map((ed) => {
                const { Icon, label } = getEditorMeta(ed);
                return (
                  <button
                    key={ed}
                    type="button"
                    onClick={() => {
                      setBlankEditor(ed);
                      setBlankFilename(DEFAULT_TEMPLATES[ed].filename);
                    }}
                    className={cn(
                      'flex flex-col items-center gap-1.5 rounded-lg border p-3 text-xs font-medium transition-colors',
                      blankEditor === ed
                        ? 'border-primary bg-primary/5 text-primary'
                        : 'hover:bg-muted/50'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="blank-live-filename">文件名</Label>
              <Input
                id="blank-live-filename"
                value={blankFilename}
                onChange={(e) => setBlankFilename(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="blank-live-password">加入密码（可选）</Label>
              <Input
                id="blank-live-password"
                type="password"
                value={blankPassword}
                onChange={(e) => setBlankPassword(e.target.value)}
                placeholder="留空免密加入"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs">
              <span>公开可协作（取消则仅管理员可进入）</span>
              <Switch checked={blankPublic} onCheckedChange={setBlankPublic} />
            </label>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button
                disabled={createBlankMutation.isPending}
                onClick={() => createBlankMutation.mutate()}
              >
                {createBlankMutation.isPending ? '创建中...' : '创建并进入'}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="existing" className="space-y-3 mt-0">
            <Input
              value={existingSearch}
              onChange={(e) => setExistingSearch(e.target.value)}
              placeholder="搜索 .md / .excalidraw / .drawio 文件..."
              className="h-8 text-xs"
            />
            <div className="max-h-60 space-y-1.5 overflow-y-auto">
              {existingFilesQuery.isLoading ? (
                <div className="py-6 text-center text-xs text-muted-foreground">加载中...</div>
              ) : existingCandidateFiles.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  未找到支持的协作文件
                </div>
              ) : (
                existingCandidateFiles.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium">{f.relativePath}</p>
                      <p className="text-[11px] text-muted-foreground">
                        /f/{f.recordSlug} · {formatBytes(f.sizeBytes)}
                      </p>
                    </div>
                    {f.activeLiveId ? (
                      <Button asChild size="sm" variant="secondary" className="h-7 shrink-0 text-xs">
                        <Link href={`/live/${f.activeLiveId}`}>进入现有</Link>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={startFromExistingMutation.isPending}
                        onClick={() =>
                          startFromExistingMutation.mutate({
                            fileItemId: f.id,
                            editorType: f.editorType,
                          })
                        }
                        className="h-7 shrink-0 gap-1 text-xs"
                      >
                        <Activity className="h-3 w-3" />
                        发起
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </ResponsiveModal>

      {/* Chat Archive Preview Modal */}
      <ResponsiveModal
        open={Boolean(chatPreviewId)}
        onOpenChange={(open) => !open && setChatPreviewId(null)}
        title={`讨论记录 /live/${chatPreviewId ?? ''}`}
        footer={
          chatPreviewId ? (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <a
                href={`/api/live/${encodeURIComponent(chatPreviewId)}/chat-archive`}
                download={`live-chat-${chatPreviewId}.jsonl`}
              >
                <Download className="h-3.5 w-3.5" />
                下载 .jsonl
              </a>
            </Button>
          ) : null
        }
      >
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {chatLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载讨论记录...
            </div>
          ) : chatMessages.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">无讨论记录</div>
          ) : (
            chatMessages.map((m) => (
              <div key={m.id} className="rounded-lg border bg-muted/30 p-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-foreground">{m.senderName}</span>
                    {m.isAdmin ? (
                      <Badge variant="default" className="h-4 px-1 text-[10px]">
                        管理员
                      </Badge>
                    ) : null}
                  </div>
                  <span>{formatTime(m.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap">{m.text}</p>
              </div>
            ))
          )}
        </div>
      </ResponsiveModal>
    </div>
  );
}

export default AdminLivePage;
