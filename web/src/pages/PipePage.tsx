import { ArrowLeft } from 'lucide-react';
import { Link } from 'wouter';
import type { PublicConfig } from '@shared/schemas';
import { PipeConsole } from '@/components/pipe/PipeConsole';
import { Button } from '@/components/ui/button';

export function PipePage({
  pipeId,
  config,
  configLoading = false,
  onOpenLogin,
}: {
  pipeId: string;
  config: PublicConfig;
  configLoading?: boolean;
  onOpenLogin?: () => void;
}) {
  return (
    <div className="space-y-4">
      {config.authenticated ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 gap-1.5 px-2">
            <Link href="/admin/pipes">
              <ArrowLeft className="h-4 w-4" />
              HTTP Pipes
            </Link>
          </Button>
          <span>/</span>
          <span className="font-mono text-foreground">{pipeId}</span>
        </div>
      ) : null}
      <PipeConsole
        pipeId={pipeId}
        isAdmin={config.authenticated}
        canCreateAnon={config.anonPipe.canCreate}
        configLoading={configLoading}
        onOpenLogin={onOpenLogin}
      />
    </div>
  );
}
