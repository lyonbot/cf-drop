import {
  ArrowRight,
  ClipboardPaste,
  CloudUpload,
  FileText,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import type { PublicConfig } from '@shared/schemas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
  const [, navigate] = useLocation();
  const [pipeName, setPipeName] = useState('');

  const showAnonDrop = config.anonUpload.canSubmit;
  const showAnonPipe = config.anonPipe.canCreate;
  const hasAnyAnon = showAnonDrop || showAnonPipe;

  function handleQuickPipe(e: FormEvent) {
    e.preventDefault();
    const cleaned = pipeName
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const targetId = cleaned || `pipe-${Math.random().toString(36).slice(2, 8)}`;
    navigate(`/pipe/${encodeURIComponent(targetId)}`);
  }

  return (
    <div className="space-y-8 py-4">
      {/* Hero Banner */}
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

      {/* Pending PWA Share Target banner when guest arrived via /api/share_target/ */}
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
                ? '匿名投递已开启，可直接提交或登录后保存至管理员空间。'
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

      {/* Dynamic Anonymous Entry Cards */}
      {hasAnyAnon ? (
        <div className="grid gap-6 md:grid-cols-2">
          {showAnonDrop ? (
            <Card data-testid="anon-drop-card" className="flex flex-col justify-between transition-shadow hover:shadow-md">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <CloudUpload className="h-5 w-5" />
                  </div>
                  <Badge variant="secondary">匿名投递开放中</Badge>
                </div>
                <CardTitle className="pt-3 text-lg">匿名文件 / 文本投递</CardTitle>
                <CardDescription>
                  支持点击选文件、拖拽文件夹或全局 Ctrl/Cmd + V 粘贴文本与图片。投递后仅返回本次分享链接，历史记录严格保密。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/40 px-4 py-8 text-center">
                  <ClipboardPaste className="mb-2 h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">拖拽文件到此处或使用上传面板</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    10MB 分片流式上传 · 单向投递不可枚举
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {showAnonPipe ? (
            <Card data-testid="anon-pipe-card" className="flex flex-col justify-between transition-shadow hover:shadow-md">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Radio className="h-5 w-5" />
                  </div>
                  <Badge variant="secondary">匿名 Pipe 开放中</Badge>
                </div>
                <CardTitle className="pt-3 text-lg">快速创建 HTTP Pipe</CardTitle>
                <CardDescription>
                  输入自定义管道标识（或留空自动生成），立即进入实时字节流 Pub/Sub 控制台与 curl 终端。
                </CardDescription>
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
