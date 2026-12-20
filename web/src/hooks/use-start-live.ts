import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import type { EditorType } from '@shared/schemas';
import { api } from '@/lib/api';
import { t } from '@/i18n/messages/admin-drops';

export interface StartLiveInput {
  fileItemId: string;
  editorType: EditorType;
  password?: string;
}

/**
 * Starts a Live room for a drop file (or joins the one already open on it) and navigates there.
 * Shared by the drops page ("编辑" / "发起 Live") and the dashboard's recent-drops list.
 */
export function useStartLive(options?: { onSuccess?: () => void }) {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  return useMutation({
    mutationFn: async (input: StartLiveInput) => {
      const res = await api.admin.live.$post({ json: input });
      const data = await res.json();
      if (!res.ok) {
        const errData = data as { error?: string; existingLiveId?: string };
        if (res.status === 409 && errData.existingLiveId) {
          return { liveId: errData.existingLiveId, existed: true };
        }
        throw new Error(errData.error || t('liveStartFailed'));
      }
      return { liveId: (data as { liveId: string }).liveId, existed: false };
    },
    onSuccess: (data) => {
      options?.onSuccess?.();
      queryClient.invalidateQueries({ queryKey: ['admin', 'records'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'live'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      toast.success(data.existed ? t('liveEntered') : t('liveCreated'));
      navigate(`/live/${data.liveId}`);
    },
    onError: (err) => {
      toast.error((err as Error).message || t('liveStartFailed'));
    },
  });
}
