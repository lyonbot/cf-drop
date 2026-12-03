import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Plus, PowerOff, Radio, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

export function AdminPipesPage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [newPipeId, setNewPipeId] = useState('');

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
      if (!res.ok) throw new Error('Failed to create pipe');
      return res.json();
    },
    onSuccess: (data) => {
      setNewPipeId('');
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      toast.success(`管道 /pipe/${data.id} 已就绪`);
      navigate(`/pipe/${encodeURIComponent(data.id)}`);
    },
  });

  const closeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.pipes[':id'].close.$post({ param: { id } });
      if (!res.ok) throw new Error('Failed to close pipe');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('管道已关闭并归档');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.pipes[':id'].$delete({ param: { id } });
      if (!res.ok) throw new Error('Failed to delete pipe');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'pipes'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('管道及 R2 归档已删除');
    },
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate(newPipeId.trim());
  }

  const items = pipesQuery.data?.items ?? [];

  return (
    <div className="space-y-6" data-testid="admin-pipes-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">HTTP Pipes 管道管理</h1>
        <p className="text-sm text-muted-foreground">
          基于 Durable Objects 的实时字节流 Pub/Sub 管道，支持 30MB 环形历史缓冲与自动 R2 归档。
        </p>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">新建管道</CardTitle>
          <CardDescription>输入自定义管道名称（留空则自动生成短 ID）</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={newPipeId}
              onChange={(e) => setNewPipeId(e.target.value)}
              placeholder="例如: ci-logs (可选)"
              className="max-w-sm font-mono"
              data-testid="admin-new-pipe-input"
            />
            <Button
              type="submit"
              disabled={createMutation.isPending}
              data-testid="admin-create-pipe-button"
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" />
              创建并打开控制台
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">管道列表 ({items.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">暂无管道记录</div>
          ) : (
            items.map((pipe) => (
              <div
                key={pipe.id}
                data-testid={`pipe-row-${pipe.id}`}
                className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Radio className="h-4 w-4 text-primary" />
                    <Link
                      href={`/pipe/${encodeURIComponent(pipe.id)}`}
                      className="font-mono text-sm font-semibold hover:underline"
                    >
                      /pipe/{pipe.id}
                    </Link>
                    <Badge variant={pipe.status === 'active' ? 'default' : 'secondary'}>
                      {pipe.status}
                    </Badge>
                    {pipe.isAnon ? <Badge variant="outline">匿名</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    累计写入 {formatBytes(pipe.totalBytesWritten)}
                    {pipe.r2Key ? ` · R2: ${pipe.r2Key} (${formatBytes(pipe.r2SizeBytes)})` : ''}
                    {` · 创建于 ${formatTime(pipe.createdAt)}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm" className="gap-1.5">
                    <Link href={`/pipe/${encodeURIComponent(pipe.id)}`}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      控制台
                    </Link>
                  </Button>
                  {pipe.status === 'active' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => closeMutation.mutate(pipe.id)}
                      className="gap-1.5"
                    >
                      <PowerOff className="h-3.5 w-3.5" />
                      关闭
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => deleteMutation.mutate(pipe.id)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
