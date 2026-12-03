import type { PublicConfig } from '@shared/schemas';
import { PipeConsole } from '@/components/pipe/PipeConsole';

export function PipePage({
  pipeId,
  config,
}: {
  pipeId: string;
  config: PublicConfig;
}) {
  return (
    <PipeConsole
      pipeId={pipeId}
      isAdmin={config.authenticated}
      canCreateAnon={config.anonPipe.canCreate}
    />
  );
}
