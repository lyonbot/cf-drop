import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FileText, Loader2, Lock, Radio } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import type { PublicConfig } from '@shared/schemas';
import { UploadComposer } from '@/components/drop/UploadComposer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { t } from '@/i18n/messages/shell';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { PendingSharePayload } from '@/lib/share-store';

interface WelcomePageProps {
  config: PublicConfig;
  pendingShare: PendingSharePayload | null;
  onClearShare: () => void;
  onOpenLogin: () => void;
}

export function WelcomePage({
  config,
  pendingShare,
  onClearShare,
  onOpenLogin,
}: WelcomePageProps) {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [pipeName, setPipeName] = useState('');
  const [submittingPipe, setSubmittingPipe] = useState(false);

  const showAnonDrop = config.anonUpload.canSubmit;
  const showAnonPipe = config.anonPipe.canCreate;
  const hasAnyAnon = showAnonDrop || showAnonPipe;

  async function handleQuickPipe(e: FormEvent) {
    e.preventDefault();
    if (submittingPipe) return;
    setSubmittingPipe(true);
    try {
      const res = await api.pipes.$post({
        json: { id: pipeName.trim() || undefined },
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(err.error || t('createPipeFailed'));
        return;
      }
      const data = await res.json();
      navigate(`/pipe/${encodeURIComponent(data.id)}`);
    } catch {
      toast.error(t('requestFailed'));
    } finally {
      setSubmittingPipe(false);
    }
  }

  return (
    <div className="space-y-5">
      {pendingShare ? (
        <Card className="border-primary/40 bg-primary/5 py-4 gap-3" data-testid="pending-share-banner">
          <CardHeader className="pb-0 px-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileText className="h-4 w-4 text-primary" />
                {t('sharedContentCaptured')}
              </CardTitle>
              <div className="flex items-center gap-2">
                {!showAnonDrop ? (
                  <Button size="sm" onClick={onOpenLogin}>
                    {t('loginToContinue')}
                  </Button>
                ) : null}
                <Button variant="ghost" size="sm" onClick={onClearShare}>
                  {t('clear')}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 px-4 text-sm">
            {pendingShare.text ? (
              <pre
                data-testid="pending-share-text"
                className="max-h-28 overflow-auto rounded-lg border bg-background p-2.5 font-mono text-xs"
              >
                {pendingShare.text}
              </pre>
            ) : null}
            {pendingShare.files.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" data-testid="pending-share-files">
                {pendingShare.files.map((f, idx) => (
                  <Badge key={`${f.name}-${idx}`} variant="secondary" className="font-mono text-xs">
                    {f.name} ({formatBytes(f.blob.size)})
                  </Badge>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {hasAnyAnon ? (
        <div className="space-y-5">
          {showAnonDrop ? (
            <div data-testid="anon-drop-card">
              <UploadComposer
                isAdmin={false}
                pendingShare={pendingShare}
                onClearShare={onClearShare}
                onUploaded={() => {
                  queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
                }}
              />
            </div>
          ) : null}

          {showAnonPipe ? (
            <Card data-testid="anon-pipe-card" className="py-4 gap-3">
              <CardHeader className="px-5 pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Radio className="h-4 w-4" />
                    </div>
                    <CardTitle className="text-base">HTTP Pipe</CardTitle>
                  </div>
                  <Badge variant="secondary" className="text-xs">
                    {t('anonymousOpen')}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="px-5">
                <form onSubmit={handleQuickPipe} className="flex gap-2">
                  <Input
                    value={pipeName}
                    onChange={(e) => setPipeName(e.target.value)}
                    disabled={submittingPipe}
                    placeholder={t('pipeNamePlaceholder')}
                    className="font-mono text-sm"
                    data-testid="anon-pipe-name-input"
                  />
                  <Button
                    type="submit"
                    disabled={submittingPipe}
                    className="shrink-0 gap-1.5"
                    data-testid="anon-pipe-submit"
                  >
                    {submittingPipe ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        {t('enter')}
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : (
        <div className="mx-auto max-w-md py-10 sm:py-16">
          <Card data-testid="private-instance-card" className="py-6 gap-4 text-center">
            <CardHeader className="items-center px-6 pb-0">
              <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Lock className="h-5 w-5" />
              </div>
              <CardTitle className="text-lg">{t('privateInstance')}</CardTitle>
              <CardDescription>
                {t('privateInstanceDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 pt-1">
              <Button variant="outline" size="sm" onClick={onOpenLogin} className="gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                {t('adminLogin')}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
