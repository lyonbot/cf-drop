import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, FileText, FolderKanban, HardDrive, Radio } from 'lucide-react';
import { Link } from 'wouter';
import { UploadComposer } from '@/components/drop/UploadComposer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { PendingSharePayload } from '@/lib/share-store';

interface AdminDashboardProps {
  pendingShare: PendingSharePayload | null;
  onClearShare: () => void;
}

export function AdminDashboard({ pendingShare, onClearShare }: AdminDashboardProps) {
  const queryClient = useQueryClient();

  const statsQuery = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: async () => {
      const res = await api.admin.stats.$get();
      if (!res.ok) throw new Error('Failed to load stats');
      return res.json();
    },
  });

  const stats = statsQuery.data;

  return (
    <div className="space-y-6" data-testid="admin-dashboard">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">控制台概览</h1>
          <p className="text-sm text-muted-foreground">
            全量 R2 存储账本统计与快速投递面板
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/drops">管理全部文件</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/settings">匿名与系统配置</Link>
          </Button>
        </div>
      </div>

      {pendingShare ? (
        <Card className="border-primary/40 bg-primary/5" data-testid="admin-pending-share-banner">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4 text-primary" />
                待处理的系统分享内容
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={onClearShare}>
                清除
              </Button>
            </div>
            <CardDescription>
              来自 PWA Share Target 的文本与文件已自动预填至下方上传面板。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingShare.text ? (
              <pre className="max-h-32 overflow-auto rounded-lg border bg-background p-3 font-mono text-xs">
                {pendingShare.text}
              </pre>
            ) : null}
            {pendingShare.files.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {pendingShare.files.map((f, idx) => (
                  <Badge key={`${f.name}-${idx}`} variant="secondary">
                    {f.name} ({formatBytes(f.blob.size)})
                  </Badge>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">R2 总存储占用</CardTitle>
            <HardDrive className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums" data-testid="stat-total-bytes">
              {stats ? formatBytes(stats.totalBytes) : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              文件 + Live 讨论区 + Pipe 归档
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Drop 有效批次</CardTitle>
            <FolderKanban className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums" data-testid="stat-active-records">
              {stats ? stats.activeRecordsCount : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats ? `${stats.completedFilesCount} 个已落盘文件 (${formatBytes(stats.filesBytes)})` : '加载中...'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">活跃 HTTP Pipes</CardTitle>
            <Radio className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {stats ? stats.activePipesCount : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats ? `归档占用 ${formatBytes(stats.pipesBytes)}` : '加载中...'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">活跃 Live 会话</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {stats ? stats.activeLivesCount : '—'}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {stats ? `讨论区归档 ${formatBytes(stats.liveChatsBytes)}` : '加载中...'}
            </p>
          </CardContent>
        </Card>
      </div>

      <UploadComposer
        isAdmin={true}
        pendingShare={pendingShare}
        onClearShare={onClearShare}
        onUploaded={() => {
          queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
          queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
        }}
      />
    </div>
  );
}
