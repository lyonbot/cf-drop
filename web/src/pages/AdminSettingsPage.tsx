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
import { t } from '@/i18n/messages/admin-settings';
import { tc } from '@/i18n/messages/common';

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
    return { label: t('statusOff'), variant: 'secondary' as const };
  }
  if (config.expiresAt !== null && Date.now() >= config.expiresAt) {
    return { label: t('statusExpired'), variant: 'destructive' as const };
  }
  if (config.limitBytes > 0 && config.usedBytes + config.reservedBytes >= config.limitBytes) {
    return { label: t('statusFull'), variant: 'destructive' as const };
  }
  return { label: t('statusRunning'), variant: 'default' as const };
}

function formatCountdown(expiresAt: number): string {
  const diff = expiresAt - Date.now();
  if (diff <= 0) return t('expired');
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return t('minutesLeft', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('hoursLeft', { n: hours });
  return t('daysLeft', { n: Math.floor(hours / 24) });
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
                    {t('unsaved')}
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
              {t('used', { bytes: formatBytes(config.usedBytes) })}
              {config.reservedBytes > 0 ? t('reserved', { bytes: formatBytes(config.reservedBytes) }) : ''} /{' '}
              {formatBytes(config.limitBytes)} ({usedPercent}%)
            </span>
            <span>{t('epoch', { n: config.epoch })}</span>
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
              ? t('expiresAt', {
                  time: formatTime(config.expiresAt),
                  left: formatCountdown(config.expiresAt),
                })
              : t('noExpiry')}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-limit`} className="text-xs">
              {t('limitLabel')}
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
              <p className="text-[11px] text-destructive">{t('limitInvalid')}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${testIdPrefix}-duration`} className="text-xs">
              {t('durationLabel')}
            </Label>
            <Input
              id={`${testIdPrefix}-duration`}
              type="number"
              min={0}
              step={1}
              aria-invalid={!durationValid}
              placeholder={t('durationPlaceholder')}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['0', t('durationUnlimited')],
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
              <p className="text-[11px] text-destructive">{t('durationInvalid')}</p>
            ) : null}
          </div>
        </div>

        {isDirty ? (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            {t(isPipe ? 'dirtyWarningPipe' : 'dirtyWarning', { n: config.epoch + 1 })}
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
                {t('discardChanges')}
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
                  {t('resetUsage')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('resetUsageTitle')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t(isPipe ? 'resetUsageDescPipe' : 'resetUsageDesc', { n: config.epoch + 1 })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{tc('cancel')}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void handleSaveDraft(true)}>
                    {t('confirmReset')}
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
              {t('saveConfig')}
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
        throw new Error(err.error || t('saveFailed'));
      }
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['admin', 'settings'], data);
      queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
      toast.success(t('configUpdated'));
    },
    onError: (err) => {
      toast.error((err as Error).message || t('saveFailed'));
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
        throw new Error(err.error || t('migrateFailed'));
      }
      return res.json();
    },
    onSuccess: (report) => {
      setMigrationResult(report);
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(
        report.legacyTableFound
          ? t('migrateDone', { migrated: report.migratedRecords, skipped: report.skippedRecords })
          : t('noLegacyTable')
      );
    },
    onError: (err) => toast.error((err as Error).message || t('migrateFailed')),
  });

  const scanReconcileMutation = useMutation({
    mutationFn: async () => {
      const res = await api.admin.reconcile.$post({ json: { mode: 'scan' } });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || t('scanFailed'));
      }
      return res.json();
    },
    onSuccess: (data) => {
      if (data.mode === 'scan') {
        setReconcileReport(data.report);
        toast.success(t('scanDone', { n: data.report.orphanKeys.length }));
      }
    },
    onError: (err) => toast.error((err as Error).message || t('scanFailed')),
  });

  const cleanupOrphansMutation = useMutation({
    mutationFn: async (keys: string[]) => {
      let deletedTotal = 0;
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        const res = await api.admin.reconcile.$post({ json: { mode: 'cleanup', keys: batch } });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || t('cleanupFailed'));
        }
        const json = await res.json();
        if (json.mode === 'cleanup') deletedTotal += json.deletedCount;
      }
      return deletedTotal;
    },
    onSuccess: (deletedCount) => {
      toast.success(t('cleanupDone', { n: deletedCount }));
      scanReconcileMutation.mutate();
    },
    onError: (err) => toast.error((err as Error).message || t('cleanupFailed')),
  });

  const data = settingsQuery.data;

  return (
    <div className="space-y-6" data-testid="admin-settings-page">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">{t('pageTitle')}</h1>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => settingsQuery.refetch()}
          className="h-8 gap-1.5 text-xs"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', settingsQuery.isFetching && 'animate-spin')} />
          {tc('refresh')}
        </Button>
      </div>

      {/* Section 1: Anonymous Quotas */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('anonSection')}
        </h2>
        {settingsQuery.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="h-60 animate-pulse rounded-xl bg-muted/60" />
            <div className="h-60 animate-pulse rounded-xl bg-muted/60" />
          </div>
        ) : settingsQuery.isError || !data ? (
          <Card className="py-6">
            <CardContent className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <p>{t('loadFailed')}</p>
              <Button variant="outline" size="sm" onClick={() => settingsQuery.refetch()}>
                {tc('retry')}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <AnonQuotaCard
              title={t('anonDropTitle')}
              icon={CloudUpload}
              config={data.anonUpload}
              testIdPrefix="anon-upload"
              saving={savingTarget === 'anonUpload'}
              onSave={async (patch) => {
                await mutation.mutateAsync({ target: 'anonUpload', body: { anonUpload: patch } });
              }}
            />
            <AnonQuotaCard
              title={t('anonPipeTitle')}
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
          {t('appearanceSection')}
        </h2>
        <Card className="py-4">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5">
            <span className="text-sm font-medium">{t('themeMode')}</span>
            <div className="inline-flex rounded-lg border p-0.5 text-xs">
              {(
                [
                  ['light', t('themeLight'), Sun],
                  ['dark', t('themeDark'), Moon],
                  ['system', t('themeSystem'), Laptop],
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
          {t('maintenanceSection')}
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card data-testid="legacy-migration-card" className="py-4 gap-3">
            <CardHeader className="px-4 sm:px-5 pb-0">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Database className="h-4 w-4" />
                </div>
                <CardTitle className="text-base">{t('legacyMigration')}</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-4 sm:px-5 space-y-3">
              {migrationResult ? (
                <div
                  data-testid="legacy-migration-result"
                  className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1"
                >
                  <p>
                    {t(migrationResult.legacyTableFound ? 'legacyStatusFound' : 'legacyStatusMissing')}
                  </p>
                  <p>
                    {t('migratedLine', {
                      records: migrationResult.migratedRecords,
                      files: migrationResult.migratedFiles,
                      bytes: formatBytes(migrationResult.totalBytesMigrated),
                    })}
                  </p>
                  <p>{t('skippedLine', { n: migrationResult.skippedRecords })}</p>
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
                  {migrateMutation.isPending ? t('migrating') : t('runMigration')}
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
                <CardTitle className="text-base">{t('reconcileTitle')}</CardTitle>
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
                      <p className="text-[11px] text-muted-foreground">{t('r2Objects')}</p>
                      <p className="font-semibold">
                        {reconcileReport.totalR2Objects} ({formatBytes(reconcileReport.totalR2Bytes)})
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">{t('d1Known')}</p>
                      <p className="font-semibold">{reconcileReport.totalKnownKeys}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">{t('orphans')}</p>
                      <p className="font-semibold">
                        {reconcileReport.orphanKeys.length} ({formatBytes(reconcileReport.orphanBytes)})
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">{t('missingInR2')}</p>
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
                      {t('allConsistent')}
                    </p>
                  )}

                  {reconcileReport.missingInR2.length > 0 ? (
                    <div className="max-h-28 overflow-y-auto space-y-1 border-t pt-2 text-amber-600 dark:text-amber-400">
                      <p className="flex items-center gap-1 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {t('missingKeys')}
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
                  {scanReconcileMutation.isPending ? t('scanning') : t('scan')}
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
                        {t('cleanupOrphans', { n: reconcileReport.orphanKeys.length })}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {t('cleanupTitle', { n: reconcileReport.orphanKeys.length })}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {t('cleanupDesc', { bytes: formatBytes(reconcileReport.orphanBytes) })}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{tc('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          data-testid="confirm-cleanup-orphans"
                          onClick={() =>
                            cleanupOrphansMutation.mutate(
                              reconcileReport.orphanKeys.map((k) => k.key)
                            )
                          }
                        >
                          {t('confirmCleanup')}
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
