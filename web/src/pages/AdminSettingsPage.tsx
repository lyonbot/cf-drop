import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CloudUpload,
  Database,
  HardDrive,
  Laptop,
  Loader2,
  Moon,
  Radio,
  RefreshCw,
  RotateCcw,
  SearchCheck,
  Sun,
  Trash2,
} from 'lucide-react';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

type AnonTarget = 'anonUpload' | 'anonPipe';

interface AnonPatch {
  enabled: boolean;
  limitBytes?: number;
  durationMinutes?: number | null;
  resetUsage?: boolean;
}

interface AnonPanelProps {
  title: string;
  icon: typeof CloudUpload;
  config: AnonQuotaConfig;
  testIdPrefix: string;
  saving: boolean;
  isPipe?: boolean;
  onSave: (patch: AnonPatch) => Promise<void>;
}

function getEffectiveStatus(config: AnonQuotaConfig) {
  if (!config.enabled) {
    return { label: '已关闭', variant: 'secondary' as const };
  }
  if (config.expiresAt !== null && Date.now() >= config.expiresAt) {
    return { label: '已过期', variant: 'destructive' as const };
  }
  if (config.limitBytes > 0 && config.usedBytes + config.reservedBytes >= config.limitBytes) {
    return { label: '配额已满', variant: 'destructive' as const };
  }
  return { label: '运行中', variant: 'default' as const };
}

