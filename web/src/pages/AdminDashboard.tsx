import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  FileText,
  FolderKanban,
  HardDrive,
  Pencil,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { toast } from 'sonner';
import { NewBoardCard } from '@/components/drop/NewBoardCard';
import { UploadComposer } from '@/components/drop/UploadComposer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getRecordDisplayInfo, inferQuickEditType } from '@/components/drop/drop-tree-utils';
import { useStartLive } from '@/hooks/use-start-live';
import { api } from '@/lib/api';
import { formatBytes, formatRelativeTime, formatTime } from '@/lib/format';
import type { PendingSharePayload } from '@/lib/share-store';
import { t } from '@/i18n/messages/admin-dashboard';
import { tc } from '@/i18n/messages/common';

interface AdminDashboardProps {
  pendingShare: PendingSharePayload | null;
  onClearShare: () => void;
}

export function AdminDashboard({ pendingShare, onClearShare }: AdminDashboardProps) {
  const queryClient = useQueryClient();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const startLive = useStartLive();

  const statsQuery = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: async () => {
      const res = await api.admin.stats.$get();
      if (!res.ok) throw new Error('Failed to load stats');
      return res.json();
    },
  });

  const recentQuery = useQuery({
    queryKey: ['admin', 'records', 'recent'],
    queryFn: async () => {
      const res = await api.admin.records.$get({
        query: { limit: '5', sort: 'created_at', order: 'desc' },
      });
      if (!res.ok) throw new Error('Failed to load recent drops');
      return res.json();
    },
  });

  const stats = statsQuery.data;
  const recentItems = recentQuery.data?.items ?? [];

  async function copyUrl(id: string, slug: string) {
    const url = `${window.location.origin}/f/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      toast.success(t('linkCopied'));
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      toast.error(tc('copyFailed'));
    }
  }

  return (
    <div className="space-y-5" data-testid="admin-dashboard">
      {/* Compact Clickable KPI Bar */}
      {statsQuery.isError ? (
        <div className="flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-xs">
          <span className="text-destructive">{t('statsLoadFailed')}</span>
          <Button variant="outline" size="sm" onClick={() => statsQuery.refetch()} className="h-7 gap-1">
            <RefreshCw className="h-3 w-3" />
            {tc('retry')}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Link
            href="/admin/settings"
            className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 transition-colors hover:bg-muted/40"
          >
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{t('statStorage')}</p>
              <p className="text-base font-bold tabular-nums truncate" data-testid="stat-total-bytes">
                {stats ? formatBytes(stats.totalBytes) : '—'}
              </p>
            </div>
            <HardDrive className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>

          <Link
            href="/admin/drops"
            className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 transition-colors hover:bg-muted/40"
          >
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{t('statRecords')}</p>
              <p className="text-base font-bold tabular-nums truncate" data-testid="stat-active-records">
                {stats ? stats.activeRecordsCount : '—'}
              </p>
            </div>
            <FolderKanban className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>

          <Link
            href="/admin/pipes"
            className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 transition-colors hover:bg-muted/40"
          >
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{t('statPipes')}</p>
              <p className="text-base font-bold tabular-nums truncate">
                {stats ? stats.activePipesCount : '—'}
              </p>
            </div>
            <Radio className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>

          <Link
            href="/admin/live"
            className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 transition-colors hover:bg-muted/40"
          >
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{t('statLives')}</p>
              <p className="text-base font-bold tabular-nums truncate">
                {stats ? stats.activeLivesCount : '—'}
              </p>
            </div>
            <Activity className="h-4 w-4 shrink-0 text-muted-foreground" />
          </Link>
        </div>
      )}

      {pendingShare ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3.5 py-2 text-xs"
          data-testid="admin-pending-share-banner"
        >
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 shrink-0 text-primary" />
            <span className="font-medium truncate">
              {t('shareFilled')}
              {pendingShare.files.length > 0 ? t('shareFiles', { n: pendingShare.files.length }) : ''}
            </span>
          </div>
          <Button variant="ghost" size="sm" onClick={onClearShare} className="h-7 px-2 text-xs">
            {t('clear')}
          </Button>
        </div>
      ) : null}

      <UploadComposer
        isAdmin={true}
        pendingShare={pendingShare}
        onClearShare={onClearShare}
        onUploaded={() => {
          queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
          queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
        }}
      />

      <NewBoardCard />

      {recentItems.length > 0 ? (
        <div className="rounded-xl border bg-card">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-xs font-medium text-muted-foreground">{t('recentDrops')}</span>
            <Link
              href="/admin/drops"
              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              {t('allFiles')}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="divide-y">
            {recentItems.map((item) => {
              const firstFile = item.files[0];
              const title = firstFile
                ? firstFile.relativePath.split('/').pop() || firstFile.relativePath
                : item.slug;
              const { liveFile } = getRecordDisplayInfo(item);
              // Without an open Live, single editable files get the same one-click "Edit" as the
              // drops page (opens a Live room and enters it). Multi-file drops stay on the drops page.
              const editFile = !liveFile && item.files.length === 1 ? item.files[0] : null;
              const editType = editFile ? inferQuickEditType(editFile) : null;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-4 py-2 text-xs hover:bg-muted/30"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium truncate">{title}</span>
                    {item.files.length > 1 ? (
                      <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                        {t('fileCount', { n: item.files.length })}
                      </Badge>
                    ) : null}
                    <span
                      className="hidden sm:inline text-muted-foreground shrink-0"
                      title={formatTime(item.createdAt)}
                    >
                      {formatRelativeTime(item.createdAt)}
                    </span>
                    <span className="hidden md:inline tabular-nums text-muted-foreground shrink-0">
                      {formatBytes(item.totalSize)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {liveFile?.activeLiveId ? (
                      <Button
                        asChild
                        variant="secondary"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs"
                        data-testid={`recent-enter-live-${item.id}`}
                      >
                        <Link href={`/live/${liveFile.activeLiveId}`}>
                          <Activity className="h-3.5 w-3.5 text-emerald-500" />
                          {t('enterLive')}
                        </Link>
                      </Button>
                    ) : editFile && editType ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={tc('edit')}
                        title={tc('edit')}
                        disabled={startLive.isPending}
                        data-testid={`recent-edit-${item.id}`}
                        onClick={() => startLive.mutate({ fileItemId: editFile.id, editorType: editType })}
                        className="h-7 w-7"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('copyLink')}
                      onClick={() => copyUrl(item.id, item.slug)}
                      className="h-7 w-7"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <Button asChild variant="ghost" size="icon" aria-label={t('open')} className="h-7 w-7">
                      <a href={`/f/${item.slug}`} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
