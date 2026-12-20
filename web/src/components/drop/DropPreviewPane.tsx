import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  Check,
  Code,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  FolderArchive,
  Globe,
  Loader2,
  Lock,
  Pencil,
  Trash2,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { toast } from 'sonner';
import type { EditorType } from '@shared/schemas';
import {
  classifyFilePreview,
  encodeDropFilePath,
  inferEditorType,
  inferQuickEditType,
  type DropFileItem,
  type DropRecordItem,
} from '@/components/drop/drop-tree-utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { tc } from '@/i18n/messages/common';
import { t } from '@/i18n/messages/drop';
import { api } from '@/lib/api';
import { formatBytes, formatTime } from '@/lib/format';

const TEXT_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

const MarkdownViewer = lazy(() => import('@/components/drop/MarkdownViewer'));
const ExcalidrawPreview = lazy(() => import('@/components/drop/ExcalidrawPreview'));
const DrawioPreview = lazy(() => import('@/components/drop/DrawioPreview'));

interface DropPreviewPaneProps {
  record: DropRecordItem;
  file: DropFileItem | null;
  onBackMobile?: () => void;
  onTogglePublic: (isPublic: boolean) => void;
  togglingPublic: boolean;
  onUpdateNote: (note: string) => Promise<void>;
  onDownloadTarball: () => void;
  onRequestDelete: () => void;
  onStartLive: (file: DropFileItem, editorType: EditorType) => void;
  /** One-click admin edit: opens the file in the full-screen editor without the Live dialog. */
  onQuickEdit: (file: DropFileItem, editorType: EditorType) => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function getPreviewIcon(kind: ReturnType<typeof classifyFilePreview>) {
  switch (kind) {
    case 'image':
      return FileImage;
    case 'video':
      return FileVideo;
    case 'audio':
      return FileAudio;
    case 'markdown':
    case 'pdf':
      return FileText;
    case 'text':
    case 'html':
    case 'excalidraw':
    case 'drawio':
      return FileCode;
    default:
      return FileArchive;
  }
}

export function DropPreviewPane({
  record,
  file,
  onBackMobile,
  onTogglePublic,
  togglingPublic,
  onUpdateNote,
  onDownloadTarball,
  onRequestDelete,
  onStartLive,
  onQuickEdit,
}: DropPreviewPaneProps) {
  const [viewMode, setViewMode] = useState<'rendered' | 'source'>('rendered');
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(record.note);
  const [savingNote, setSavingNote] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setViewMode('rendered');
  }, [record.id, file?.id]);

  useEffect(() => {
    setNoteDraft(record.note);
    setEditingNote(false);
  }, [record.id, record.note]);

  const rawPreviewKind = file ? classifyFilePreview(file) : 'binary';
  // Text is fetched in full and rendered in the DOM; oversized files degrade to the download card.
  const textTooLarge = Boolean(file) && (file?.sizeBytes ?? 0) > TEXT_PREVIEW_MAX_BYTES;
  const previewKind =
    textTooLarge && (rawPreviewKind === 'markdown' || rawPreviewKind === 'text')
      ? 'binary'
      : rawPreviewKind;

  // Issue short-lived access ticket when record is private so iframes/media/downloads work cleanly
  const ticketQuery = useQuery({
    queryKey: ['admin', 'record-access-ticket', record.id, record.isPublic],
    enabled: !record.isPublic,
    staleTime: 240_000,
    queryFn: async () => {
      const res = await api.admin.records[':id']['access-ticket'].$post({
        param: { id: record.id },
      });
      if (!res.ok) throw new Error('Failed to issue access ticket');
      return res.json();
    },
  });

  const needsTextFetch =
    Boolean(file) &&
    (previewKind === 'markdown' ||
      previewKind === 'text' ||
      previewKind === 'excalidraw' ||
      previewKind === 'drawio' ||
      (previewKind === 'html' && viewMode === 'source'));

  const textContentQuery = useQuery({
    queryKey: ['admin', 'record-file-content', record.id, file?.relativePath],
    enabled: needsTextFetch && Boolean(file),
    queryFn: async () => {
      if (!file) return '';
      const res = await api.admin.records[':id'].file.$get({
        param: { id: record.id },
        query: { path: file.relativePath },
      });
      if (!res.ok) throw new Error(t('loadContentFailed'));
      return res.text();
    },
  });

  const isSingleRootFile =
    record.files.length === 1 && !record.files[0].relativePath.includes('/');
  const basePath = file
    ? isSingleRootFile
      ? `/f/${encodeURIComponent(record.slug)}`
      : `/f/${encodeURIComponent(record.slug)}/${encodeDropFilePath(file.relativePath)}`
    : `/f/${encodeURIComponent(record.slug)}`;

  const ticket = !record.isPublic ? ticketQuery.data?.ticket : undefined;
  const ticketParam = ticket ? `ticket=${encodeURIComponent(ticket)}` : '';

  function buildUrl(extraQuery?: string): string {
    const parts = [extraQuery, ticketParam].filter(Boolean);
    return parts.length > 0 ? `${basePath}?${parts.join('&')}` : basePath;
  }

  const openUrl = buildUrl();
  const downloadUrl = buildUrl('download=1');
  const shareUrl = `${window.location.origin}${basePath}`;
  const inferredEditor = file ? inferEditorType(file.relativePath) : null;
  const quickEditType = file ? inferQuickEditType(file) : null;

  const resolveDropAssetUrl = useCallback(
    (rawUrl: string): string | undefined => {
      const trimmed = rawUrl.trim();
      if (
        !trimmed ||
        trimmed.startsWith('#') ||
        trimmed.startsWith('/') ||
        /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
      ) {
        return undefined;
      }
      const [pathPart, hashPart] = trimmed.split('#');
      const [cleanRel, queryPart] = pathPart.split('?');
      const baseDir = file?.relativePath.includes('/')
        ? file.relativePath.slice(0, file.relativePath.lastIndexOf('/'))
        : '';
      const segments = baseDir ? baseDir.split('/') : [];
      for (const seg of cleanRel.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') {
          if (segments.length > 0) segments.pop();
        } else {
          try {
            segments.push(decodeURIComponent(seg));
          } catch {
            segments.push(seg);
          }
        }
      }
      if (segments.length === 0) return undefined;
      const resolved = `/f/${encodeURIComponent(record.slug)}/${encodeDropFilePath(segments.join('/'))}`;
      const queryItems = [queryPart, ticketParam].filter(Boolean);
      const withQuery = queryItems.length > 0 ? `${resolved}?${queryItems.join('&')}` : resolved;
      return hashPart ? `${withQuery}#${hashPart}` : withQuery;
    },
    [file?.relativePath, record.slug, ticketParam]
  );

  async function handleCopy(key: string, value: string, label: string) {
    const ok = await copyText(value);
    if (!ok) {
      toast.error(tc('copyFailed'));
      return;
    }
    setCopiedKey(key);
    toast.success(label);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  }

  async function saveNote() {
    const trimmed = noteDraft.trim();
    if (trimmed === record.note) {
      setEditingNote(false);
      return;
    }
    setSavingNote(true);
    try {
      await onUpdateNote(trimmed);
      setEditingNote(false);
    } finally {
      setSavingNote(false);
    }
  }

  const FileIcon = file ? getPreviewIcon(previewKind) : File;
  const waitForPrivateTicket = !record.isPublic && !ticket && ticketQuery.isPending;

  return (
    <div className="flex h-full flex-col min-h-0" data-testid="drop-preview-pane">
      {/* Top Context & Actions Bar */}
      <div className="border-b bg-card/50 px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBackMobile ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBackMobile}
                className="lg:hidden -ml-2 h-8 px-2 gap-1"
              >
                <ArrowLeft className="h-4 w-4" />
                {t('list')}
              </Button>
            ) : null}

            <FileIcon className="h-4 w-4 shrink-0 text-primary" />
            <h2 className="truncate font-mono text-sm font-semibold">
              {file ? file.relativePath : `/f/${record.slug}`}
            </h2>
            <button
              type="button"
              disabled={togglingPublic}
              onClick={() => onTogglePublic(!record.isPublic)}
              title={t('togglePublicHint')}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium hover:bg-muted transition-colors"
            >
              {record.isPublic ? (
                <>
                  <Globe className="h-3 w-3 text-primary" />
                  <span>{t('public')}</span>
                </>
              ) : (
                <>
                  <Lock className="h-3 w-3 text-amber-500" />
                  <span>{t('private')}</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {file ? (
              <>
                {(previewKind === 'markdown' || (previewKind === 'html' && !textTooLarge)) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setViewMode((m) => (m === 'rendered' ? 'source' : 'rendered'))}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    {viewMode === 'rendered' ? (
                      <>
                        <Code className="h-3.5 w-3.5" />
                        {t('source')}
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" />
                        {t('preview')}
                      </>
                    )}
                  </Button>
                ) : null}

                {file && quickEditType && !file.activeLiveId ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    data-testid={`edit-file-${file.id}`}
                    onClick={() => onQuickEdit(file, quickEditType)}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {tc('edit')}
                  </Button>
                ) : null}

                {file.activeLiveId ? (
                  <Button asChild variant="secondary" size="sm" className="h-7 gap-1 px-2.5 text-xs">
                    <Link href={`/live/${file.activeLiveId}`}>
                      <Activity className="h-3.5 w-3.5 text-emerald-500" />
                      {t('openLive')}
                    </Link>
                  </Button>
                ) : inferredEditor ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`start-live-${file.id}`}
                    onClick={() => onStartLive(file, inferredEditor)}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    {t('startLive')}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopy('link', shareUrl, t('fileLinkCopied'))}
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  {copiedKey === 'link' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {t('copyLink')}
                </Button>

                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  <a href={downloadUrl} download={file.relativePath.split('/').pop()}>
                    <Download className="h-3.5 w-3.5" />
                    {tc('download')}
                  </a>
                </Button>

                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  <a href={openUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t('open')}
                  </a>
                </Button>
              </>
            ) : null}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onDownloadTarball}
              className="h-7 gap-1 px-2 text-xs"
              title={t('downloadTarball')}
            >
              <FolderArchive className="h-3.5 w-3.5" />
              .tar
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid={`delete-record-${record.slug}`}
              onClick={onRequestDelete}
              aria-label={t('deleteRecord')}
              title={t('deleteRecord')}
              className="h-7 px-2 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Metadata + Inline Editable Note */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {file ? <span className="tabular-nums">{formatBytes(file.sizeBytes)}</span> : null}
          {file?.mimeType ? <span className="font-mono">{file.mimeType}</span> : null}
          <span>{formatTime(record.createdAt)}</span>
          <button
            type="button"
            onClick={() => handleCopy('slug', record.slug, t('idCopied'))}
            className="font-mono hover:text-foreground"
            title={t('copyIdHint')}
          >
            /f/{record.slug}
          </button>
          {record.isAnon ? <Badge variant="outline" className="h-5 text-[10px]">{t('anonymous')}</Badge> : null}

          {editingNote ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <Input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveNote();
                  if (e.key === 'Escape') {
                    setNoteDraft(record.note);
                    setEditingNote(false);
                  }
                }}
                disabled={savingNote}
                placeholder={t('notePlaceholder')}
                className="h-6 text-xs"
                autoFocus
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={savingNote}
                onClick={() => void saveNote()}
                className="h-6 px-2 text-[11px]"
              >
                {tc('save')}
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditingNote(true)}
              className="inline-flex items-center gap-1 text-xs hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
              <span className="truncate max-w-[240px]">
                {record.note ? record.note : t('addNote')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Preview Body */}
      <div className="flex-1 min-h-0 overflow-auto relative">
        {!file ? (
          <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
            {t('noFiles')}
          </div>
        ) : waitForPrivateTicket ? (
          <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('preparingPreview')}
          </div>
        ) : previewKind === 'markdown' && viewMode === 'rendered' ? (
          textContentQuery.isLoading ? (
            <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('loadingMarkdown')}
            </div>
          ) : textContentQuery.isError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <p>{t('loadPreviewFailed')}</p>
              <Button variant="outline" size="sm" onClick={() => textContentQuery.refetch()}>
                {tc('retry')}
              </Button>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl p-6">
              <Suspense
                fallback={
                  <div className="text-xs text-muted-foreground">{t('rendering')}</div>
                }
              >
                <MarkdownViewer
                  content={textContentQuery.data ?? ''}
                  resolveAssetUrl={resolveDropAssetUrl}
                />
              </Suspense>
            </div>
          )
        ) : previewKind === 'excalidraw' || previewKind === 'drawio' ? (
          textContentQuery.isLoading ? (
            <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('loadingPreview')}
            </div>
          ) : textContentQuery.isError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <p>{t('loadPreviewFailed')}</p>
              <Button variant="outline" size="sm" onClick={() => textContentQuery.refetch()}>
                {tc('retry')}
              </Button>
            </div>
          ) : (
            <Suspense
              fallback={<div className="p-4 text-xs text-muted-foreground">{t('rendering')}</div>}
            >
              {previewKind === 'excalidraw' ? (
                <ExcalidrawPreview content={textContentQuery.data ?? ''} />
              ) : (
                <DrawioPreview content={textContentQuery.data ?? ''} />
              )}
            </Suspense>
          )
        ) : previewKind === 'text' ||
          ((previewKind === 'markdown' || previewKind === 'html') && viewMode === 'source') ? (
          textContentQuery.isLoading ? (
            <div className="flex h-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('loadingContent')}
            </div>
          ) : textContentQuery.isError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <p>{t('loadFailed')}</p>
              <Button variant="outline" size="sm" onClick={() => textContentQuery.refetch()}>
                {tc('retry')}
              </Button>
            </div>
          ) : (
            <div className="relative h-full">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  handleCopy('content', textContentQuery.data ?? '', t('fileContentCopied'))
                }
                className="absolute right-4 top-3 z-10 h-7 gap-1 px-2 text-xs"
              >
                {copiedKey === 'content' ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {t('copyContent')}
              </Button>
              <pre className="min-h-full p-4 pr-24 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                {textContentQuery.data ?? ''}
              </pre>
            </div>
          )
        ) : previewKind === 'html' ? (
          <iframe
            key={openUrl}
            src={openUrl}
            title={file.relativePath}
            sandbox="allow-scripts allow-forms allow-popups"
            className="h-full w-full min-h-[420px] border-0 bg-white"
          />
        ) : previewKind === 'pdf' ? (
          <iframe
            key={openUrl}
            src={openUrl}
            title={file.relativePath}
            className="h-full w-full min-h-[480px] border-0 bg-white"
          />
        ) : previewKind === 'image' ? (
          <div className="flex h-full min-h-[320px] items-center justify-center p-6 bg-[radial-gradient(#00000012_1px,transparent_1px)] dark:bg-[radial-gradient(#ffffff12_1px,transparent_1px)] [background-size:16px_16px]">
            <img
              src={openUrl}
              alt={file.relativePath}
              className="max-h-full max-w-full rounded-lg border object-contain shadow-sm"
            />
          </div>
        ) : previewKind === 'video' ? (
          <div className="flex h-full min-h-[320px] items-center justify-center bg-black p-4">
            <video src={openUrl} controls className="max-h-full max-w-full rounded" />
          </div>
        ) : previewKind === 'audio' ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-4 p-8">
            <FileAudio className="h-12 w-12 text-muted-foreground" />
            <p className="font-mono text-sm font-medium">{file.relativePath}</p>
            <audio src={openUrl} controls className="w-full max-w-md" />
          </div>
        ) : (
          <div
            className="flex h-full min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center"
            data-testid="binary-download-card"
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <FileIcon className="h-8 w-8" />
            </div>
            <div className="space-y-1 max-w-md">
              <p className="font-mono text-base font-semibold break-all">
                {file.relativePath.split('/').pop() || file.relativePath}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatBytes(file.sizeBytes)} · {file.mimeType || 'application/octet-stream'}
              </p>
              {textTooLarge ? (
                <p className="text-xs text-muted-foreground">{t('tooLargeToPreview')}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild size="default" className="gap-2">
                <a
                  href={downloadUrl}
                  download={file.relativePath.split('/').pop() || 'download'}
                  data-testid="preview-binary-download"
                >
                  <Download className="h-4 w-4" />
                  {t('downloadFile')}
                </a>
              </Button>
              {file.activeLiveId ? (
                <Button asChild variant="outline" size="default" className="gap-2">
                  <Link href={`/live/${file.activeLiveId}`}>
                    <Activity className="h-4 w-4 text-emerald-500" />
                    {t('openLiveCollab')}
                  </Link>
                </Button>
              ) : inferredEditor ? (
                <Button
                  type="button"
                  variant="outline"
                  size="default"
                  onClick={() => onStartLive(file, inferredEditor)}
                  className="gap-2"
                >
                  <Activity className="h-4 w-4" />
                  {t('editInLive')}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
