import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FileText, Lock, Radio, ShieldCheck, Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import type { PublicConfig } from '@shared/schemas';
import { UploadComposer } from '@/components/drop/UploadComposer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { PendingSharePayload } from '@/lib/share-store';

interface WelcomePageProps {
  config: PublicConfig;
  pendingShare: PendingSharePayload | null;
  onClearShare: () => void;
  onOpenLogin: () => void;
}

export function WelcomePage({
  config,
  pendingShare,
  onClearShare,
  onOpenLogin,
}: WelcomePageProps) {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [pipeName, setPipeName] = useState('');

  const showAnonDrop = config.anonUpload.canSubmit;
  const showAnonPipe = config.anonPipe.canCreate;
  const hasAnyAnon = showAnonDrop || showAnonPipe;

  async function handleQuickPipe(e: FormEvent) {
    e.preventDefault();
    const res = await api.pipes.$post({
      json: { id: pipeName.trim() || undefined },
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(err.error || '创建管道失败');
      return;
    }
    const data = await res.json();
    navigate(`/pipe/${encodeURIComponent(data.id)}`);
  }

  return (
    <div className="space-y-8 py-4">
      <section className="relative overflow-hidden rounded-2xl border bg-card p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="gap-1.5 font-medium">
                <Sparkles className="h-3.5 w-3.5" />
                Cloudflare Edge Relay
              </Badge>
              {!hasAnyAnon ? (
                <Badge variant="outline" className="gap-1 text-muted-foreground">
                  <Lock className="h-3 w-3" />
                  私有实例
                </Badge>
              ) : null}
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              个人私有数据中转与实时协作平台
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
              基于 Cloudflare Workers、D1、R2 与 Durable Objects 构建。支持分片流式文件投递、静态站托管、实时协同编辑与 HTTP 流式多播管道。
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Button size="lg" onClick={onOpenLogin} data-testid="welcome-login-button" className="gap-2">
              <ShieldCheck className="h-4 w-4" />
              管理员登录
            </Button>
          </div>
        </div>
      </section>

      {pendingShare ? (
        <Card className="border-primary/40 bg-primary/5" data-testid="pending-share-banner">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-4 w-4 text-primary" />
                已捕获来自系统分享的内容
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={onClearShare}>
                清除暂存
              </Button>
            </div>
            <CardDescription>
              {showAnonDrop
                ? '匿名投递已开启，已自动填入下方上传器，可直接投递或登录保存至管理员空间。'
                : '当前实例未开启匿名上传，请先登录管理员账号以继续上传暂存内容。'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {pendingShare.text ? (
              <pre
                data-testid="pending-share-text"
                className="max-h-32 overflow-auto rounded-lg border bg-background p-3 font-mono text-xs"
              >
                {pendingShare.text}
              </pre>
            ) : null}
            {pendingShare.files.length > 0 ? (
              <div className="flex flex-wrap gap-2" data-testid="pending-share-files">
                {pendingShare.files.map((f, idx) => (
                  <Badge key={`${f.name}-${idx}`} variant="secondary">
                    {f.name} ({f.blob.size} B)
                  </Badge>
                ))}
              </div>
            ) : null}
            {!showAnonDrop ? (
              <div className="pt-1">
                <Button size="sm" onClick={onOpenLogin}>
                  登录并继续上传
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {hasAnyAnon ? (
        <div className="space-y-6">
          {showAnonDrop ? (
            <div data-testid="anon-drop-card">
              <UploadComposer
                isAdmin={false}
                pendingShare={pendingShare}
                onClearShare={onClearShare}
                onUploaded={() => {
                  queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
                }}
              />
            </div>
          ) : null}

          {showAnonPipe ? (
            <Card data-testid="anon-pipe-card" className="transition-shadow hover:shadow-md">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Radio className="h-5 w-5" />
                    </div>
                    <div>
                      <CardTitle className="text-lg">快速创建 HTTP Pipe</CardTitle>
                      <CardDescription>
                        输入自定义管道标识（或留空自动生成），立即进入实时字节流 Pub/Sub 控制台与 curl 终端。
                      </CardDescription>
                    </div>
                  </div>
                  <Badge variant="secondary">匿名 Pipe 开放中</Badge>
                </div>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleQuickPipe} className="flex gap-2">
                  <Input
                    value={pipeName}
                    onChange={(e) => setPipeName(e.target.value)}
                    placeholder="例如: build-logs (可选)"
                    data-testid="anon-pipe-name-input"
                  />
                  <Button type="submit" className="shrink-0 gap-1.5" data-testid="anon-pipe-submit">
                    进入
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : (
        <Card data-testid="private-instance-card" className="border-dashed bg-muted/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="h-4 w-4 text-muted-foreground" />
              当前未开启匿名投递或匿名管道
            </CardTitle>
            <CardDescription>
              如果您持有分享链接（/f/:id）、协作房间链接（/live/:id）或管道地址（/pipe/:id），可直接通过链接访问；管理员可登录后台统一管理与配置。
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}
