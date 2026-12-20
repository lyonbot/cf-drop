import {
  AlertTriangle,
  Check,
  CloudUpload,
  Copy,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { ResponsiveModal } from '@/components/layout/ResponsiveModal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  fromFileList,
  getFilesFromDataTransfer,
  type StagedFileItem,
} from '@/lib/file-entry';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { PendingSharePayload } from '@/lib/share-store';
import {
  packFilesAsZip,
  uploadStagedFiles,
  uploadTextNote,
  type UploadProgress,
  type UploadResult,
} from '@/lib/uploader';
import { cn } from '@/lib/utils';
import { tc } from '@/i18n/messages/common';
import { t } from '@/i18n/messages/upload';

const MarkdownViewer = lazy(() => import('@/components/drop/MarkdownViewer'));

interface UploadComposerProps {
  isAdmin?: boolean;
  pendingShare?: PendingSharePayload | null;
  onClearShare?: () => void;
  onUploaded?: (result: UploadResult) => void;
}

interface MarkdownAttachment {
  id: string;
  file: File;
  relativePath: string;
  previewUrl: string;
  isImage: boolean;
}

function isImageAttachment(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(file.name);
}

function inferExtensionFromMime(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
    'text/plain': 'txt',
    'text/markdown': 'md',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'application/json': 'json',
  };
  return map[mime.toLowerCase()] || '';
}

