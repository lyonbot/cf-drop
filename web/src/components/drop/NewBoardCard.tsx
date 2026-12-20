import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, PenTool, Workflow } from 'lucide-react';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import type { EditorType } from '@shared/schemas';
import { t } from '@/i18n/messages/drop';
import { api } from '@/lib/api';
import { DEFAULT_TEMPLATES } from '@/lib/live-templates';

const BOARD_OPTIONS: Array<{
  type: Extract<EditorType, 'excalidraw' | 'drawio'>;
  title: string;
  desc: string;
  Icon: typeof PenTool;
}> = [
  { type: 'excalidraw', title: t('excalidrawTitle'), desc: t('excalidrawDesc'), Icon: PenTool },
  { type: 'drawio', title: t('drawioTitle'), desc: t('drawioDesc'), Icon: Workflow },
];

function timestampSuffix(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** Creates a blank board file and opens it in the full-screen Live workspace. */
export function NewBoardCard() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  const createMutation = useMutation({
    mutationFn: async (type: 'excalidraw' | 'drawio') => {
      const tpl = DEFAULT_TEMPLATES[type];
      const [base, ext] = tpl.filename.split('.');
      const uploadRes = await api.upload.text.$post({
        json: { text: tpl.content, filename: `${base}-${timestampSuffix()}.${ext}`, isPublic: true },
      });
      if (!uploadRes.ok) {
        const err = (await uploadRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || t('createBoardFailed'));
      }
      const uploaded = await uploadRes.json();
      const liveRes = await api.admin.live.$post({
        json: { fileItemId: uploaded.fileId, editorType: type },
      });
      if (!liveRes.ok) {
        const err = (await liveRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || t('openEditorFailed'));
      }
      return (await liveRes.json()) as { liveId: string };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      navigate(`/live/${data.liveId}`);
    },
    onError: (err) => toast.error((err as Error).message || t('createFailed')),
  });

  return (
    <div className="rounded-xl border bg-card p-3" data-testid="new-board-card">
      <p className="mb-2 text-xs font-medium text-muted-foreground">{t('newBoard')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {BOARD_OPTIONS.map(({ type, title, desc, Icon }) => {
          const pending = createMutation.isPending && createMutation.variables === type;
          return (
            <button
              key={type}
              type="button"
              data-testid={`new-board-${type}`}
              disabled={createMutation.isPending}
              onClick={() => createMutation.mutate(type)}
              className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-muted/40 disabled:opacity-60"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{title}</span>
                <span className="block truncate text-xs text-muted-foreground">{desc}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
