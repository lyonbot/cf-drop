import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ExternalLink, FileJson, Lock, PowerOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { toast } from 'sonner';
import { ResponsiveModal } from '@/components/layout/ResponsiveModal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

interface ChatLogItem {
  id: number;
  senderName: string;
  isAdmin: boolean;
  text: string;
  createdAt: number;
}

export function AdminLivePage() {
  const queryClient = useQueryClient();
  const [chatPreviewId, setChatPreviewId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatLogItem[]>([]);

  const liveQuery = useQuery({
    queryKey: ['admin', 'live'],
    queryFn: async () => {
      const res = await api.admin.live.$get();
      if (!res.ok) throw new Error('Failed to load live sessions');
      return res.json();
    },
  });

  const endMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.live[':id'].end.$post({ param: { id } });
      if (!res.ok) throw new Error('Failed to end session');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('Live 会话已结束并归档');
    },
  });

  const deleteChatMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.live[':id'].chat.$delete({ param: { id } });
      if (!res.ok) throw new Error('Failed to delete chat archive');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success('已删除 Live 讨论区归档');
    },
  });

  async function openChatPreview(id: string) {
    const res = await api.admin.live[':id'].chat.$get({ param: { id } });
    if (!res.ok) {
      toast.error('读取讨论记录失败');
      return;
    }
    const data = await res.json();
    setChatMessages(data.messages as ChatLogItem[]);
    setChatPreviewId(id);
  }

  const items = liveQuery.data?.items ?? [];

  return (
    <div className="space-y-6" data-testid="admin-live-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Live 实时协作管理</h1>
        <p className="text-sm text-muted-foreground">
          查看进行中与已归档的 Markdown / tldraw / draw.io 协作房间，支持手动终止与独立清理讨论区 .jsonl。
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">协作会话列表 ({items.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              暂无 Live 会话，可在「文件与文本」页面对任意 .md / .tldr / .drawio 文件发起协作。
            </div>
          ) : (
            items.map((session) => (
              <div
                key={session.id}
                data-testid={`live-row-${session.id}`}
                className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Activity className="h-4 w-4 text-primary" />
                    <Link
                      href={`/live/${session.id}`}
                      className="font-mono text-sm font-semibold hover:underline"
                    >
                      /live/{session.id}
                    </Link>
                    <Badge variant={session.status === 'active' ? 'default' : 'secondary'}>
                      {session.status}
                    </Badge>
                    <Badge variant="outline">{session.editorType}</Badge>
                    {session.hasPassword ? (
                      <Badge variant="outline" className="gap-1">
                        <Lock className="h-3 w-3" />
                        密码保护
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground font-mono truncate">
                    /f/{session.recordSlug}/{session.relativePath} ({formatBytes(session.fileSizeBytes)})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    创建于 {formatTime(session.createdAt)}
                    {session.endedAt ? ` · 结束于 ${formatTime(session.endedAt)}` : ''}
                    {session.chatSizeBytes > 0
                      ? ` · 讨论区归档 ${formatBytes(session.chatSizeBytes)}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm" className="gap-1.5">
                    <Link href={`/live/${session.id}`}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      进入
                    </Link>
                  </Button>
                  {session.status === 'active' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => endMutation.mutate(session.id)}
                      data-testid={`admin-end-live-${session.id}`}
                      className="gap-1.5"
                    >
                      <PowerOff className="h-3.5 w-3.5" />
                      结束
                    </Button>
                  ) : null}
                  {session.chatSizeBytes > 0 ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openChatPreview(session.id)}
                        data-testid={`view-live-chat-${session.id}`}
                        className="gap-1.5"
                      >
                        <FileJson className="h-3.5 w-3.5" />
                        讨论记录
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => deleteChatMutation.mutate(session.id)}
                        data-testid={`delete-live-chat-${session.id}`}
                        className="text-muted-foreground hover:text-destructive"
                        title="单独删除讨论区归档"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <ResponsiveModal
        open={Boolean(chatPreviewId)}
        onOpenChange={(open) => !open && setChatPreviewId(null)}
        title={`讨论记录 /live/${chatPreviewId ?? ''}`}
      >
        <div className="max-h-80 space-y-2 overflow-y-auto">
          {chatMessages.map((m) => (
            <div key={m.id} className="rounded-lg border bg-muted/30 p-2.5 text-xs space-y-1">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-semibold text-foreground">{m.senderName}</span>
                <span>{formatTime(m.createdAt)}</span>
              </div>
              <p className="whitespace-pre-wrap">{m.text}</p>
            </div>
          ))}
        </div>
      </ResponsiveModal>
    </div>
  );
}

export default AdminLivePage;
