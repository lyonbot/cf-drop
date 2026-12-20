import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { locale } from '@/i18n';
import { t } from '@/i18n/messages/drop';
import { useTheme } from '@/lib/theme';

const LOAD_TIMEOUT_MS = 8000;

/** Read-only draw.io render through the same embed.diagrams.net bridge the Live editor uses. */
export default function DrawioPreview({ content }: { content: string }) {
  const { resolvedTheme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const contentRef = useRef(content);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  contentRef.current = content;
  const embedUrl = `https://embed.diagrams.net/?embed=1&proto=json&spin=1&ui=min&chrome=0&lang=${locale}&dark=${
    resolvedTheme === 'dark' ? 1 : 0
  }`;

  useEffect(() => {
    setReady(false);
    setFailed(false);
    const timer = window.setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (typeof event.data !== 'string') return;
      try {
        if ((JSON.parse(event.data) as { event?: string }).event !== 'init') return;
      } catch {
        return;
      }
      window.clearTimeout(timer);
      setReady(true);
      setFailed(false);
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ action: 'load', xml: contentRef.current, autosave: 0 }),
        '*'
      );
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };
  }, [embedUrl]);

  useEffect(() => {
    if (!ready) return;
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ action: 'load', xml: content, autosave: 0 }),
      '*'
    );
  }, [content, ready]);

  return (
    <div data-testid="drawio-preview" className="relative h-full min-h-[420px] w-full">
      {!ready && !failed ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('loadingDrawio')}
        </div>
      ) : null}
      {failed ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-background p-6 text-center text-sm text-muted-foreground">
          {t('drawioUnavailable')}
        </div>
      ) : null}
      <iframe
        ref={iframeRef}
        src={embedUrl}
        title="draw.io preview"
        className="h-full w-full border-0 bg-white"
      />
    </div>
  );
}