function sanitizeAttachmentFilename(rawName: string, mime: string, isImg: boolean): string {
  const baseOnly = (rawName || '').split(/[/\\]/).pop()?.trim() || '';
  const cleaned = baseOnly
    .replace(/[\s()[\]<>#?%]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-]+$/g, '');

  if (cleaned) {
    if (!cleaned.includes('.') && mime) {
      const ext = inferExtensionFromMime(mime);
      if (ext) return `${cleaned}.${ext}`;
    }
    return cleaned;
  }

  const ext = inferExtensionFromMime(mime);
  const fallbackStem = isImg ? 'pasted-image' : 'pasted-file';
  return ext ? `${fallbackStem}.${ext}` : fallbackStem;
}

function buildUniqueAttachmentPath(file: File, usedPaths: Set<string>): string {
  const isImg = isImageAttachment(file);
  const safeName = sanitizeAttachmentFilename(file.name, file.type, isImg);
  const dotIdx = safeName.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : '';

  let candidate = `assets/${safeName}`;
  let counter = 2;
  while (usedPaths.has(candidate)) {
    candidate = `assets/${stem}-${counter}${ext}`;
    counter += 1;
  }
  usedPaths.add(candidate);
  return candidate;
}

function getFileIcon(name: string, type?: string) {
  const lower = name.toLowerCase();
  if (type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|ico)$/.test(lower)) {
    return FileImage;
  }
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return FileArchive;
  if (/\.(ts|tsx|js|jsx|json|html|css|py|go|rs|sh|yaml|yml|sql|xml)$/.test(lower)) {
    return FileCode;
  }
  if (/\.(md|markdown|txt|log|csv)$/.test(lower)) return FileText;
  return FileIcon;
}

async function copyTextSafe(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function UploadComposer({
  isAdmin = false,
  pendingShare,
  onClearShare,
  onUploaded,
}: UploadComposerProps) {
  const [tab, setTab] = useState<'files' | 'text'>('files');
  const [stagedFiles, setStagedFiles] = useState<StagedFileItem[]>([]);
  const [multiMode, setMultiMode] = useState<'multi' | 'zip'>('multi');
  const [zipFilename, setZipFilename] = useState('bundle.zip');
  const [textBody, setTextBody] = useState('');
  const [textFilename, setTextFilename] = useState('note.md');
  const [textPreview, setTextPreview] = useState(false);
  const [textAttachments, setTextAttachments] = useState<MarkdownAttachment[]>([]);
  const [note, setNote] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [resultWasText, setResultWasText] = useState(false);
  const [copied, setCopied] = useState(false);
  const [curlOpen, setCurlOpen] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState<'text' | 'file' | null>(null);
  const [curlAnon, setCurlAnon] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const textAttachmentInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const textAttachmentsRef = useRef<MarkdownAttachment[]>([]);
  textAttachmentsRef.current = textAttachments;

  useEffect(() => {
    return () => {
      for (const att of textAttachmentsRef.current) {
        URL.revokeObjectURL(att.previewUrl);
      }
    };
  }, []);

  const addTextAttachments = useCallback(
    (incoming: StagedFileItem[]) => {
      if (incoming.length === 0) return;
      const usedPaths = new Set(textAttachmentsRef.current.map((a) => a.relativePath));
      const cleanDocName = (textFilename.trim() || 'note.md')
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
      if (cleanDocName) usedPaths.add(cleanDocName);

      const created: MarkdownAttachment[] = incoming.map((item) => {
        const isImage = isImageAttachment(item.file);
        const relativePath = buildUniqueAttachmentPath(item.file, usedPaths);
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file: item.file,
          relativePath,
          previewUrl: URL.createObjectURL(item.file),
          isImage,
        };
      });

      setTextAttachments((prev) => [...prev, ...created]);
      setResult(null);

      const snippets = created
        .map((att) => {
          const displayName = att.relativePath.split('/').pop() || att.relativePath;
          return att.isImage
            ? `![${displayName}](${att.relativePath})`
            : `[${displayName}](${att.relativePath})`;
        })
        .join('\n');

      const ta = textAreaRef.current;
      if (ta && !textPreview) {
        const start = ta.selectionStart ?? textBody.length;
        const end = ta.selectionEnd ?? textBody.length;
        const before = textBody.slice(0, start);
        const after = textBody.slice(end);
        const needLeadingNewline = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
        const needTrailingNewline = after.length > 0 && !after.startsWith('\n') ? '\n' : '';
        const nextText = `${before}${needLeadingNewline}${snippets}${needTrailingNewline}${after}`;
        const nextCursor =
          before.length + needLeadingNewline.length + snippets.length;
        setTextBody(nextText);
        requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(nextCursor, nextCursor);
        });
      } else {
        setTextBody((prev) => (prev.trim() ? `${prev.replace(/\n+$/, '')}\n\n${snippets}` : snippets));
      }
    },
    [textBody, textFilename, textPreview]
  );

  const removeTextAttachment = useCallback((id: string) => {
    setTextAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const resolveTextAssetUrl = useCallback(
    (rawUrl: string): string | undefined => {
      const trimmed = rawUrl.trim().replace(/^\.\//, '');
      let decoded = trimmed;
      try {
        decoded = decodeURIComponent(trimmed);
      } catch {
        // keep trimmed
      }
      const match = textAttachments.find(
        (att) => att.relativePath === trimmed || att.relativePath === decoded
      );
      return match?.previewUrl;
    },
    [textAttachments]
  );

  const addStaged = useCallback((incoming: StagedFileItem[]) => {
    if (incoming.length === 0) return;
    setStagedFiles((prev) => {
      const existing = new Map(prev.map((item) => [item.relativePath, item]));
      for (const item of incoming) {
        existing.set(item.relativePath, item);
      }
      return Array.from(existing.values());
    });
    setTab('files');
    setResult(null);
  }, []);

  useEffect(() => {
    if (!pendingShare) return;
    if (pendingShare.files.length > 0) {
      const converted: StagedFileItem[] = pendingShare.files.map((f) => ({
        file: new File([f.blob], f.name, { type: f.type, lastModified: f.lastModified }),
        relativePath: f.name,
      }));
      addStaged(converted);
    }
    if (pendingShare.text) {
      if (pendingShare.files.length === 0) {
        setTextBody(pendingShare.text);
        setTab('text');
      } else {
        setNote(pendingShare.text);
      }
    }
  }, [pendingShare, addStaged]);

  useEffect(() => {
    let dragCounter = 0;

    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        dragCounter++;
        setDragging(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    };
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) setDragging(false);
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      setDragging(false);
      const dropped = await getFilesFromDataTransfer(e.dataTransfer);
      if (dropped.length > 0) {
        if (tabRef.current === 'text') {
          addTextAttachments(dropped);
          toast.success(t('filesAttached', { n: dropped.length }));
        } else {
          addStaged(dropped);
          toast.success(t('filesAdded', { n: dropped.length }));
        }
      }
    };
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      const pastedFiles = await getFilesFromDataTransfer(e.clipboardData);
      if (pastedFiles.length > 0) {
        e.preventDefault();
        if (tabRef.current === 'text') {
          addTextAttachments(pastedFiles);
          toast.success(t('pastedAndAttached', { n: pastedFiles.length }));
        } else {
          addStaged(pastedFiles);
          toast.success(t('clipboardFilesAdded', { n: pastedFiles.length }));
        }
        return;
      }

      if (!isEditingInput) {
        const plain = e.clipboardData?.getData('text/plain');
        if (plain && plain.trim()) {
          e.preventDefault();
          setTextBody((prev) => {
            if (!prev.trim()) {
              toast.success(t('clipboardTextFilled'));
              return plain;
            }
            toast.success(t('clipboardTextAppended'));
            return `${prev}\n\n${plain}`;
          });
          setTab('text');
          setTextPreview(false);
        }
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [addStaged, addTextAttachments]);

  const totalStagedBytes = stagedFiles.reduce((acc, f) => acc + f.file.size, 0);
  const showMultiModeToggle =
    stagedFiles.length > 1 || stagedFiles.some((f) => f.relativePath.includes('/'));

  const textStats = useMemo(() => {
    const bytes = new TextEncoder().encode(textBody).byteLength;
    const lines = textBody ? textBody.split('\n').length : 0;
    return { chars: textBody.length, lines, bytes };
  }, [textBody]);

  async function handleUploadFiles() {
    if (stagedFiles.length === 0) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setUploading(true);
    setResult(null);

    try {
      let itemsToUpload = stagedFiles;
      if (showMultiModeToggle && multiMode === 'zip') {
        setProgress({
          loadedBytes: 0,
          totalBytes: totalStagedBytes,
          percent: 5,
          currentLabel: t('packingZip'),
        });
        const packed = await packFilesAsZip(
          stagedFiles,
          zipFilename.trim() || `bundle-${Date.now()}.zip`
        );
        itemsToUpload = [packed];
      }

      const res = await uploadStagedFiles({
        items: itemsToUpload,
        note,
        isPublic,
        signal: controller.signal,
        onProgress: setProgress,
      });

      setResult(res);
      setResultWasText(false);
      setStagedFiles([]);
      setZipFilename('bundle.zip');
      setNote('');
      onClearShare?.();
      toast.success(t('uploadSuccess'));
      onUploaded?.(res);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        toast.info(t('uploadCancelled'));
      } else {
        toast.error((err as Error).message || t('uploadFailed'));
      }
    } finally {
      abortControllerRef.current = null;
      setUploading(false);
      setProgress(null);
    }
  }

  async function handleUploadText() {
    if (!textBody.trim()) {
      toast.error(t('contentRequired'));
      return;
    }

    if (textAttachments.length === 0) {
      setUploading(true);
      setResult(null);
      try {
        const res = await uploadTextNote({
          text: textBody,
          filename: textFilename.trim() || 'note.md',
          note,
          isPublic,
        });
        setResult(res);
        setResultWasText(true);
        setTextBody('');
        setTextFilename('note.md');
        setTextPreview(false);
        setNote('');
        onClearShare?.();
        toast.success(t('shareCreated'));
        onUploaded?.(res);
      } catch (err) {
        toast.error((err as Error).message || t('createFailed'));
      } finally {
        setUploading(false);
      }
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setUploading(true);
    setResult(null);

    try {
      const cleanName =
        (textFilename.trim() || 'note.md')
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '') || 'note.md';
      const baseFilename = cleanName.split('/').pop() || 'note.md';
      const mdFile = new File([textBody], baseFilename, {
        type: 'text/markdown; charset=utf-8',
      });
      const itemsToUpload: StagedFileItem[] = [
        { file: mdFile, relativePath: cleanName },
        ...textAttachments.map((att) => ({
          file: att.file,
          relativePath: att.relativePath,
        })),
      ];

      const res = await uploadStagedFiles({
        items: itemsToUpload,
        note,
        isPublic,
        signal: controller.signal,
        onProgress: setProgress,
      });

      for (const att of textAttachments) {
        URL.revokeObjectURL(att.previewUrl);
      }
      setTextAttachments([]);
      setResult(res);
      setResultWasText(true);
      setTextBody('');
      setTextFilename('note.md');
      setTextPreview(false);
      setNote('');
      onClearShare?.();
      toast.success(t('shareCreated'));
      onUploaded?.(res);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        toast.info(t('uploadCancelled'));
      } else {
        toast.error((err as Error).message || t('createFailed'));
      }
    } finally {
      abortControllerRef.current = null;
      setUploading(false);
      setProgress(null);
    }
  }

  function handleAbort() {
    abortControllerRef.current?.abort();
  }

  function handleShortcutSubmit(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !uploading) {
      e.preventDefault();
      if (tab === 'files' && stagedFiles.length > 0) {
        void handleUploadFiles();
      } else if (tab === 'text' && textBody.trim()) {
        void handleUploadText();
      }
    }
  }

  const shareUrl = result ? `${window.location.origin}/f/${result.slug}` : '';

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicQuery = isPublic ? '' : 'isPublic=false';
  const textUrl = `${origin}/api/upload${publicQuery ? `?${publicQuery}` : ''}`;
  const fileQuery = ['filename=demo.png', publicQuery].filter(Boolean).join('&');
  const fileUrl = `${origin}/api/upload?${fileQuery}`;

  // Admins can switch to the anonymous form, which drops the auth header.
  const curlWithAuth = isAdmin && !curlAnon;
  const authHeaderLine = '  -H "Authorization: Bearer <PASSWORD>" \\';

  // Same query as App's, so it shares the cache; refetched each time the
  // anonymous example is shown so the notice reflects the current setting.
  const anonConfigQuery = useQuery({
    queryKey: ['public', 'config'],
    queryFn: async () => {
      const res = await api.public.config.$get();
      if (!res.ok) throw new Error('Failed to fetch public config');
      return res.json();
    },
    enabled: isAdmin && curlOpen && curlAnon,
  });
  const anonUpload = anonConfigQuery.data?.anonUpload;
  const anonNotice =
    isAdmin && curlAnon && anonUpload && !anonUpload.canSubmit
      ? anonUpload.enabled
        ? { text: t('curlAnonUnavailable'), action: t('curlAnonAdjust') }
        : { text: t('curlAnonOff'), action: t('curlAnonEnable') }
      : null;

  const curlTextExample = [
    'echo "Hello cf-drop" | curl -sS -X POST --data-binary @- \\',
    ...(curlWithAuth ? [authHeaderLine] : []),
    `  "${textUrl}"`,
  ].join('\n');

  const curlFileExample = [
    'curl -sS -X POST --data-binary @demo.png \\',
    ...(curlWithAuth ? [authHeaderLine] : []),
    `  "${fileUrl}"`,
  ].join('\n');

  async function copyCurlExample(kind: 'text' | 'file') {
    const content = kind === 'text' ? curlTextExample : curlFileExample;
    const ok = await copyTextSafe(content);
    if (!ok) {
      toast.error(t('copyFailedManual'));
      return;
    }
    setCopiedCurl(kind);
    setTimeout(() => setCopiedCurl((prev) => (prev === kind ? null : prev)), 1800);
    toast.success(t('curlCopied'));
  }

  async function copyShareUrl(raw = false) {
    if (!shareUrl) return;
    const target = raw ? `${shareUrl}?raw=1` : shareUrl;
    const ok = await copyTextSafe(target);
    if (!ok) {
      toast.error(t('copyFailedManual'));
      return;
    }
    if (!raw) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
    toast.success(raw ? t('rawLinkCopied') : t('shareLinkCopied'));
  }

  return (
    <Card
      data-testid="upload-composer"
      className={cn(
        'relative overflow-hidden py-4 gap-3 transition-all',
        dragging && 'ring-2 ring-primary ring-offset-2'
      )}
    >
      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-background/85 backdrop-blur-xs">
          <CloudUpload className="h-10 w-10 text-primary animate-bounce" />
          <p className="text-sm font-medium">{t('dropToAdd')}</p>
        </div>
      ) : null}

      <CardContent className="space-y-3 px-4 sm:px-5">
        {result ? (
          <div
            data-testid="upload-result-card"
            className="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Badge>{t('ready')}</Badge>
              <a
                href={`/f/${result.slug}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-sm font-semibold hover:underline"
                data-testid="upload-result-slug"
              >
                /f/{result.slug}
              </a>
              <span className="text-xs tabular-nums text-muted-foreground">
                ({formatBytes(result.totalSize)})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => copyShareUrl(false)}
                className="h-8 gap-1.5 text-xs"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {t('copyLink')}
              </Button>
              {resultWasText ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => copyShareUrl(true)}
                  className="h-8 px-2 text-xs"
                >
                  Raw
                </Button>
              ) : null}
              <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                <a href={`/f/${result.slug}`} target="_blank" rel="noreferrer">
                  {t('open')}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('dismissResult')}
                onClick={() => setResult(null)}
                className="h-8 w-8 text-muted-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ) : null}

        <Tabs value={tab} onValueChange={(v) => setTab(v as 'files' | 'text')} className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="grid w-full grid-cols-2 sm:w-56">
              <TabsTrigger value="files" data-testid="tab-files">
                {t('tabFiles')}
              </TabsTrigger>
              <TabsTrigger value="text" data-testid="tab-text">
                {t('tabText')}
              </TabsTrigger>
            </TabsList>

            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs select-none">
                {isPublic ? (
                  <Globe className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-500" />
                )}
                <span>{isPublic ? t('public') : t('adminOnly')}</span>
                <Switch
                  checked={isPublic}
                  onCheckedChange={setIsPublic}
                  data-testid="composer-public-switch"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('curlExamples')}
                title={t('curlExamples')}
                data-testid="composer-curl-button"
                onClick={() => setCurlOpen(true)}
                className="h-8 w-8 shrink-0"
              >
                <Terminal className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <TabsContent value="files" className="space-y-3 mt-0">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="file-input"
              onChange={(e) => {
                if (e.target.files) addStaged(fromFileList(e.target.files));
                e.target.value = '';
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              data-testid="folder-input"
              onChange={(e) => {
                if (e.target.files) addStaged(fromFileList(e.target.files));
                e.target.value = '';
              }}
            />

            {stagedFiles.length === 0 ? (
              <div
                onClick={() => !uploading && fileInputRef.current?.click()}
                className="flex min-h-[260px] sm:min-h-[300px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-muted-foreground/25 bg-muted/20 px-4 py-8 text-center transition-colors hover:border-primary/50 hover:bg-muted/40"
              >
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <CloudUpload className="h-6 w-6" />
                </div>
                <p className="text-sm font-medium">{t('pickOrDrop')}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('pasteHint')}</p>
                <div
                  className="mt-4 flex flex-wrap justify-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t('chooseFiles')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploading}
                    onClick={() => folderInputRef.current?.click()}
                    className="gap-1.5"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {t('chooseFolder')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <span>{t('selectedCount', { n: stagedFiles.length })}</span>
                    <Badge variant="secondary" className="tabular-nums">
                      {formatBytes(totalStagedBytes)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="h-7 gap-1 px-2 text-xs"
                    >
                      <Plus className="h-3 w-3" />
                      {t('addFiles')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={uploading}
                      onClick={() => folderInputRef.current?.click()}
                      className="h-7 gap-1 px-2 text-xs"
                    >
                      <FolderOpen className="h-3 w-3" />
                      {t('folder')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={uploading}
                      onClick={() => setStagedFiles([])}
                      className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                      {t('clear')}
                    </Button>
                  </div>
                </div>

                <div className="max-h-[300px] space-y-1 overflow-y-auto pr-1">
                  {stagedFiles.map((item) => {
                    const Icon = getFileIcon(item.relativePath, item.file.type);
                    return (
                      <div
                        key={item.relativePath}
                        className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-mono">{item.relativePath}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums text-muted-foreground">
                            {formatBytes(item.file.size)}
                          </span>
                          <button
                            type="button"
                            disabled={uploading}
                            aria-label={t('remove', { name: item.relativePath })}
                            onClick={() =>
                              setStagedFiles((prev) =>
                                prev.filter((p) => p.relativePath !== item.relativePath)
                              )
                            }
                            className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {showMultiModeToggle ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={multiMode === 'multi' ? 'default' : 'outline'}
                        onClick={() => setMultiMode('multi')}
                        data-testid="mode-multi"
                        className="h-7 text-xs"
                      >
                        {t('modeSeparate')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={multiMode === 'zip' ? 'default' : 'outline'}
                        onClick={() => setMultiMode('zip')}
                        data-testid="mode-zip"
                        className="h-7 text-xs"
                      >
                        {t('modeZip')}
                      </Button>
                    </div>
                    {multiMode === 'zip' ? (
                      <Input
                        value={zipFilename}
                        onChange={(e) => setZipFilename(e.target.value)}
                        className="h-7 w-40 text-xs font-mono"
                        placeholder="bundle.zip"
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </TabsContent>

          <TabsContent value="text" className="mt-0">
            <input
              ref={textAttachmentInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="text-attachment-input"
              onChange={(e) => {
                if (e.target.files) {
                  const files = fromFileList(e.target.files);
                  if (files.length > 0) {
                    addTextAttachments(files);
                    toast.success(t('filesAttached', { n: files.length }));
                  }
                }
                e.target.value = '';
              }}
            />
            <div className="overflow-hidden rounded-xl border bg-background">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-2.5 py-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <Input
                    value={textFilename}
                    onChange={(e) => setTextFilename(e.target.value)}
                    placeholder="note.md"
                    aria-label={t('fileName')}
                    className="h-7 w-40 border-transparent bg-transparent px-1.5 font-mono text-xs shadow-none hover:border-input focus-visible:border-input focus-visible:bg-background"
                    data-testid="text-filename-input"
                  />
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="hidden sm:inline text-[11px] tabular-nums text-muted-foreground">
                    {t('lineCount', { n: textStats.lines })} · {formatBytes(textStats.bytes)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={uploading}
                    onClick={() => textAttachmentInputRef.current?.click()}
                    className="h-7 gap-1 px-2 text-xs"
                    data-testid="text-attach-button"
                  >
                    <Paperclip className="h-3 w-3" />
                    {t('attach')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setTextPreview((v) => !v)}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    {textPreview ? (
                      <>
                        <Pencil className="h-3 w-3" />
                        {tc('edit')}
                      </>
                    ) : (
                      <>
                        <Eye className="h-3 w-3" />
                        {t('preview')}
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {textPreview ? (
                <div className="min-h-[300px] sm:min-h-[340px] max-h-[65vh] overflow-y-auto p-4">
                  <Suspense
                    fallback={<div className="text-xs text-muted-foreground">{t('loadingPreview')}</div>}
                  >
                    <MarkdownViewer
                      content={textBody}
                      resolveAssetUrl={resolveTextAssetUrl}
                    />
                  </Suspense>
                </div>
              ) : (
                <Textarea
                  ref={textAreaRef}
                  value={textBody}
                  onChange={(e) => {
                    setTextBody(e.target.value);
                    if (result) setResult(null);
                  }}
                  onKeyDown={handleShortcutSubmit}
                  placeholder={t('textPlaceholder')}
                  className="min-h-[300px] sm:min-h-[340px] max-h-[65vh] resize-y rounded-none border-0 font-mono text-sm shadow-none focus-visible:ring-0"
                  data-testid="text-body-input"
                />
              )}

              {textAttachments.length > 0 ? (
                <div
                  className="border-t bg-muted/20 px-3 py-2 space-y-1.5"
                  data-testid="text-attachments-list"
                >
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>
                      {t('attachedCount', { n: textAttachments.length })}
                    </span>
                    <span className="tabular-nums">
                      {formatBytes(textAttachments.reduce((acc, a) => acc + a.file.size, 0))}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {textAttachments.map((att) => {
                      const Icon = getFileIcon(att.relativePath, att.file.type);
                      return (
                        <div
                          key={att.id}
                          className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs max-w-full"
                        >
                          {att.isImage ? (
                            <img
                              src={att.previewUrl}
                              alt={att.relativePath}
                              className="h-5 w-5 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <span className="truncate max-w-[180px] font-mono text-[11px]">
                            {att.relativePath}
                          </span>
                          <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                            {formatBytes(att.file.size)}
                          </span>
                          <button
                            type="button"
                            disabled={uploading}
                            aria-label={t('remove', { name: att.relativePath })}
                            onClick={() => removeTextAttachment(att.id)}
                            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </TabsContent>
        </Tabs>

        {progress ? (
          <div className="space-y-1.5 rounded-lg border bg-muted/30 p-2.5" data-testid="upload-progress">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium">{progress.currentLabel}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatBytes(progress.loadedBytes)} / {formatBytes(progress.totalBytes)} ·{' '}
                {progress.percent}%
              </span>
            </div>
            <Progress value={progress.percent} />
          </div>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={handleShortcutSubmit}
            placeholder={t('notePlaceholder')}
            disabled={uploading}
            className="h-9 flex-1 text-xs"
            data-testid="drop-note-input"
          />

          <div className="flex items-center justify-end gap-2 shrink-0">
            {uploading && (tab === 'files' || textAttachments.length > 0) ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleAbort}
                data-testid="abort-upload-button"
                className="h-9"
              >
                {t('cancelUpload')}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={
                uploading || (tab === 'files' ? stagedFiles.length === 0 : !textBody.trim())
              }
              onClick={tab === 'files' ? handleUploadFiles : handleUploadText}
              data-testid="submit-upload-button"
              className="h-9 gap-2 px-4"
            >
              {tab === 'files' ? (
                <>
                  <CloudUpload className="h-4 w-4" />
                  <span>{uploading ? t('uploading') : t('startUpload')}</span>
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  <span>{uploading ? tc('saving') : t('saveAndShare')}</span>
                </>
              )}
              <kbd className="hidden sm:inline-block rounded bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[10px]">
                ⌘↵
              </kbd>
            </Button>
          </div>
        </div>
      </CardContent>

      <ResponsiveModal
        open={curlOpen}
        onOpenChange={setCurlOpen}
        title={t('curlExamples')}
        description={
          !isAdmin ? t('curlDescAnon') : curlAnon ? t('curlDescAnonAdmin') : t('curlDescAdmin')
        }
        contentClassName="sm:max-w-2xl"
      >
        <div className="space-y-4" data-testid="composer-curl-modal">
          {isAdmin ? (
            <label className="flex w-fit cursor-pointer items-center gap-2 text-xs select-none">
              <Checkbox
                checked={curlAnon}
                onCheckedChange={(v) => setCurlAnon(v === true)}
                data-testid="curl-anon-checkbox"
              />
              <span>{t('curlAnonExample')}</span>
            </label>
          ) : null}

          {anonNotice ? (
            <div
              className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              data-testid="curl-anon-off-notice"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{anonNotice.text}</span>
              <Link
                href="/admin/settings"
                onClick={() => setCurlOpen(false)}
                className="font-medium underline underline-offset-2"
                data-testid="curl-anon-settings-link"
              >
                {anonNotice.action}
              </Link>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">{t('curlTextTitle')}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyCurlExample('text')}
                data-testid="copy-curl-text"
                className="h-7 gap-1 px-2 text-xs"
              >
                {copiedCurl === 'text' ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedCurl === 'text' ? tc('copied') : tc('copy')}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
              {curlTextExample}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">{t('curlFileTitle')}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyCurlExample('file')}
                data-testid="copy-curl-file"
                className="h-7 gap-1 px-2 text-xs"
              >
                {copiedCurl === 'file' ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedCurl === 'file' ? tc('copied') : tc('copy')}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
              {curlFileExample}
            </pre>
          </div>

          <p className="text-[11px] text-muted-foreground">
            {t('curlTip1')}
            <code className="font-mono">filename</code>
            {t('curlTip2')}
            <code className="font-mono">.md</code>
            {t('curlTip3')}
            <code className="font-mono">.bin</code>
            {t('curlTip4')}
            <code className="font-mono">isPublic=false</code>
            {t('curlTip5')}
          </p>
        </div>
      </ResponsiveModal>
    </Card>
  );
}
