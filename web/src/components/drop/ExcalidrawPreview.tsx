import '@/lib/excalidraw-assets';
import { Excalidraw, restoreElements } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { useMemo } from 'react';
import { parseExcalidrawFile } from '@shared/excalidraw-doc';
import { locale } from '@/i18n';
import { useTheme } from '@/lib/theme';

const EXCALIDRAW_LANG = { en: 'en', zh: 'zh-CN', ja: 'ja-JP' } as const;

/** Read-only, pannable render of an `.excalidraw` file. */
export default function ExcalidrawPreview({ content }: { content: string }) {
  const { resolvedTheme } = useTheme();
  const initialData = useMemo(() => {
    const { elements, files } = parseExcalidrawFile(content);
    return {
      elements: restoreElements(elements as never, null),
      files: files as unknown as BinaryFiles,
      scrollToContent: true,
    };
  }, [content]);

  return (
    <div data-testid="excalidraw-preview" className="relative h-full min-h-[420px] w-full">
      <Excalidraw
        initialData={initialData}
        viewModeEnabled
        langCode={EXCALIDRAW_LANG[locale]}
        theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
      />
    </div>
  );
}