function formatCountdown(expiresAt: number): string {
  const diff = expiresAt - Date.now();
  if (diff <= 0) return '已过期';
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `剩余 ${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `剩余 ${hours} 小时`;
  return `剩余 ${Math.floor(hours / 24)} 天`;
}

function AnonQuotaCard({
  title,
  icon: Icon,
  config,
  testIdPrefix,
  saving,
  isPipe = false,
  onSave,
}: AnonPanelProps) {
  const initialLimitMb = String(Math.max(1, Math.round(config.limitBytes / (1024 * 1024))));
  const [limitMb, setLimitMb] = useState(initialLimitMb);
  const [durationMinutes, setDurationMinutes] = useState('');

  useEffect(() => {
    setLimitMb(String(Math.max(1, Math.round(config.limitBytes / (1024 * 1024)))));
  }, [config.limitBytes]);

  const parsedLimitNum = Number(limitMb);
  const limitValid =
    limitMb.trim() !== '' && Number.isInteger(parsedLimitNum) && parsedLimitNum >= 1;

  const parsedDurNum = Number(durationMinutes);
  const durationValid =
    durationMinutes.trim() === '' || (Number.isInteger(parsedDurNum) && parsedDurNum >= 0);

  const isFormValid = limitValid && durationValid;
  const isDirty = limitMb !== initialLimitMb || durationMinutes.trim() !== '';

  const usedTotal = config.usedBytes + config.reservedBytes;
  const usedPercent =
    config.limitBytes > 0 ? Math.min(100, Math.round((usedTotal / config.limitBytes) * 100)) : 0;
  const status = getEffectiveStatus(config);

  async function handleSaveDraft(resetUsage = false) {
    if (!isFormValid) return;
    const durVal = durationMinutes.trim();
    await onSave({
      enabled: config.enabled,
      limitBytes: parsedLimitNum * 1024 * 1024,
      durationMinutes: durVal === '' ? undefined : parsedDurNum === 0 ? null : parsedDurNum,
      resetUsage,
    });
    setDurationMinutes('');
  }

  return (
    <Card data-testid={`${testIdPrefix}-card`} className="py-4 gap-4">
      <CardHeader className="px-4 sm:px-5 pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CardTitle className="text-base truncate">{title}</CardTitle>
                {isDirty ? (
                  <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-500/40">
                    未保存
                  </Badge>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Badge variant={status.variant}>{status.label}</Badge>
            <Switch
              checked={config.enabled}
              disabled={saving}
              data-testid={`${testIdPrefix}-switch`}
              onCheckedChange={(checked) => {
                void onSave({ enabled: checked });
              }}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-4 sm:px-5 space-y-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
            <span>
              已用 {formatBytes(config.usedBytes)}
              {config.reservedBytes > 0 ? ` + 预占 ${formatBytes(config.reservedBytes)}` : ''} /{' '}
              {formatBytes(config.limitBytes)} ({usedPercent}%)
            </span>
            <span>轮次 #{config.epoch}</span>
          </div>
          <Progress
            value={usedPercent}
            className={cn(
              usedPercent >= 95
                ? '[&>[data-slot=progress-indicator]]:bg-destructive'
                : usedPercent >= 80
                  ? '[&>[data-slot=progress-indicator]]:bg-amber-500'
                  : ''
            )}
          />
          <p className="text-xs text-muted-foreground">
            {config.expiresAt
              ? `到期：${formatTime(config.expiresAt)} (${formatCountdown(config.expiresAt)})`
              : '有效期：不限时'}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-limit`} className="text-xs">
              配额上限 (MB)
            </Label>
            <Input
              id={`${testIdPrefix}-limit`}
              type="number"
              min={1}
              step={1}
              aria-invalid={!limitValid}
              value={limitMb}
              onChange={(e) => setLimitMb(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
            <div className="flex flex-wrap gap-1">
              {[50, 100, 500, 1024].map((mb) => (
                <button
                  key={mb}
                  type="button"
                  onClick={() => setLimitMb(String(mb))}
                  className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                </button>
              ))}
            </div>
            {!limitValid ? (
              <p className="text-[11px] text-destructive">请输入 &gt;= 1 的整数</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-duration`} className="text-xs">
              重设时长 (分钟，0 为不限)
            </Label>
            <Input
              id={`${testIdPrefix}-duration`}
              type="number"
              min={0}
              step={1}
              aria-invalid={!durationValid}
              placeholder="保持当前"
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['0', '不限'],
                  ['30', '30m'],
                  ['120', '2h'],
                  ['1440', '24h'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDurationMinutes(val)}
                  className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {label}
                </button>
              ))}
            </div>
            {!durationValid ? (
              <p className="text-[11px] text-destructive">请输入 &gt;= 0 的整数</p>
            ) : null}
          </div>
        </div>

        {isDirty ? (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            调整配额或时长将开启轮次 #{config.epoch + 1} 并清零已用计数
            {isPipe ? '（旧轮次匿名管道将停止接收写入）' : ''}。
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>
            {isDirty ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setLimitMb(initialLimitMb);
                  setDurationMinutes('');
                }}
                className="h-8 px-2 text-xs text-muted-foreground"
              >
                放弃更改
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving || !isFormValid}
                  className="h-8 gap-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置已用
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>重置已用配额计数？</AlertDialogTitle>
                  <AlertDialogDescription>
                    将把轮次推进至 #{config.epoch + 1} 并清零当前已用字节数
                    {isPipe ? '，正在运行的旧轮次匿名管道将无法继续写入' : ''}。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void handleSaveDraft(true)}>
                    确认重置
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <Button
              type="button"
              size="sm"
              disabled={saving || !isFormValid}
              onClick={() => void handleSaveDraft(false)}
              data-testid={`${testIdPrefix}-save`}
              className="h-8 gap-1.5 text-xs"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              保存配置
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function AdminSettingsPage() {
  const queryClient = useQueryClient();
  const { mode, setMode } = useTheme();
  const [savingTarget, setSavingTarget] = useState<AnonTarget | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: async () => {
      const res = await api.admin.settings.$get();
      if (!res.ok) throw new Error('Failed to load settings');
      return res.json();
    },
  });

  const mutation = useMutation({
    mutationFn: async (input: {
      target: AnonTarget;
      body: { anonUpload?: AnonPatch; anonPipe?: AnonPatch };
    }) => {
      setSavingTarget(input.target);
      const res = await api.admin.settings.$put({ json: input.body });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '保存配置失败');
      }
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['admin', 'settings'], data);
      queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
      toast.success('配置已更新');
    },
    onError: (err) => {
      toast.error((err as Error).message || '保存配置失败');
    },
    onSettled: () => setSavingTarget(null),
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
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || '迁移执行失败');
      }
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
    onError: (err) => toast.error((err as Error).message || '迁移执行失败'),
  });

  const scanReconcileMutation = useMutation({
    mutationFn: async () => {
      const res = await api.admin.reconcile.$post({ json: { mode: 'scan' } });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'R2 对账扫描失败');
      }
      return res.json();
    },
    onSuccess: (data) => {
      if (data.mode === 'scan') {
        setReconcileReport(data.report);
        toast.success(`扫描完成：发现 ${data.report.orphanKeys.length} 个孤儿对象`);
      }
    },
    onError: (err) => toast.error((err as Error).message || 'R2 对账扫描失败'),
  });

  const cleanupOrphansMutation = useMutation({
    mutationFn: async (keys: string[]) => {
      let deletedTotal = 0;
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        const res = await api.admin.reconcile.$post({ json: { mode: 'cleanup', keys: batch } });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || '清理孤儿对象失败');
        }
        const json = await res.json();
        if (json.mode === 'cleanup') deletedTotal += json.deletedCount;
      }
      return deletedTotal;
    },
    onSuccess: (deletedCount) => {
      toast.success(`已清理 ${deletedCount} 个 R2 孤儿对象`);
      scanReconcileMutation.mutate();
    },
    onError: (err) => toast.error((err as Error).message || '清理孤儿对象失败'),
  });

  const data = settingsQuery.data;

  return (
    <div className="space-y-6" data-testid="admin-settings-page">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">系统配置</h1>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => settingsQuery.refetch()}
          className="h-8 gap-1.5 text-xs"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', settingsQuery.isFetching && 'animate-spin')} />
          刷新
        </Button>
      </div>

      {/* Section 1: Anonymous Quotas */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          匿名访客配额
        </h2>
        {settingsQuery.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="h-60 animate-pulse rounded-xl bg-muted/60" />
            <div className="h-60 animate-pulse rounded-xl bg-muted/60" />
          </div>
        ) : settingsQuery.isError || !data ? (
          <Card className="py-6">
            <CardContent className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <p>加载配置失败</p>
              <Button variant="outline" size="sm" onClick={() => settingsQuery.refetch()}>
                重试
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <AnonQuotaCard
              title="匿名文件投递 (Drop)"
              icon={CloudUpload}
              config={data.anonUpload}
              testIdPrefix="anon-upload"
              saving={savingTarget === 'anonUpload'}
              onSave={async (patch) => {
                await mutation.mutateAsync({ target: 'anonUpload', body: { anonUpload: patch } });
              }}
            />
            <AnonQuotaCard
              title="匿名管道 (HTTP Pipe)"
              icon={Radio}
              config={data.anonPipe}
              testIdPrefix="anon-pipe"
              saving={savingTarget === 'anonPipe'}
              isPipe
              onSave={async (patch) => {
                await mutation.mutateAsync({ target: 'anonPipe', body: { anonPipe: patch } });
              }}
            />
          </div>
        )}
      </section>

      {/* Section 2: Appearance */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          界面外观
        </h2>
        <Card className="py-4">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5">
            <span className="text-sm font-medium">主题模式</span>
            <div className="inline-flex rounded-lg border p-0.5 text-xs">
              {(
                [
                  ['light', '浅色', Sun],
                  ['dark', '深色', Moon],
                  ['system', '跟随系统', Laptop],
                ] as const
              ).map(([val, label, Icon]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setMode(val)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors',
                    mode === val
                      ? 'bg-primary text-primary-foreground font-medium'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      <Separator />

      {/* Section 3: Maintenance Tools */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          数据迁移与存储维护
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card data-testid="legacy-migration-card" className="py-4 gap-3">
            <CardHeader className="px-4 sm:px-5 pb-0">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Database className="h-4 w-4" />
                </div>
                <CardTitle className="text-base">旧版数据迁移</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-4 sm:px-5 space-y-3">
              {migrationResult ? (
                <div
                  data-testid="legacy-migration-result"
                  className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1"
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
                  variant="outline"
                  size="sm"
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

          <Card data-testid="r2-reconcile-card" className="py-4 gap-3">
            <CardHeader className="px-4 sm:px-5 pb-0">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <HardDrive className="h-4 w-4" />
                </div>
                <CardTitle className="text-base">R2 存储对账</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-4 sm:px-5 space-y-3">
              {reconcileReport ? (
                <div
                  data-testid="r2-reconcile-report"
                  className="rounded-lg border bg-muted/30 p-3 text-xs space-y-2.5"
                >
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                    <div>
                      <p className="text-[11px] text-muted-foreground">R2 对象</p>
                      <p className="font-semibold">
                        {reconcileReport.totalR2Objects} ({formatBytes(reconcileReport.totalR2Bytes)})
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">D1 已知</p>
                      <p className="font-semibold">{reconcileReport.totalKnownKeys}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">孤儿对象</p>
                      <p className="font-semibold">
                        {reconcileReport.orphanKeys.length} ({formatBytes(reconcileReport.orphanBytes)})
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">R2 缺失</p>
                      <p
                        className={cn(
                          'font-semibold',
                          reconcileReport.missingInR2.length > 0 && 'text-amber-600'
                        )}
                      >
                        {reconcileReport.missingInR2.length}
                      </p>
                    </div>
                  </div>

                  {reconcileReport.orphanKeys.length > 0 ? (
                    <div className="max-h-36 overflow-y-auto space-y-1 border-t pt-2 font-mono">
                      {reconcileReport.orphanKeys.map((item) => (
                        <div key={item.key} className="flex items-center justify-between gap-2">
                          <span className="truncate">{item.key}</span>
                          <span className="shrink-0 text-muted-foreground tabular-nums">
                            {formatBytes(item.size)} · {formatTime(item.uploadedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-emerald-600 dark:text-emerald-400">
                      账本完全一致，未发现无主孤儿对象。
                    </p>
                  )}

                  {reconcileReport.missingInR2.length > 0 ? (
                    <div className="max-h-28 overflow-y-auto space-y-1 border-t pt-2 text-amber-600 dark:text-amber-400">
                      <p className="flex items-center gap-1 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        D1 中存在但 R2 缺失的 Key：
                      </p>
                      {reconcileReport.missingInR2.map((k) => (
                        <p key={k} className="truncate font-mono">
                          {k}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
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
                        size="sm"
                        disabled={cleanupOrphansMutation.isPending}
                        data-testid="cleanup-r2-orphans"
                        className="gap-1.5"
                      >
                        <Trash2 className="h-4 w-4" />
                        清理孤儿 ({reconcileReport.orphanKeys.length})
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          确认清理 {reconcileReport.orphanKeys.length} 个孤儿对象？
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          将永久删除未登记的 {formatBytes(reconcileReport.orphanBytes)} R2 对象。
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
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
      </section>
    </div>
  );
}
