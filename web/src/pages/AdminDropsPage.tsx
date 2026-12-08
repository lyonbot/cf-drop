import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  Globe,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { Link, useLocation, useRoute } from 'wouter';
import { toast } from 'sonner';
import type { EditorType } from '@shared/schemas';
import { DropPreviewPane } from '@/components/drop/DropPreviewPane';
import {
  buildFileTree,
  encodeDropFilePath,
  getRecordDisplayInfo,
  inferEditorType,
  pickDefaultDropFile,
  type DropFileItem,
  type DropRecordItem,
  type FileTreeNode,
} from '@/components/drop/drop-tree-utils';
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
import { formatBytes, formatRelativeTime, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

type FilterMode = 'all' | 'public' | 'private' | 'anon' | 'live';

interface ContextMenuState {
  x: number;
  y: number;
  record: DropRecordItem;
  file?: DropFileItem;
}

function getIconForPath(path: string, mimeType = '') {
  const lower = path.toLowerCase();
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|ico)$/.test(lower)) {
    return FileImage;
  }
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return FileArchive;
  if (/\.(html?|ts|tsx|js|jsx|json|css|py|go|rs|sh|yaml|yml|sql|xml)$/.test(lower)) {
    return FileCode;
  }
  if (/\.(md|markdown|txt|log|csv|pdf)$/.test(lower)) return FileText;
  return File;
}

async function copyClipboard(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
  } catch {
    toast.error('复制失败');
  }
}

