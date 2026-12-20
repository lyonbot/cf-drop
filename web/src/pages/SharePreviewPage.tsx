import { useQuery } from '@tanstack/react-query';
import { Download, FileCode, Loader2 } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n/messages/shell';

const ExcalidrawPreview = lazy(() => import('@/components/drop/ExcalidrawPreview'));
const DrawioPreview = lazy(() => import('@/components/drop/DrawioPreview'));

function withParam(search: string, key: string): string {
  const params = new URLSearchParams(search);
  params.set(key, '1');
  return `?${params.toString()}`;
}

/**
 * Share page for diagram files (.excalidraw / .drawio). LiveRoom-independent: the Worker serves the
 * SPA shell for browser requests (src/routes/drop.ts), and this page renders the raw file.
 */
export function SharePreviewPage({ kind, fileName }: { kind: 'excalidraw' | 'drawio'; fileName: string }) {
  const { pathname, search } = window.location;
  const rawUrl = `${pathname}${withParam(search, 'raw')}`;
  const downloadUrl = `${pathname}${withParam(search, 'download')}`;

  const query = useQuery({
    queryKey: ['share-preview', pathname, search],
    queryFn: async () => {
      const res = await fetch(rawUrl, { credentials: 'include' });
      if (!res.ok) throw new Error(res.status === 404 ? t('fileNotFound') : t('loadFailedStatus', { status: res.status }));
      return res.text();
    },
  });

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex items-center justify-between border-b px-4 py-2 text-sm">
        <span className="truncate font-mono text-xs text-muted-foreground">
          {fileName}
        </span>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
            <a href={rawUrl} target="_blank" rel="noreferrer">
              <FileCode className="h-3 w-3" />
              {t('viewSource')}
            </a>
          </Button>
          <Button asChild variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs">
            <a href={downloadUrl}>
              <Download className="h-3 w-3" />
              {t('downloadSource')}
            </a>
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1">
        {query.isLoading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('loading')}
          </div>
        ) : query.isError ? (
          <div className="flex h-full items-center justify-center text-sm text-destructive">
            {(query.error as Error).message}
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('rendering')}
              </div>
            }
          >
            {kind === 'excalidraw' ? (
              <ExcalidrawPreview content={query.data ?? ''} />
            ) : (
              <DrawioPreview content={query.data ?? ''} />
            )}
          </Suspense>
        )}
      </main>
    </div>
  );
}

export default SharePreviewPage;
