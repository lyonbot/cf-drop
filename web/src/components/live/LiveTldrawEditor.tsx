import { useSync } from '@tldraw/sync';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { Tldraw, type Editor, type TLAssetStore } from 'tldraw';
import 'tldraw/tldraw.css';
import { ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE } from '@shared/schemas';
import { useTheme } from '@/lib/theme';

interface LiveTldrawEditorProps {
  liveId: string;
  ticket: string | null;
  sessionId: string;
  nickname: string;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaveShortcut?: () => void;
}

export function LiveTldrawEditor({
  liveId,
  ticket,
  sessionId,
  nickname,
  readOnly,
  onDirtyChange,
}: LiveTldrawEditorProps) {
  const { resolvedTheme } = useTheme();
  const editorRef = useRef<Editor | null>(null);
  const initialNicknameRef = useRef(nickname);

  const wsUri = useMemo(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = new URL(`${proto}//${window.location.host}/live/${encodeURIComponent(liveId)}/tldraw`);
    url.searchParams.set('sessionId', sessionId);
    url.searchParams.set('nickname', initialNicknameRef.current);
    if (ticket) url.searchParams.set('ticket', ticket);
    return url.toString();
  }, [liveId, ticket, sessionId]);

  const assetStore: TLAssetStore = useMemo(
    () => ({
      async upload(_asset, file) {
        const toastId = `tldraw-asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        toast.loading('正在上传图片...', { id: toastId });
        try {
          const url = new URL(
            `/api/live/${encodeURIComponent(liveId)}/assets`,
            window.location.origin
          );
          if (ticket) url.searchParams.set('ticket', ticket);

          const res = await fetch(url.toString(), {
            method: 'POST',
            credentials: 'include',
            headers: {
              [ADMIN_CSRF_HEADER]: ADMIN_CSRF_VALUE,
              'Content-Type': file.type || 'application/octet-stream',
              'X-Asset-Name': file.name || 'asset.bin',
            },
            body: file,
          });

          if (!res.ok) {
            const err = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(err.error || `上传失败 (${res.status})`);
          }

          const data = (await res.json()) as { src: string };
          toast.success('图片已上传', { id: toastId });
          return { src: data.src };
        } catch (err) {
          toast.error((err as Error).message || '图片上传失败', { id: toastId });
          throw err;
        }
      },
      resolve(asset) {
        return asset.props.src;
      },
    }),
    [liveId, ticket]
  );

  const store = useSync({
    uri: wsUri,
    assets: assetStore,
  });

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.user.updateUserPreferences({
      colorScheme: resolvedTheme === 'dark' ? 'dark' : 'light',
      name: nickname,
    });
  }, [resolvedTheme, nickname]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.updateInstanceState({ isReadonly: readOnly });
  }, [readOnly]);

  useEffect(() => {
    if (store.status !== 'synced-remote') return;
    const unlisten = store.store.listen(
      () => {
        onDirtyChange(true);
      },
      { source: 'user', scope: 'document' }
    );
    return () => unlisten();
  }, [store, onDirtyChange]);

  return (
    <div
      data-testid="tldraw-container"
      className="relative min-h-0 flex-1 w-full h-full overflow-hidden touch-none select-none pb-[env(safe-area-inset-bottom)]"
    >
      {store.status === 'loading' ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/60 text-xs text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在同步白板...
        </div>
      ) : store.status === 'error' ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/85 p-4 text-center text-sm text-destructive">
          白板同步连接失败，请刷新页面重试
        </div>
      ) : null}

      <Tldraw
        store={store}
        onMount={(editor) => {
          editorRef.current = editor;
          editor.user.updateUserPreferences({
            colorScheme: resolvedTheme === 'dark' ? 'dark' : 'light',
            name: nickname,
          });
          editor.updateInstanceState({ isReadonly: readOnly });
        }}
      />
    </div>
  );
}

export default LiveTldrawEditor;
