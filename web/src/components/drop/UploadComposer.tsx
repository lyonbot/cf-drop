import {
  Check,
  CloudUpload,
  Copy,
  ExternalLink,
  FileArchive,
  FileText,
  FolderOpen,
  Globe,
  Lock,
  Trash2,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';

const MarkdownViewer = lazy(() => import('@/components/drop/MarkdownViewer'));
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

interface UploadComposerProps {
  isAdmin: boolean;
  pendingShare?: PendingSharePayload | null;
  onClearShare?: () => void;
  onUploaded?: (result: UploadResult) => void;
}

export function UploadComposer({
  isAdmin,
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
  const [note, setNote] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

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

  // Pre-fill from PWA Share Target if available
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

  // Global drag-drop and paste listeners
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
        addStaged(dropped);
        toast.success(`已添加 ${dropped.length} 个文件`);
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
        addStaged(pastedFiles);
        toast.success(`已从剪贴板添加 ${pastedFiles.length} 个文件`);
        return;
      }

      if (!isEditingInput) {
        const plain = e.clipboardData?.getData('text/plain');
        if (plain && plain.trim()) {
          e.preventDefault();
          setTextBody(plain);
          setTab('text');
          toast.success('已从剪贴板填入文本');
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
  }, [addStaged]);

  const totalStagedBytes = stagedFiles.reduce((acc, f) => acc + f.file.size, 0);
  const showMultiModeToggle =
    stagedFiles.length > 1 || stagedFiles.some((f) => f.relativePath.includes('/'));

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
          currentLabel: '正在浏览器端打包 ZIP...',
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
        isPublic: isAdmin ? isPublic : true,
        signal: controller.signal,
        onProgress: setProgress,
      });

      setResult(res);
      setStagedFiles([]);
      setNote('');
      onClearShare?.();
      toast.success('上传成功');
      onUploaded?.(res);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        toast.info('已取消上传并清理分片');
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
      toast.error('请输入文本或 Markdown 内容');
      return;
    }
    setUploading(true);
    setResult(null);
    try {
      const res = await uploadTextNote({
        text: textBody,
        filename: textFilename.trim() || 'note.md',
        note,
        isPublic: isAdmin ? isPublic : true,
      });
      setResult(res);
      setTextBody('');
      setNote('');
      onClearShare?.();
      toast.success('文本分享已创建');
      onUploaded?.(res);
    } catch (err) {
      toast.error((err as Error).message || '创建失败');
    } finally {
      setUploading(false);
    }
  }

  function handleAbort() {
    abortControllerRef.current?.abort();
  }

  const shareUrl = result ? `${window.location.origin}/f/${result.slug}` : '';

  async function copyShareUrl() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    toast.success('分享链接已复制');
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Card
      data-testid="upload-composer"
      className={cn(
        'relative transition-all',
        dragging && 'ring-2 ring-primary ring-offset-2 bg-primary/5'
      )}
    >
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CloudUpload className="h-5 w-5 text-primary" />
              创建投递 / 分享
            </CardTitle>
            <CardDescription>
              支持 10MB 分片流式直传、文件夹递归上传、客户端 ZIP 打包与 Markdown 笔记
            </CardDescription>
          </div>
          {isAdmin ? (
            <div className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
              {isPublic ? (
                <Globe className="h-3.5 w-3.5 text-primary" />
              ) : (
                <Lock className="h-3.5 w-3.5 text-amber-500" />
              )}
              <span>{isPublic ? '公开访问' : '仅管理员'}</span>
              <Switch
                checked={isPublic}
                onCheckedChange={setIsPublic}
                data-testid="composer-public-switch"
              />
            </div>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <Tabs value={tab} onValueChange={(v) => setTab(v as 'files' | 'text')}>
          <TabsList className="grid w-full grid-cols-2 sm:w-72">
            <TabsTrigger value="files" data-testid="tab-files">
              文件 / 文件夹
            </TabsTrigger>
            <TabsTrigger value="text" data-testid="tab-text">
              文本 / Markdown
            </TabsTrigger>
          </TabsList>

          <TabsContent value="files" className="space-y-4 pt-2">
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

            <div
              onClick={() => !uploading && fileInputRef.current?.click()}
              className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-muted-foreground/25 bg-muted/30 px-4 py-8 text-center transition-colors hover:border-primary/50 hover:bg-muted/50"
            >
              <CloudUpload className="mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium">
                点击选择文件、拖拽文件/文件夹至此，或按 Ctrl/Cmd + V 粘贴
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()}>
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

            {stagedFiles.length > 0 ? (
              <div className="space-y-3 rounded-xl border bg-background p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span>已选 {stagedFiles.length} 项</span>
                    <Badge variant="secondary">{formatBytes(totalStagedBytes)}</Badge>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={uploading}
                    onClick={() => setStagedFiles([])}
                    className="h-7 gap-1 text-xs text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    清空
                  </Button>
                </div>

                <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                  {stagedFiles.map((item) => (
                    <div
                      key={item.relativePath}
                      className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono">{item.relativePath}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-muted-foreground">{formatBytes(item.file.size)}</span>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() =>
                            setStagedFiles((prev) =>
                              prev.filter((p) => p.relativePath !== item.relativePath)
                            )
                          }
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {showMultiModeToggle ? (
                  <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <FileArchive className="h-4 w-4 text-primary" />
                      <span className="font-medium">多文件上传方式：</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={multiMode === 'multi' ? 'default' : 'outline'}
                        onClick={() => setMultiMode('multi')}
                        data-testid="mode-multi"
                        className="h-7 text-xs"
                      >
                        多文件独立（支持静态站）
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={multiMode === 'zip' ? 'default' : 'outline'}
                        onClick={() => setMultiMode('zip')}
                        data-testid="mode-zip"
                        className="h-7 text-xs"
                      >
                        客户端打包 ZIP
                      </Button>
                      {multiMode === 'zip' ? (
                        <Input
                          value={zipFilename}
                          onChange={(e) => setZipFilename(e.target.value)}
                          className="h-7 w-36 text-xs font-mono"
                          placeholder="bundle.zip"
                        />
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </TabsContent>

          <TabsContent value="text" className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Label htmlFor="text-filename" className="text-xs whitespace-nowrap">
                  文件名
                </Label>
                <Input
                  id="text-filename"
                  value={textFilename}
                  onChange={(e) => setTextFilename(e.target.value)}
                  className="h-8 w-44 font-mono text-xs"
                  data-testid="text-filename-input"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTextPreview((v) => !v)}
              >
                {textPreview ? '返回编辑' : 'Markdown 预览'}
              </Button>
            </div>

            {textPreview ? (
              <div className="min-h-44 rounded-xl border bg-background p-4">
                <Suspense fallback={<div className="text-xs text-muted-foreground">加载预览中...</div>}>
                  <MarkdownViewer content={textBody} />
                </Suspense>
              </div>
            ) : (
              <Textarea
                rows={7}
                value={textBody}
                onChange={(e) => setTextBody(e.target.value)}
                placeholder="输入 Markdown 或纯文本内容..."
                className="font-mono text-sm"
                data-testid="text-body-input"
              />
            )}
          </TabsContent>
        </Tabs>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="drop-note" className="text-xs text-muted-foreground">
              备注摘要（可选，用于检索与列表预览）
            </Label>
            <Input
              id="drop-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：项目构建产物 / 设计稿说明"
              disabled={uploading}
              data-testid="drop-note-input"
            />
          </div>

          <div className="flex items-center gap-2">
            {uploading && tab === 'files' ? (
              <Button
                type="button"
                variant="destructive"
                onClick={handleAbort}
                data-testid="abort-upload-button"
              >
                取消上传
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={
                uploading ||
                (tab === 'files' ? stagedFiles.length === 0 : !textBody.trim())
              }
              onClick={tab === 'files' ? handleUploadFiles : handleUploadText}
              data-testid="submit-upload-button"
              className="gap-2"
            >
              {tab === 'files' ? (
                <>
                  <CloudUpload className="h-4 w-4" />
                  {uploading ? '上传中...' : '开始上传'}
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  {uploading ? '保存中...' : '保存并分享'}
                </>
              )}
            </Button>
          </div>
        </div>

        {progress ? (
          <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3" data-testid="upload-progress">
            <div className="flex items-center justify-between text-xs">
              <span className="truncate font-medium">{progress.currentLabel}</span>
              <span className="tabular-nums text-muted-foreground">{progress.percent}%</span>
            </div>
            <Progress value={progress.percent} />
          </div>
        ) : null}

        {result ? (
          <div
            data-testid="upload-result-card"
            className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <Badge>已就绪</Badge>
                <span className="font-mono text-sm font-semibold" data-testid="upload-result-slug">
                  /f/{result.slug}
                </span>
                <span className="text-xs text-muted-foreground">({formatBytes(result.totalSize)})</span>
              </div>
              <p className="truncate font-mono text-xs text-muted-foreground">{shareUrl}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={copyShareUrl} className="gap-1.5">
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                复制链接
              </Button>
              <Button asChild size="sm" className="gap-1.5">
                <a href={`/f/${result.slug}`} target="_blank" rel="noreferrer">
                  打开
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
