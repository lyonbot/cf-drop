import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, Database, HardDrive, Radio, RotateCcw, SearchCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { AnonQuotaConfig } from '@shared/schemas';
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

  const [migrationResult, setMigrationResult] = useState<{
    legacyTableFound: boolean;
    migratedRecords: number;
    skippedRecords: number;
    migratedFiles: number;
    totalBytesMigrated: number;
  } | null>(null);

  const [reconcileReport, setReconcileReport] = useState<{
    totalR2Objects: number;
    totalR2Bytes: number;
    totalKnownKeys: number;
    orphanKeys: Array<{ key: string; size: number; uploadedAt: number }>;
    orphanBytes: number;
    missingInR2: string[];
  } | null>(null);

  const migrateMutation = useMutation({
    mutationFn: async () => {
      const res = await api.admin['migrate-legacy'].$post();
      if (!res.ok) throw new Error('Migration failed');
      return res.json();
    },
    onSuccess: (report) => {
      setMigrationResult(report);
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(
        report.legacyTableFound
          ? `迁移完成：新增 ${report.migratedRecords} 条，跳过 ${report.skippedRecords} 条`
          : '未检测到旧版 upload_record 表'
      );
    },
    onError: () => toast.error('迁移执行失败'),
  });

  const scanReconcileMutation = useMutation({
    mutationFn: async () => {
      const res = await api.admin.reconcile.$post({ json: { mode: 'scan' } });
      if (!res.ok) throw new Error('Reconcile scan failed');
      return res.json();
    },
    onSuccess: (data) => {
      if (data.mode === 'scan') {
        setReconcileReport(data.report);
        toast.success(`对账扫描完成：发现 ${data.report.orphanKeys.length} 个孤儿对象`);
      }
    },
    onError: () => toast.error('R2 对账扫描失败'),
  });

  const cleanupOrphansMutation = useMutation({
    mutationFn: async (keys: string[]) => {
      const res = await api.admin.reconcile.$post({ json: { mode: 'cleanup', keys } });
      if (!res.ok) throw new Error('Cleanup failed');
      return res.json();
    },
    onSuccess: (data) => {
      if (data.mode === 'cleanup') {
        toast.success(`已清理 ${data.deletedCount} 个 R2 孤儿对象`);
        scanReconcileMutation.mutate();
      }
    },
    onError: () => toast.error('清理孤儿对象失败'),
  });

  const data = settingsQuery.data;

  return (
    <div className="space-y-6" data-testid="admin-settings-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">系统与匿名配额配置</h1>
        <p className="text-sm text-muted-foreground">
          控制访客匿名投递与匿名创建 HTTP Pipe 的开关、流量配额、旧版数据迁移及 R2 全量对账。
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

      {/* Phase 5 Tools: Legacy Migration & R2 Reconciliation */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card data-testid="legacy-migration-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Database className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-base">旧版数据一键迁移</CardTitle>
                <CardDescription>
                  幂等读取旧版 upload_record 表，免拷贝复用原 R2 对象并转换纯文本记录。
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {migrationResult ? (
              <div
                data-testid="legacy-migration-result"
                className="rounded-xl border bg-muted/30 p-3 text-xs space-y-1"
              >
                <p>
                  旧表状态：{migrationResult.legacyTableFound ? '已检测到 upload_record' : '未发现旧表'}
                </p>
                <p>
                  新增迁移：{migrationResult.migratedRecords} 条记录 /{' '}
                  {migrationResult.migratedFiles} 个文件（{formatBytes(migrationResult.totalBytesMigrated)}）
                </p>
                <p>幂等跳过：{migrationResult.skippedRecords} 条已存在记录</p>
              </div>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="button"
                disabled={migrateMutation.isPending}
                onClick={() => migrateMutation.mutate()}
                data-testid="run-legacy-migration"
                className="gap-1.5"
              >
                <Database className="h-4 w-4" />
                {migrateMutation.isPending ? '迁移中...' : '一键迁移旧数据'}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="r2-reconcile-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <HardDrive className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-base">R2 存储全量对账</CardTitle>
                <CardDescription>
                  遍历 R2 存储桶与 D1 账本（文件 + Live 讨论区 + Pipe 归档）比对，识别并按确认清理孤儿对象。
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {reconcileReport ? (
              <div
                data-testid="r2-reconcile-report"
                className="rounded-xl border bg-muted/30 p-3 text-xs space-y-2"
              >
                <div className="flex flex-wrap gap-3">
                  <span>R2 实际对象：{reconcileReport.totalR2Objects} ({formatBytes(reconcileReport.totalR2Bytes)})</span>
                  <span>D1 已知 Key：{reconcileReport.totalKnownKeys}</span>
                  <span>
                    孤儿对象：{reconcileReport.orphanKeys.length} ({formatBytes(reconcileReport.orphanBytes)})
                  </span>
                </div>
                {reconcileReport.orphanKeys.length > 0 ? (
                  <div className="max-h-32 overflow-y-auto space-y-1 border-t pt-2 font-mono">
                    {reconcileReport.orphanKeys.map((item) => (
                      <div key={item.key} className="flex justify-between gap-2">
                        <span className="truncate">{item.key}</span>
                        <span className="shrink-0 text-muted-foreground">{formatBytes(item.size)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-emerald-600 dark:text-emerald-400">
                    账本完全一致，未发现无主孤儿对象。
                  </p>
                )}
              </div>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={scanReconcileMutation.isPending}
                onClick={() => scanReconcileMutation.mutate()}
                data-testid="scan-r2-reconcile"
                className="gap-1.5"
              >
                <SearchCheck className="h-4 w-4" />
                {scanReconcileMutation.isPending ? '扫描中...' : '扫描对账'}
              </Button>

              {reconcileReport && reconcileReport.orphanKeys.length > 0 ? (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={cleanupOrphansMutation.isPending}
                      data-testid="cleanup-r2-orphans"
                      className="gap-1.5"
                    >
                      <Trash2 className="h-4 w-4" />
                      清理孤儿对象 ({reconcileReport.orphanKeys.length})
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>确认清理 {reconcileReport.orphanKeys.length} 个孤儿对象？</AlertDialogTitle>
                      <AlertDialogDescription>
                        将永久删除 D1 账本中未登记的 {formatBytes(reconcileReport.orphanBytes)} R2 对象。
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>取消</AlertDialogCancel>
                      <AlertDialogAction
                        data-testid="confirm-cleanup-orphans"
                        onClick={() =>
                          cleanupOrphansMutation.mutate(
                            reconcileReport.orphanKeys.map((k) => k.key)
                          )
                        }
                      >
                        确认清理
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
