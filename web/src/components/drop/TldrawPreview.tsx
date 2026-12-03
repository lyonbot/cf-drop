import { useMemo } from 'react';
import { Tldraw, type Editor, type TLEditorSnapshot } from 'tldraw';
import 'tldraw/tldraw.css';
import { useTheme } from '@/lib/theme';

type StoreRecord = { id: string };

/**
 * Accepts both the Live room snapshot (`documents[].state`) saved by LiveRoomDO and the
 * standard `.tldr` file format (`records[]`); anything else renders an empty canvas.
 */
export function parseTldrawSnapshot(text: string): TLEditorSnapshot | undefined {
  let json: {
    schema?: unknown;
    documents?: Array<{ state: StoreRecord }>;
    records?: StoreRecord[];
    store?: Record<string, StoreRecord>;
  };
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!json || !json.schema) return undefined;

  let store: Record<string, StoreRecord> | undefined;
  if (Array.isArray(json.documents)) {
    store = Object.fromEntries(json.documents.map((d) => [d.state.id, d.state]));
  } else if (Array.isArray(json.records)) {
    store = Object.fromEntries(json.records.map((r) => [r.id, r]));
  } else if (json.store) {
    store = json.store;
  }
  if (!store) return undefined;
  return { document: { store, schema: json.schema } } as unknown as TLEditorSnapshot;
}

export default function TldrawPreview({ content }: { content: string }) {
  const { resolvedTheme } = useTheme();
  const snapshot = useMemo(() => parseTldrawSnapshot(content), [content]);

  function handleMount(editor: Editor) {
    editor.user.updateUserPreferences({
      colorScheme: resolvedTheme === 'dark' ? 'dark' : 'light',
    });
    editor.updateInstanceState({ isReadonly: true });
    editor.zoomToFit({ animation: { duration: 0 } });
  }

  return (
    <div data-testid="tldraw-preview" className="relative h-full min-h-[420px] w-full">
      <Tldraw snapshot={snapshot} onMount={handleMount} hideUi />
    </div>
  );
}