export function AdminDropsPage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortBy, setSortBy] = useState<'created_at' | 'size'>('created_at');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedRecords, setExpandedRecords] = useState<Record<string, boolean>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [activeSelection, setActiveSelection] = useState<{
    recordId: string;
    fileId: string | null;
  } | null>(null);
  // Preview selection lives in the URL (/admin/drops/:recordId/:fileId?) so the Android back
  // key returns from the full-screen mobile preview to the list.
  const [, routeParams] = useRoute<{ recordId: string; fileId?: string }>(
    '/admin/drops/:recordId/:fileId?'
  );
  const routeRecordId = routeParams?.recordId ? decodeURIComponent(routeParams.recordId) : null;
  const routeFileId = routeParams?.fileId ? decodeURIComponent(routeParams.fileId) : null;
  const mobileShowPreview = routeRecordId !== null;
  const pushedPreviewRef = useRef(false);
  const [downloadingTarball, setDownloadingTarball] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [mutatingPublicId, setMutatingPublicId] = useState<string | null>(null);
  const [editingNoteTarget, setEditingNoteTarget] = useState<DropRecordItem | null>(null);
  const [noteModalDraft, setNoteModalDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [liveTarget, setLiveTarget] = useState<{
    fileItemId: string;
    relativePath: string;
    editorType: EditorType;
  } | null>(null);
  const [livePassword, setLivePassword] = useState('');

  const lastCheckedIdxRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Close context menu on outside click / Escape, and Esc clears multi-select
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (selectedIds.length > 0) {
          setSelectedIds([]);
        }
      }
    };
    const handlePointerDown = () => {
      if (contextMenu) setContextMenu(null);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [contextMenu, selectedIds.length]);

  const recordsQuery = useInfiniteQuery({
    queryKey: ['admin', 'records', debouncedSearch, filterMode, sortBy],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const res = await api.admin.records.$get({
        query: {
          q: debouncedSearch,
          filter: filterMode === 'all' ? '' : filterMode,
          sort: sortBy,
          order: 'desc',
          limit: '50',
          offset: String(pageParam),
        },
      });
      if (!res.ok) throw new Error('Failed to load records');
      return res.json();
    },
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.hasMore) return undefined;
      return allPages.reduce((acc, p) => acc + p.items.length, 0);
    },
  });

  const items: DropRecordItem[] = useMemo(
    () => recordsQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [recordsQuery.data]
  );
  const totalCount = recordsQuery.data?.pages[0]?.total ?? items.length;

  // Prune stale selections when visible items change
  useEffect(() => {
    const visibleSet = new Set(items.map((i) => i.id));
    setSelectedIds((prev) => {
      const filtered = prev.filter((id) => visibleSet.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [items]);

  useEffect(() => {
    if (!routeRecordId) {
      pushedPreviewRef.current = false;
      return;
    }
    setActiveSelection({ recordId: routeRecordId, fileId: routeFileId });
  }, [routeRecordId, routeFileId]);

  // Auto-select first item so desktop right pane is immediately populated
  useEffect(() => {
    if (items.length === 0) {
      setActiveSelection(null);
      return;
    }
    if (activeSelection) {
      const matchedRecord = items.find((i) => i.id === activeSelection.recordId);
      if (matchedRecord) {
        if (
          activeSelection.fileId &&
          !matchedRecord.files.some((f) => f.id === activeSelection.fileId)
        ) {
          setActiveSelection({
            recordId: matchedRecord.id,
            fileId: pickDefaultDropFile(matchedRecord.files)?.id ?? null,
          });
        }
        return;
      }
    }
    const first = items[0];
    setActiveSelection({
      recordId: first.id,
      fileId: pickDefaultDropFile(first.files)?.id ?? null,
    });
  }, [items, activeSelection]);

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

  const patchMutation = useMutation({
    mutationFn: async (input: { id: string; isPublic?: boolean; note?: string }) => {
      setMutatingPublicId(input.id);
      const res = await api.admin.records[':id'].$patch({
        param: { id: input.id },
        json: { isPublic: input.isPublic, note: input.note },
      });
      if (!res.ok) throw new Error('更新失败');
      return res.json();
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      if (vars.isPublic !== undefined) {
        toast.success(vars.isPublic ? '已设为公开' : '已设为私有');
      } else {
        toast.success('备注已保存');
      }
    },
    onError: (err) => {
      toast.error((err as Error).message || '更新失败');
    },
    onSettled: () => {
      setMutatingPublicId(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.admin.records['batch-delete'].$post({
        json: { ids },
      });
      if (!res.ok) throw new Error('删除失败');
      return res.json();
    },
    onSuccess: (data, deletedIds) => {
      setSelectedIds((prev) => prev.filter((id) => !deletedIds.includes(id)));
      setPendingDeleteIds(null);
      if (routeRecordId && deletedIds.includes(routeRecordId)) {
        pushedPreviewRef.current = false;
        navigate('/admin/drops', { replace: true });
      }
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(`已删除 ${data.deletedCount} 条记录，清理 ${data.deletedR2Keys} 个对象`);
    },
    onError: (err) => {
      toast.error((err as Error).message || '删除失败');
    },
  });

  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const someSelected = selectedIds.length > 0 && selectedIds.length < items.length;

  const selectedTotalSize = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    return items.reduce((acc, item) => (selectedSet.has(item.id) ? acc + item.totalSize : acc), 0);
  }, [items, selectedIds]);

  function handleCheckRecord(index: number, id: string, shiftKey: boolean) {
    setSelectedIds((prev) => {
      if (shiftKey && lastCheckedIdxRef.current !== null && items[lastCheckedIdxRef.current]) {
        const start = Math.min(lastCheckedIdxRef.current, index);
        const end = Math.max(lastCheckedIdxRef.current, index);
        const rangeIds = items.slice(start, end + 1).map((item) => item.id);
        const merged = new Set(prev);
        for (const rId of rangeIds) merged.add(rId);
        return Array.from(merged);
      }
      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    });
    lastCheckedIdxRef.current = index;
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((item) => item.id));
    }
  }

  async function downloadTarballForIds(ids: string[]) {
    if (ids.length === 0 || downloadingTarball) return;
    setDownloadingTarball(true);
    try {
      const res = await api.admin.records['tarball-ticket'].$post({
        json: { ids },
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '生成下载链接失败');
      }
      const { ticket } = await res.json();
      const url = `/api/admin/records/tarball?ids=${encodeURIComponent(ids.join(','))}&ticket=${encodeURIComponent(ticket)}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `cf-drop-export-${Date.now()}.tar`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success('已开始打包下载 (.tar)');
    } catch (err) {
      toast.error((err as Error).message || '打包下载失败');
    } finally {
      setDownloadingTarball(false);
    }
  }

  async function openRecordExternal(record: DropRecordItem, file?: DropFileItem) {
    const isSingleRootFile =
      record.files.length === 1 && !record.files[0].relativePath.includes('/');
    const base = file
      ? isSingleRootFile
        ? `/f/${encodeURIComponent(record.slug)}`
        : `/f/${encodeURIComponent(record.slug)}/${encodeDropFilePath(file.relativePath)}`
      : `/f/${encodeURIComponent(record.slug)}`;

    if (record.isPublic) {
      window.open(base, '_blank', 'noreferrer');
      return;
    }

    try {
      const res = await api.admin.records[':id']['access-ticket'].$post({
        param: { id: record.id },
      });
      if (!res.ok) throw new Error('获取访问票据失败');
      const { ticket } = await res.json();
      window.open(`${base}?ticket=${encodeURIComponent(ticket)}`, '_blank', 'noreferrer');
    } catch (err) {
      toast.error((err as Error).message || '无法打开私有记录');
    }
  }

  async function downloadSingleFile(record: DropRecordItem, file: DropFileItem) {
    const isSingleRootFile =
      record.files.length === 1 && !record.files[0].relativePath.includes('/');
    const base = isSingleRootFile
      ? `/f/${encodeURIComponent(record.slug)}`
      : `/f/${encodeURIComponent(record.slug)}/${encodeDropFilePath(file.relativePath)}`;
    let url = `${base}?download=1`;
    if (!record.isPublic) {
      try {
        const res = await api.admin.records[':id']['access-ticket'].$post({
          param: { id: record.id },
        });
        if (!res.ok) throw new Error('获取下载票据失败');
        const { ticket } = await res.json();
        url += `&ticket=${encodeURIComponent(ticket)}`;
      } catch (err) {
        toast.error((err as Error).message || '下载失败');
        return;
      }
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = file.relativePath.split('/').pop() || 'file';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function openContextAt(x: number, y: number, record: DropRecordItem, file?: DropFileItem) {
    const menuWidth = 200;
    const menuHeight = 290;
    const clampedX = Math.min(x, window.innerWidth - menuWidth - 12);
    const clampedY = Math.min(y, window.innerHeight - menuHeight - 12);
    setContextMenu({
      x: Math.max(8, clampedX),
      y: Math.max(8, clampedY),
      record,
      file,
    });
  }

  function handleContextMenu(
    e: ReactMouseEvent,
    record: DropRecordItem,
    file?: DropFileItem
  ) {
    e.preventDefault();
    e.stopPropagation();
    openContextAt(e.clientX, e.clientY, record, file);
  }

  function handleTouchStart(
    e: ReactTouchEvent,
    record: DropRecordItem,
    file?: DropFileItem
  ) {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      openContextAt(touch.clientX, touch.clientY, record, file);
      longPressTimerRef.current = null;
    }, 520);
  }

  function handleTouchMove(e: ReactTouchEvent) {
    if (!longPressTimerRef.current || !touchOriginRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchOriginRef.current.x);
    const dy = Math.abs(touch.clientY - touchOriginRef.current.y);
    if (dx > 10 || dy > 10) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function cancelTouchPress() {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }

  function selectFileForPreview(record: DropRecordItem, file: DropFileItem | null) {
    const path = `/admin/drops/${encodeURIComponent(record.id)}${
      file ? `/${encodeURIComponent(file.id)}` : ''
    }`;
    // From the list: push (one back-step to return). Already previewing (desktop pane
    // switching): replace, so history doesn't fill up with every click.
    if (routeRecordId) {
      navigate(path, { replace: true });
    } else {
      pushedPreviewRef.current = true;
      navigate(path);
    }
  }

  function closePreview() {
    if (pushedPreviewRef.current) {
      pushedPreviewRef.current = false;
      window.history.back();
    } else {
      navigate('/admin/drops', { replace: true });
    }
  }

  const activeRecord = useMemo(
    () => items.find((i) => i.id === activeSelection?.recordId) ?? null,
    [items, activeSelection]
  );
  const activeFile = useMemo(() => {
    if (!activeRecord) return null;
    return (
      activeRecord.files.find((f) => f.id === activeSelection?.fileId) ??
      pickDefaultDropFile(activeRecord.files)
    );
  }, [activeRecord, activeSelection]);

  function renderTreeNodes(record: DropRecordItem, nodes: FileTreeNode[], depth = 0) {
    return nodes.map((node) => {
      if (node.type === 'dir') {
        const dirKey = `${record.id}:${node.path}`;
        const isDirOpen = expandedDirs[dirKey] ?? true;
        return (
          <div key={dirKey}>
            <button
              type="button"
              onClick={() =>
                setExpandedDirs((prev) => ({ ...prev, [dirKey]: !isDirOpen }))
              }
              style={{ paddingLeft: `${12 + depth * 14}px` }}
              className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-muted-foreground hover:bg-muted/50"
            >
              {isDirOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              {isDirOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500/80" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500/80" />
              )}
              <span className="truncate font-mono">{node.name}</span>
              <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground/70">
                {node.fileCount}
              </span>
            </button>
            {isDirOpen ? renderTreeNodes(record, node.children, depth + 1) : null}
          </div>
        );
      }

      const file = node.file;
      const isFileActive =
        activeSelection?.recordId === record.id && activeSelection?.fileId === file.id;
      const Icon = getIconForPath(file.relativePath, file.mimeType);

      return (
        <div
          key={file.id}
          onClick={() => selectFileForPreview(record, file)}
          onContextMenu={(e) => handleContextMenu(e, record, file)}
          onTouchStart={(e) => handleTouchStart(e, record, file)}
          onTouchMove={handleTouchMove}
          onTouchEnd={cancelTouchPress}
          onTouchCancel={cancelTouchPress}
          style={{ paddingLeft: `${26 + depth * 14}px` }}
          className={cn(
            'group flex cursor-pointer items-center justify-between gap-2 py-1.5 pr-2.5 text-xs transition-colors select-none',
            isFileActive
              ? 'bg-primary/10 text-foreground font-medium'
              : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
          )}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-mono">{node.name}</span>
            {file.activeLiveId ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                title="Live 协作中"
              />
            ) : null}
          </div>
          <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
            {formatBytes(file.sizeBytes)}
          </span>
        </div>
      );
    });
  }

  return (
    <div className="space-y-3" data-testid="admin-drops-page">
      {/* Split Pane Workspace */}
      <div className="flex flex-col lg:flex-row h-[calc(100dvh-5.5rem)] md:h-[calc(100dvh-2rem)] min-h-[540px] overflow-hidden rounded-xl border bg-card">
        {/* LEFT PANE: Drops + File Tree */}
        <section
          className={cn(
            'flex flex-col border-b lg:border-b-0 lg:border-r bg-background/40 lg:w-[370px] xl:w-[410px] shrink-0 min-h-0 flex-1 lg:flex-initial',
            mobileShowPreview ? 'hidden lg:flex' : 'flex'
          )}
        >
          {/* Left Header & Controls */}
          <div className="border-b p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">文件与笔记</h1>
                <Badge variant="secondary" className="tabular-nums text-[11px]">
                  {totalCount}
                </Badge>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (debouncedSearch !== search) {
                      setDebouncedSearch(search);
                    } else {
                      void recordsQuery.refetch();
                    }
                  }}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <RefreshCw
                    className={cn('h-3 w-3', recordsQuery.isFetching && 'animate-spin')}
                  />
                  刷新
                </Button>
                <Button asChild size="sm" className="h-7 gap-1 px-2 text-xs">
                  <Link href="/admin">
                    <Plus className="h-3 w-3" />
                    投递
                  </Link>
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索文件名、备注或 ID..."
                  className="h-8 pl-8 pr-7 text-xs"
                  data-testid="drops-search-input"
                />
                {search ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      setSearch('');
                      setDebouncedSearch('');
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              <Select
                value={sortBy}
                onValueChange={(val) => setSortBy(val as 'created_at' | 'size')}
              >
                <SelectTrigger className="h-8 w-24 text-xs" data-testid="drops-sort-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="created_at">最新</SelectItem>
                  <SelectItem value="size">体积</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Filter Pills + Select All */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(
                  [
                    ['all', '全部'],
                    ['public', '公开'],
                    ['private', '私有'],
                    ['anon', '匿名'],
                    ['live', 'Live'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterMode(key)}
                    className={cn(
                      'rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap',
                      filterMode === key
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {items.length > 0 ? (
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground shrink-0 select-none">
                  <Checkbox
                    checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                    onCheckedChange={toggleAll}
                    data-testid="select-all-records"
                  />
                  <span>全选</span>
                </label>
              ) : null}
            </div>
          </div>

          {/* Left Scrollable Tree List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y">
            {recordsQuery.isLoading ? (
              <div className="space-y-2 p-3">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-14 animate-pulse rounded-lg bg-muted/60" />
                ))}
              </div>
            ) : recordsQuery.isError ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 px-4 text-center text-xs text-muted-foreground">
                <p>加载记录失败</p>
                <Button variant="outline" size="sm" onClick={() => recordsQuery.refetch()}>
                  重试
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14 px-4 text-center text-xs text-muted-foreground">
                <p>暂无匹配的投递记录</p>
                {search || filterMode !== 'all' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setDebouncedSearch('');
                      setFilterMode('all');
                    }}
                  >
                    重置筛选
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                {items.map((record, index) => {
                  const info = getRecordDisplayInfo(record);
                  const isMulti = record.files.length > 1;
                  const isExpanded = Boolean(expandedRecords[record.id]);
                  const isChecked = selectedIds.includes(record.id);
                  const isActiveRecord = activeSelection?.recordId === record.id;
                  const RowIcon = info.isStaticSite
                    ? Globe
                    : isMulti
                      ? Folder
                      : info.firstFile
                        ? getIconForPath(info.firstFile.relativePath, info.firstFile.mimeType)
                        : File;
                  const treeNodes = isMulti && isExpanded ? buildFileTree(record.files) : [];

                  return (
                    <div
                      key={record.id}
                      data-testid={`record-row-${record.slug}`}
                      className={cn(
                        'transition-colors',
                        isChecked && 'bg-primary/[0.04]',
                        isActiveRecord && !isChecked && 'bg-muted/40'
                      )}
                    >
                      <div
                        onClick={() => {
                          if (isMulti) {
                            setExpandedRecords((prev) => ({
                              ...prev,
                              [record.id]: !isExpanded,
                            }));
                          }
                          selectFileForPreview(record, info.firstFile);
                        }}
                        onContextMenu={(e) => handleContextMenu(e, record)}
                        onTouchStart={(e) => handleTouchStart(e, record)}
                        onTouchMove={handleTouchMove}
                        onTouchEnd={cancelTouchPress}
                        onTouchCancel={cancelTouchPress}
                        className={cn(
                          'group flex cursor-pointer items-start gap-2 px-3 py-2.5 select-none hover:bg-muted/40',
                          isActiveRecord && 'border-l-2 border-l-primary pl-2.5'
                        )}
                      >
                        {/* Checkbox with expanded touch target */}
                        <div
                          className="pt-0.5 shrink-0"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCheckRecord(index, record.id, e.shiftKey);
                          }}
                        >
                          <Checkbox
                            checked={isChecked}
                            data-testid={`select-record-${record.slug}`}
                            aria-label={`选择 ${info.title}`}
                          />
                        </div>

                        {/* Expand chevron for multi-file drops */}
                        {isMulti ? (
                          <button
                            type="button"
                            aria-label={isExpanded ? '收起文件树' : '展开文件树'}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedRecords((prev) => ({
                                ...prev,
                                [record.id]: !isExpanded,
                              }));
                            }}
                            className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        ) : null}

                        {/* Main info column: Filename first, then time + size + note */}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <RowIcon
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                info.isStaticSite ? 'text-primary' : 'text-muted-foreground'
                              )}
                            />
                            <span className="truncate text-xs font-semibold text-foreground">
                              {info.title}
                            </span>
                            {isMulti ? (
                              <Badge
                                variant="secondary"
                                className="h-4 shrink-0 px-1 text-[10px] tabular-nums"
                              >
                                {record.files.length}
                              </Badge>
                            ) : null}
                            {info.liveFile ? (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
                                title="包含活跃 Live 房间"
                              />
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                            <span title={formatTime(record.createdAt)}>
                              {formatRelativeTime(record.createdAt)}
                            </span>
                            <span className="tabular-nums">{formatBytes(record.totalSize)}</span>
                            {record.isAnon ? (
                              <span className="rounded bg-muted px-1 text-[10px]">匿名</span>
                            ) : null}
                            {record.note ? (
                              <span className="truncate max-w-[150px] text-muted-foreground/90">
                                · {record.note}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* Right inline visibility switch + context button */}
                        <div
                          className="flex items-center gap-1 shrink-0 pt-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Switch
                            checked={record.isPublic}
                            disabled={mutatingPublicId === record.id}
                            data-testid={`toggle-public-${record.slug}`}
                            aria-label={record.isPublic ? '公开访问' : '私有访问'}
                            title={record.isPublic ? '公开（点击设为私有）' : '私有（点击设为公开）'}
                            onCheckedChange={(val) =>
                              patchMutation.mutate({ id: record.id, isPublic: val })
                            }
                          />
                          <button
                            type="button"
                            aria-label="更多操作"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              openContextAt(rect.right - 180, rect.bottom + 4, record);
                            }}
                            className="rounded p-1 text-muted-foreground opacity-70 hover:bg-muted hover:text-foreground hover:opacity-100"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Nested File Tree inside Left List */}
                      {isMulti && isExpanded ? (
                        <div className="border-t bg-muted/20 py-1">
                          {renderTreeNodes(record, treeNodes)}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {recordsQuery.hasNextPage ? (
                  <div className="p-3 text-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={recordsQuery.isFetchingNextPage}
                      onClick={() => recordsQuery.fetchNextPage()}
                      className="h-8 w-full text-xs"
                    >
                      {recordsQuery.isFetchingNextPage ? (
                        <>
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          加载中...
                        </>
                      ) : (
                        '加载更多'
                      )}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>

          {/* Sticky Batch Action Bar when >=1 selected */}
          {selectedIds.length > 0 ? (
            <div className="border-t bg-card px-3 py-2.5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Badge variant="secondary" className="tabular-nums">
                    已选 {selectedIds.length}
                  </Badge>
                  <span className="tabular-nums text-muted-foreground">
                    {formatBytes(selectedTotalSize)}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={downloadingTarball}
                    onClick={() => downloadTarballForIds(selectedIds)}
                    data-testid="batch-tarball-button"
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    {downloadingTarball ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <FolderArchive className="h-3 w-3" />
                    )}
                    打包 .tar
                  </Button>

                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        data-testid="batch-delete-button"
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <Trash2 className="h-3 w-3" />
                        删除
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>确认批量删除？</AlertDialogTitle>
                        <AlertDialogDescription>
                          将永久删除所选 {selectedIds.length} 条记录及其关联的 R2 文件与 Live 归档。
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          data-testid="confirm-batch-delete"
                          onClick={() => deleteMutation.mutate(selectedIds)}
                        >
                          确认删除
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="取消选择"
                    onClick={() => setSelectedIds([])}
                    className="h-7 w-7 text-muted-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* RIGHT PANE: File Preview / Binary Download */}
        <section
          className={cn(
            'flex-1 min-w-0 flex flex-col min-h-0 bg-background',
            mobileShowPreview ? 'flex' : 'hidden lg:flex'
          )}
        >
          {activeRecord ? (
            <DropPreviewPane
              record={activeRecord}
              file={activeFile}
              onBackMobile={closePreview}
              togglingPublic={mutatingPublicId === activeRecord.id}
              onTogglePublic={(isPublic) =>
                patchMutation.mutate({ id: activeRecord.id, isPublic })
              }
              onUpdateNote={async (note) => {
                await patchMutation.mutateAsync({ id: activeRecord.id, note });
              }}
              onDownloadTarball={() => downloadTarballForIds([activeRecord.id])}
              onRequestDelete={() => setPendingDeleteIds([activeRecord.id])}
              onQuickEdit={(f, editorType) =>
                startLiveMutation.mutate({ fileItemId: f.id, editorType })
              }
              onStartLive={(f, editorType) =>
                setLiveTarget({
                  fileItemId: f.id,
                  relativePath: f.relativePath,
                  editorType,
                })
              }
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <FileText className="h-10 w-10 opacity-30" />
              <p>从左侧选择一条记录或文件以预览</p>
            </div>
          )}
        </section>
      </div>

      {/* Right-click / Long-press Context Menu */}
      {contextMenu ? (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg animate-in fade-in-0 zoom-in-95"
        >
          {contextMenu.file ? (
            <>
              <button
                type="button"
                onClick={() => {
                  selectFileForPreview(contextMenu.record, contextMenu.file ?? null);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <FileText className="h-3.5 w-3.5" />
                预览文件
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.file!;
                  const isSingle =
                    contextMenu.record.files.length === 1 &&
                    !contextMenu.record.files[0].relativePath.includes('/');
                  const path = isSingle
                    ? `/f/${contextMenu.record.slug}`
                    : `/f/${contextMenu.record.slug}/${encodeDropFilePath(f.relativePath)}`;
                  void copyClipboard(`${window.location.origin}${path}`, '文件链接已复制');
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <Copy className="h-3.5 w-3.5" />
                复制直链
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadSingleFile(contextMenu.record, contextMenu.file!);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <Download className="h-3.5 w-3.5" />
                下载文件
              </button>
              <button
                type="button"
                onClick={() => {
                  void openRecordExternal(contextMenu.record, contextMenu.file);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                新窗口打开
              </button>
              {(() => {
                const f = contextMenu.file!;
                const ed = inferEditorType(f.relativePath);
                if (f.activeLiveId) {
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        navigate(`/live/${f.activeLiveId}`);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
                    >
                      <Activity className="h-3.5 w-3.5 text-emerald-500" />
                      进入 Live
                    </button>
                  );
                }
                if (ed) {
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        setLiveTarget({
                          fileItemId: f.id,
                          relativePath: f.relativePath,
                          editorType: ed,
                        });
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      发起 Live
                    </button>
                  );
                }
                return null;
              })()}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  void copyClipboard(
                    `${window.location.origin}/f/${contextMenu.record.slug}`,
                    '分享链接已复制'
                  );
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <Copy className="h-3.5 w-3.5" />
                复制分享链接
              </button>
              <button
                type="button"
                onClick={() => {
                  void openRecordExternal(contextMenu.record);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                新窗口打开
              </button>
              <button
                type="button"
                onClick={() => {
                  patchMutation.mutate({
                    id: contextMenu.record.id,
                    isPublic: !contextMenu.record.isPublic,
                  });
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                {contextMenu.record.isPublic ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    设为私有
                  </>
                ) : (
                  <>
                    <Globe className="h-3.5 w-3.5" />
                    设为公开
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingNoteTarget(contextMenu.record);
                  setNoteModalDraft(contextMenu.record.note);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <FileText className="h-3.5 w-3.5" />
                编辑备注
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadTarballForIds([contextMenu.record.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <FolderArchive className="h-3.5 w-3.5" />
                打包下载 (.tar)
              </button>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                onClick={() => {
                  setPendingDeleteIds([contextMenu.record.id]);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除记录
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* Single Delete Confirmation */}
      <AlertDialog
        open={Boolean(pendingDeleteIds)}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteIds(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除所选记录及其关联的 R2 文件与 Live 归档，操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDeleteIds) deleteMutation.mutate(pendingDeleteIds);
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Edit Note Modal (from context menu) */}
      <ResponsiveModal
        open={Boolean(editingNoteTarget)}
        onOpenChange={(open) => {
          if (!open) setEditingNoteTarget(null);
        }}
        title="编辑备注"
      >
        {editingNoteTarget ? (
          <div className="space-y-4">
            <Input
              value={noteModalDraft}
              onChange={(e) => setNoteModalDraft(e.target.value)}
              placeholder="输入备注..."
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditingNoteTarget(null)}>
                取消
              </Button>
              <Button
                disabled={patchMutation.isPending}
                onClick={async () => {
                  await patchMutation.mutateAsync({
                    id: editingNoteTarget.id,
                    note: noteModalDraft.trim(),
                  });
                  setEditingNoteTarget(null);
                }}
              >
                保存
              </Button>
            </div>
          </div>
        ) : null}
      </ResponsiveModal>

      {/* Start Live Modal */}
      <ResponsiveModal
        open={Boolean(liveTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setLiveTarget(null);
            setLivePassword('');
          }
        }}
        title="发起 Live 协作"
        description={liveTarget ? liveTarget.relativePath : undefined}
      >
        {liveTarget ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>编辑器类型</Label>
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
                  <SelectItem value="markdown">Markdown</SelectItem>
                  <SelectItem value="excalidraw">Excalidraw 白板</SelectItem>
                  <SelectItem value="drawio">draw.io 流程图</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="live-room-password">加入密码（可选）</Label>
              <Input
                id="live-room-password"
                type="password"
                value={livePassword}
                onChange={(e) => setLivePassword(e.target.value)}
                placeholder="留空则持链接免密加入"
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
                {startLiveMutation.isPending ? '创建中...' : '创建并进入'}
              </Button>
            </div>
          </div>
        ) : null}
      </ResponsiveModal>
    </div>
  );
}

export default AdminDropsPage;
