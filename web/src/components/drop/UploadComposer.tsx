import {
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
import { ResponsiveModal } from '@/components/layout/ResponsiveModal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
          toast.success(`已附加 ${dropped.length} 个文件`);
        } else {
          addStaged(dropped);
          toast.success(`已添加 ${dropped.length} 个文件`);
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
          toast.success(`已粘贴并附加 ${pastedFiles.length} 个文件`);
        } else {
          addStaged(pastedFiles);
          toast.success(`已添加 ${pastedFiles.length} 个剪贴板文件`);
        }
        return;
      }

      if (!isEditingInput) {
        const plain = e.clipboardData?.getData('text/plain');
        if (plain && plain.trim()) {
          e.preventDefault();
          setTextBody((prev) => {
            if (!prev.trim()) {
              toast.success('已填入剪贴板文本');
              return plain;
            }
            toast.success('已追加剪贴板文本');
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
          currentLabel: '正在打包 ZIP...',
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
      toast.success('上传成功');
      onUploaded?.(res);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        toast.info('已取消上传');
      } else {
        toast.error((err as Error).message || '上传失败');
      }
    } finally {
      abortControllerRef.current = null;
      setUploading(false);
      setProgress(null);
    }
  }

  async function handleUploadText() {
    if (!textBody.trim()) {
      toast.error('请输入内容');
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
        toast.success('分享已创建');
        onUploaded?.(res);
      } catch (err) {
        toast.error((err as Error).message || '创建失败');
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
      toast.success('分享已创建');
      onUploaded?.(res);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        toast.info('已取消上传');
      } else {
        toast.error((err as Error).message || '创建失败');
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
  const authHeaderLine = isAdmin ? '  -H "Authorization: Bearer <PASSWORD>" \\\n' : '';
  const curlTextExample = [
    `curl -sS -X POST "${origin}/api/upload/text" \\`,
    ...(isAdmin ? ['  -H "Authorization: Bearer <PASSWORD>" \\'] : []),
    '  -H "Content-Type: application/json" \\',
    `  -d '{"text":"Hello cf-drop","filename":"note.md","isPublic":${isPublic}}'`,
  ].join('\n');

  const curlFileExample = [
    '# 1. 初始化上传（获取 recordId / fileId / uploadToken）',
    'FILE="demo.txt"',
    'SIZE=$(wc -c < "$FILE" | tr -d \' \')',
    `curl -sS -X POST "${origin}/api/upload/init" \\`,
    ...(isAdmin ? ['  -H "Authorization: Bearer <PASSWORD>" \\'] : []),
    '  -H "Content-Type: application/json" \\',
    `  -d "{\\"isPublic\\":${isPublic},\\"files\\":[{\\"relativePath\\":\\"$FILE\\",\\"sizeBytes\\":$SIZE}]}"`,
    '',
    '# 2. 上传文件数据（替换 <RECORD_ID>、<FILE_ID>、<UPLOAD_TOKEN>）',
    `curl -sS -X PUT "${origin}/api/upload/part?recordId=<RECORD_ID>&fileId=<FILE_ID>&partNumber=1" \\`,
    isAdmin
      ? authHeaderLine.trimEnd()
      : '  -H "X-Upload-Token: <UPLOAD_TOKEN>" \\',
    '  --data-binary @"$FILE"',
    '',
    '# 3. 完成上传（替换 <ETAG>）',
    `curl -sS -X POST "${origin}/api/upload/complete" \\`,
    ...(isAdmin ? ['  -H "Authorization: Bearer <PASSWORD>" \\'] : []),
    '  -H "Content-Type: application/json" \\',
    isAdmin
      ? '  -d \'{"recordId":"<RECORD_ID>","files":[{"fileId":"<FILE_ID>","parts":[{"partNumber":1,"etag":"<ETAG>"}]}]}\''
      : '  -d \'{"recordId":"<RECORD_ID>","uploadToken":"<UPLOAD_TOKEN>","files":[{"fileId":"<FILE_ID>","parts":[{"partNumber":1,"etag":"<ETAG>"}]}]}\'',
  ].join('\n');

  async function copyCurlExample(kind: 'text' | 'file') {
    const content = kind === 'text' ? curlTextExample : curlFileExample;
    const ok = await copyTextSafe(content);
    if (!ok) {
      toast.error('复制失败，请手动复制');
      return;
    }
    setCopiedCurl(kind);
    setTimeout(() => setCopiedCurl((prev) => (prev === kind ? null : prev)), 1800);
    toast.success('curl 命令已复制');
  }

  async function copyShareUrl(raw = false) {
    if (!shareUrl) return;
    const target = raw ? `${shareUrl}?raw=1` : shareUrl;
    const ok = await copyTextSafe(target);
    if (!ok) {
      toast.error('复制失败，请手动复制');
      return;
    }
    if (!raw) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
    toast.success(raw ? 'Raw 链接已复制' : '分享链接已复制');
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
          <p className="text-sm font-medium">松开即可添加文件</p>
        </div>
      ) : null}

      <CardContent className="space-y-3 px-4 sm:px-5">
        {result ? (
          <div
            data-testid="upload-result-card"
            className="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Badge>已就绪</Badge>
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
                复制链接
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
                  打开
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="关闭结果提示"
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
                文件
              </TabsTrigger>
              <TabsTrigger value="text" data-testid="tab-text">
                文本
              </TabsTrigger>
            </TabsList>

            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs select-none">
                {isPublic ? (
                  <Globe className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-500" />
                )}
                <span>{isPublic ? '公开' : '仅管理员'}</span>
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
                aria-label="curl 投递示例"
                title="curl 投递示例"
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
                <p className="text-sm font-medium">选择或拖拽文件 / 文件夹</p>
                <p className="mt-1 text-xs text-muted-foreground">支持直接 ⌘V / Ctrl+V 粘贴</p>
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
                    选择文件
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
                    选择文件夹
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    <span>已选 {stagedFiles.length} 项</span>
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
                      添加文件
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
                      文件夹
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
                      清空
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
                            aria-label={`移除 ${item.relativePath}`}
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
                        独立文件
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={multiMode === 'zip' ? 'default' : 'outline'}
                        onClick={() => setMultiMode('zip')}
                        data-testid="mode-zip"
                        className="h-7 text-xs"
                      >
                        打包 ZIP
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
                    toast.success(`已附加 ${files.length} 个文件`);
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
                    aria-label="文件名"
                    className="h-7 w-40 border-transparent bg-transparent px-1.5 font-mono text-xs shadow-none hover:border-input focus-visible:border-input focus-visible:bg-background"
                    data-testid="text-filename-input"
                  />
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="hidden sm:inline text-[11px] tabular-nums text-muted-foreground">
                    {textStats.lines} 行 · {formatBytes(textStats.bytes)}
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
                    附件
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
                        编辑
                      </>
                    ) : (
                      <>
                        <Eye className="h-3 w-3" />
                        预览
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {textPreview ? (
                <div className="min-h-[300px] sm:min-h-[340px] max-h-[65vh] overflow-y-auto p-4">
                  <Suspense
                    fallback={<div className="text-xs text-muted-foreground">加载预览中...</div>}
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
                  placeholder="输入 Markdown 或纯文本，支持直接粘贴或拖拽图片 / 文件..."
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
                      已附加 {textAttachments.length} 个文件（将随本次提交一起上传）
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
                            aria-label={`移除 ${att.relativePath}`}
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
            placeholder="备注（可选）"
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
                取消上传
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
                  <span>{uploading ? '上传中...' : '开始上传'}</span>
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  <span>{uploading ? '保存中...' : '保存并分享'}</span>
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
        title="curl 投递示例"
        description={
          isAdmin
            ? '使用命令行通过 API 投递纯文本或文件；管理员请求需携带 Authorization 请求头。'
            : '匿名投递开启时，可直接通过 curl 命令行投递纯文本或文件。'
        }
        contentClassName="sm:max-w-2xl"
      >
        <div className="space-y-4" data-testid="composer-curl-modal">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">纯文本投递</span>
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
                {copiedCurl === 'text' ? '已复制' : '复制'}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
              {curlTextExample}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">文件投递（init → part → complete）</span>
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
                {copiedCurl === 'file' ? '已复制' : '复制'}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed">
              {curlFileExample}
            </pre>
          </div>

          <p className="text-[11px] text-muted-foreground">
            提示：<code className="font-mono">isPublic</code> 设为 <code className="font-mono">true</code> 为公开访问，设为 <code className="font-mono">false</code> 则仅管理员可见。
          </p>
        </div>
      </ResponsiveModal>
    </Card>
  );
}
