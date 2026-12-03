import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, Radio, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { AnonQuotaConfig } from '@shared/schemas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

interface AnonPanelProps {
  title: string;
  description: string;
  icon: typeof CloudUpload;
  config: AnonQuotaConfig;
  testIdPrefix: string;
  saving: boolean;
  onSave: (patch: {
    enabled: boolean;
    limitBytes: number;
    durationMinutes?: number | null;
    resetUsage?: boolean;
  }) => void;
}

function AnonQuotaCard({
  title,
  description,
  icon: Icon,
  config,
  testIdPrefix,
  saving,
  onSave,
}: AnonPanelProps) {
  const [enabled, setEnabled] = useState(config.enabled);
  const [limitMb, setLimitMb] = useState(String(Math.max(1, Math.round(config.limitBytes / (1024 * 1024)))));
  const [durationMinutes, setDurationMinutes] = useState('');

  useEffect(() => {
    setEnabled(config.enabled);
    setLimitMb(String(Math.max(1, Math.round(config.limitBytes / (1024 * 1024)))));
  }, [config]);

  const usedPercent =
    config.limitBytes > 0
      ? Math.min(100, Math.round(((config.usedBytes + config.reservedBytes) / config.limitBytes) * 100))
      : 0;

  function buildPayload(nextEnabled: boolean, resetUsage = false) {
    const parsedMb = Math.max(1, Number(limitMb) || 100);
    const parsedDur = durationMinutes.trim() ? Math.max(0, Number(durationMinutes) || 0) : undefined;
    return {
      enabled: nextEnabled,
      limitBytes: parsedMb * 1024 * 1024,
      durationMinutes: parsedDur === undefined ? undefined : parsedDur === 0 ? null : parsedDur,
      resetUsage,
    };
  }

  return (
    <Card data-testid={`${testIdPrefix}-card`}>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base">{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={config.enabled ? 'default' : 'secondary'}>
              {config.enabled ? '已开启' : '已关闭'}
            </Badge>
            <Switch
              checked={enabled}
              disabled={saving}
              data-testid={`${testIdPrefix}-switch`}
              onCheckedChange={(checked) => {
                setEnabled(checked);
                onSave(buildPayload(checked));
              }}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              已使用 {formatBytes(config.usedBytes)}
              {config.reservedBytes > 0 ? `（预占 ${formatBytes(config.reservedBytes)}）` : ''}
              {' / '}
              上限 {formatBytes(config.limitBytes)}
            </span>
            <span>轮次 #{config.epoch}</span>
          </div>
          <Progress value={usedPercent} />
          {config.expiresAt ? (
            <p className="text-xs text-muted-foreground">到期时间：{formatTime(config.expiresAt)}</p>
          ) : (
            <p className="text-xs text-muted-foreground">开放时长：不限时（手动关闭或配额耗尽后停止）</p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-limit`}>配额上限 (MB)</Label>
            <Input
              id={`${testIdPrefix}-limit`}
              type="number"
              min={1}
              value={limitMb}
              onChange={(e) => setLimitMb(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-duration`}>开放时长 (分钟，0 表示不限)</Label>
            <Input
              id={`${testIdPrefix}-duration`}
              type="number"
              min={0}
              placeholder="保持当前"
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => onSave(buildPayload(enabled, true))}
            className="gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置已用并应用
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving}
            onClick={() => onSave(buildPayload(enabled, false))}
            data-testid={`${testIdPrefix}-save`}
          >
            保存配置
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function AdminSettingsPage() {
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: async () => {
      const res = await api.admin.settings.$get();
      if (!res.ok) throw new Error('Failed to load settings');
      return res.json();
    },
  });

  const mutation = useMutation({
    mutationFn: async (body: {
      anonUpload?: {
        enabled: boolean;
        limitBytes?: number;
        durationMinutes?: number | null;
        resetUsage?: boolean;
      };
      anonPipe?: {
        enabled: boolean;
        limitBytes?: number;
        durationMinutes?: number | null;
        resetUsage?: boolean;
      };
    }) => {
      const res = await api.admin.settings.$put({ json: body });
      if (!res.ok) throw new Error('Failed to update settings');
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['admin', 'settings'], data);
      queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
      toast.success('配置已更新');
    },
    onError: () => {
      toast.error('保存配置失败');
    },
  });

  const data = settingsQuery.data;

  return (
    <div className="space-y-6" data-testid="admin-settings-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">系统与匿名配额配置</h1>
        <p className="text-sm text-muted-foreground">
          控制访客匿名投递与匿名创建 HTTP Pipe 的开关、流量配额及开放时间窗。
        </p>
      </div>

      {data ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <AnonQuotaCard
            title="匿名文件投递 (Drop)"
            description="开启后未登录访客可在欢迎页上传文件或文本笔记。"
            icon={CloudUpload}
            config={data.anonUpload}
            testIdPrefix="anon-upload"
            saving={mutation.isPending}
            onSave={(patch) => mutation.mutate({ anonUpload: patch })}
          />
          <AnonQuotaCard
            title="匿名管道 (HTTP Pipe)"
            description="开启后未登录访客可创建流式管道，共享此流量配额上限。"
            icon={Radio}
            config={data.anonPipe}
            testIdPrefix="anon-pipe"
            saving={mutation.isPending}
            onSave={(patch) => mutation.mutate({ anonPipe: patch })}
          />
        </div>
      ) : (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            正在加载配置...
          </CardContent>
        </Card>
      )}
    </div>
  );
}
