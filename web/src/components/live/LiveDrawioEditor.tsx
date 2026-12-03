import {
  AlertTriangle,
  Archive,
  Download,
  Lock,
  LockOpen,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DrawioLockState } from '@/components/live/types';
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
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useTheme } from '@/lib/theme';

interface LiveDrawioEditorProps {
  ws: WebSocket | null;
  selfSessionId: string | null;
  isAdmin: boolean;
  readOnly: boolean;
  fileName: string;
  lockState: DrawioLockState;
  xml: string;
  onLocalXmlChange: (xml: string) => void;
  onAdminSave?: () => void;
}

const DEFAULT_DRAWIO_XML =
  '<mxfile host="app.diagrams.net"><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';

export function LiveDrawioEditor({
  ws,
  selfSessionId,
  isAdmin,
  readOnly,
  fileName,
  lockState,
  xml,
  onLocalXmlChange,
  onAdminSave,
}: LiveDrawioEditorProps) {
  const { resolvedTheme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeReadyRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  const [iframeReady, setIframeReady] = useState(false);
  const [iframeFailed, setIframeFailed] = useState(false);
  const [iframeAttempt, setIframeAttempt] = useState(1);

  const effectiveXml = xml.trim() ? xml : DEFAULT_DRAWIO_XML;

  const derivedLockState: 'unlocked' | 'self' | 'other' | 'ended' = readOnly
    ? 'ended'
    : !lockState.holderSessionId
      ? 'unlocked'
      : lockState.holderSessionId === selfSessionId
        ? 'self'
        : 'other';

  const canEdit = derivedLockState === 'self' && !readOnly;

  function sendWs(payload: Record<string, unknown>) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  // Heartbeat every 10s while holding lease lock
  useEffect(() => {
    if (derivedLockState !== 'self') return;
    const timer = window.setInterval(() => {
      sendWs({ type: 'drawio:lock:heartbeat' });
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [derivedLockState, ws]);

  // Timeout guard if external embed.diagrams.net is blocked/offline
  useEffect(() => {
    iframeReadyRef.current = false;
    setIframeReady(false);
    setIframeFailed(false);
    const timer = window.setTimeout(() => {
      if (!iframeReadyRef.current) {
        setIframeFailed(true);
      }
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [iframeAttempt]);

  // postMessage bridge with embed.diagrams.net
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      let msg: { event?: string; xml?: string };
      try {
        msg = JSON.parse(event.data) as { event?: string; xml?: string };
      } catch {
        return;
      }

      if (msg.event === 'init') {
        iframeReadyRef.current = true;
        setIframeReady(true);
        setIframeFailed(false);
        iframeRef.current?.contentWindow?.postMessage(
          JSON.stringify({
            action: 'load',
            xml: effectiveXml,
            autosave: 1,
          }),
          '*'
        );
      } else if (msg.event === 'autosave' && typeof msg.xml === 'string') {
        if (!canEdit) return;
        onLocalXmlChange(msg.xml);
        if (debounceRef.current) window.clearTimeout(debounceRef.current);
        const nextXml = msg.xml;
        debounceRef.current = window.setTimeout(() => {
          sendWs({ type: 'drawio:xml:update', xml: nextXml });
        }, 350);
      } else if (msg.event === 'save' && typeof msg.xml === 'string') {
        if (!canEdit) return;
        onLocalXmlChange(msg.xml);
        sendWs({ type: 'drawio:xml:update', xml: msg.xml });
        if (isAdmin) onAdminSave?.();
      } else if (msg.event === 'exit') {
        if (canEdit) sendWs({ type: 'drawio:lock:release' });
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canEdit, effectiveXml, isAdmin, onAdminSave, onLocalXmlChange]);

  // Sync incoming remote XML into ready iframe when in read-only mode
  useEffect(() => {
    if (!iframeReady || canEdit) return;
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({
        action: 'load',
        xml: effectiveXml,
        autosave: 0,
      }),
      '*'
    );
  }, [effectiveXml, iframeReady, canEdit]);

  function handleDownloadXml() {
    const blob = new Blob([effectiveXml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.endsWith('.drawio') || fileName.endsWith('.xml') ? fileName : `${fileName}.drawio`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFallbackXmlEdit(nextXml: string) {
    if (!canEdit) return;
    onLocalXmlChange(nextXml);
    sendWs({ type: 'drawio:xml:update', xml: nextXml });
  }

  const embedUrl = `https://embed.diagrams.net/?embed=1&proto=json&spin=1&ui=min&dark=${
    resolvedTheme === 'dark' ? 1 : 0
  }${canEdit ? '' : '&chrome=0'}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Lease Lock Banner */}
      <div
        data-testid="drawio-lock-banner"
        data-lock-state={derivedLockState}
        className={`shrink-0 border-b px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs md:text-sm ${
          derivedLockState === 'self'
            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
            : derivedLockState === 'other'
              ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
              : 'bg-muted/60 text-foreground'
        }`}
      >
        <div className="flex items-center gap-2">
          {derivedLockState === 'unlocked' ? (
            <>
              <LockOpen className="h-4 w-4" />
              <span>无人编辑 — 点击申请编辑</span>
            </>
          ) : derivedLockState === 'self' ? (
            <>
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <Pencil className="h-3.5 w-3.5" />
              <span>你正在编辑 (心跳续租中)</span>
            </>
          ) : derivedLockState === 'other' ? (
            <>
              <Lock className="h-4 w-4" />
              <span>只读同步中 — 当前由 {lockState.holderName} 编辑</span>
            </>
          ) : (
            <>
              <Archive className="h-4 w-4" />
              <span>协作已结束 — 当前为只读归档视图</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {derivedLockState === 'unlocked' ? (
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => sendWs({ type: 'drawio:lock:acquire' })}
              data-testid="drawio-acquire-lock"
            >
              申请编辑
            </Button>
          ) : null}

          {derivedLockState === 'self' ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => sendWs({ type: 'drawio:lock:release' })}
              data-testid="drawio-release-lock"
            >
              释放锁
            </Button>
          ) : null}

          {derivedLockState === 'other' && isAdmin ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  data-testid="drawio-takeover-lock"
                >
                  接管控制权 (Admin)
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>接管 {lockState.holderName} 的编辑权？</AlertDialogTitle>
                  <AlertDialogDescription>
                    原编辑者将立即切换为只读模式，其最近同步的 XML 内容将被保留。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction
                    data-testid="drawio-confirm-takeover"
                    onClick={() => sendWs({ type: 'drawio:lock:takeover' })}
                  >
                    确认接管
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={handleDownloadXml}
            data-testid="drawio-download-xml"
          >
            <Download className="h-3.5 w-3.5" />
            导出 XML
          </Button>
        </div>
      </div>

      {/* Canvas Viewport or Resilient Fallback */}
      <div className="relative min-h-0 flex-1 bg-background">
        {iframeFailed ? (
          <div
            data-testid="drawio-fallback-view"
            className="flex h-full flex-col gap-3 p-4 md:p-6 overflow-auto"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs md:text-sm">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  无法加载外部 draw.io 编辑器（embed.diagrams.net 网络不可达或被拦截），已切换为实时同步 XML 视图。
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  onClick={() => setIframeAttempt((n) => n + 1)}
                  data-testid="drawio-fallback-retry"
                >
                  <RefreshCw className="h-3 w-3" />
                  重试加载
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  onClick={handleDownloadXml}
                  data-testid="drawio-fallback-download"
                >
                  <Download className="h-3 w-3" />
                  下载 XML
                </Button>
              </div>
            </div>

            <Textarea
              value={effectiveXml}
              readOnly={!canEdit}
              onChange={(e) => handleFallbackXmlEdit(e.target.value)}
              data-testid="drawio-fallback-xml"
              className="min-h-0 flex-1 font-mono text-xs resize-none"
            />
          </div>
        ) : (
          <>
            <iframe
              key={`${iframeAttempt}-${resolvedTheme}`}
              ref={iframeRef}
              src={embedUrl}
              title={fileName}
              data-testid="drawio-iframe"
              onError={() => setIframeFailed(true)}
              className="h-full w-full border-0"
            />
            {!canEdit ? (
              <div
                data-testid="drawio-readonly-overlay"
                className="absolute inset-0 z-10 cursor-not-allowed bg-transparent"
              >
                {derivedLockState === 'unlocked' ? (
                  <div className="absolute bottom-4 right-4 rounded-full border bg-background/90 px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur">
                    只读预览 · 申请编辑后可修改
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export default LiveDrawioEditor;
