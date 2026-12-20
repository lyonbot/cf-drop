import '@/lib/excalidraw-assets';
import {
  CaptureUpdateAction,
  Excalidraw,
  reconcileElements,
  restoreElements,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type {
  BinaryFileData,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from '@excalidraw/excalidraw/types';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import {
  EXCALIDRAW_ELEMENTS_KEY,
  EXCALIDRAW_FILES_KEY,
  EXCALIDRAW_MAX_FILE_BYTES,
  sortElementsByIndex,
  type ExcalidrawElementLike,
} from '@shared/excalidraw-doc';
import {
  ExcalidrawIconPicker,
  insertLucideIconAt,
  LUCIDE_ICON_DRAG_MIME,
  type LucideIconDragPayload,
} from '@/components/live/ExcalidrawIconPicker';
import { useYjsWsBinding } from '@/hooks/use-yjs-ws-binding';
import { locale } from '@/i18n';
import { t } from '@/i18n/messages/live-editors';
import {
  loadExcalidrawLibrary,
  saveExcalidrawLibrary,
} from '@/lib/excalidraw-wireframe-lib';
import { useTheme } from '@/lib/theme';

const EXCALIDRAW_LANG_CODE = { en: 'en', zh: 'zh-CN', ja: 'ja-JP' }[locale];

interface LiveExcalidrawEditorProps {
  ws: WebSocket | null;
  nickname: string;
  sessionId: string | null;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
}

const CURSOR_COLORS = ['#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5', '#0c8599'];
const LOCAL_ORIGIN = 'local';

function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return CURSOR_COLORS[hash % CURSOR_COLORS.length];
}

/** Same tie-break as Excalidraw's reconcile: higher version wins, then lower nonce. */
function isNewer(next: ExcalidrawElementLike, cur?: ExcalidrawElementLike): boolean {
  if (!cur) return true;
  const nv = next.version ?? 0;
  const cv = cur.version ?? 0;
  if (nv !== cv) return nv > cv;
  return (next.versionNonce ?? 0) < (cur.versionNonce ?? 0);
}

export function LiveExcalidrawEditor({
  ws,
  nickname,
  sessionId,
  readOnly,
  onDirtyChange,
}: LiveExcalidrawEditorProps) {
  const { resolvedTheme } = useTheme();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [elementCount, setElementCount] = useState(0);
  const ydocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const applyingRemoteRef = useRef(false);
  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;

  const selfId = sessionId || nickname || 'anon';

  // One Y.Doc per mount; the sync binding below attaches it to the control WebSocket.
  useEffect(() => {
    const ydoc = new Y.Doc();
    const awareness = new Awareness(ydoc);
    ydocRef.current = ydoc;
    awarenessRef.current = awareness;
    awareness.setLocalStateField('user', { name: nicknameRef.current, color: colorFor(selfId) });
    return () => {
      awareness.destroy();
      ydoc.destroy();
      ydocRef.current = null;
      awarenessRef.current = null;
    };
  }, [selfId]);

  useYjsWsBinding({ ws, ydocRef, awarenessRef, onDirtyChange });

  // Remote Yjs state -> scene
  useEffect(() => {
    const ydoc = ydocRef.current;
    const awareness = awarenessRef.current;
    if (!api || !ydoc || !awareness) return;
    const yEls = ydoc.getMap<ExcalidrawElementLike>(EXCALIDRAW_ELEMENTS_KEY);
    const yFiles = ydoc.getMap<BinaryFileData>(EXCALIDRAW_FILES_KEY);

    const applyRemote = () => {
      const remote = restoreElements(
        sortElementsByIndex(Array.from(yEls.values())) as unknown as OrderedExcalidrawElement[],
        null
      );
      const merged = reconcileElements(
        api.getSceneElementsIncludingDeleted(),
        remote as never,
        api.getAppState()
      );
      applyingRemoteRef.current = true;
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      applyingRemoteRef.current = false;
      setElementCount(merged.filter((el) => !el.isDeleted).length);

      const known = api.getFiles();
      const missing = Array.from(yFiles.values()).filter((f) => !known[f.id]);
      if (missing.length > 0) api.addFiles(missing);
    };

    const onEls = (_e: unknown, tr: Y.Transaction) => {
      if (tr.origin === LOCAL_ORIGIN) return;
      applyRemote();
    };
    yEls.observe(onEls);
    yFiles.observe(onEls);
    applyRemote();

    const onAwareness = () => {
      const collaborators = new Map<SocketId, Collaborator>();
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === ydoc.clientID) return;
        const user = state.user as { name?: string; color?: string } | undefined;
        const color = user?.color ?? '#1971c2';
        collaborators.set(String(clientId) as SocketId, {
          pointer: state.pointer,
          button: state.button,
          selectedElementIds: state.selectedElementIds,
          username: user?.name ?? 'Guest',
          color: { background: color, stroke: color },
        });
      });
      api.updateScene({ collaborators });
    };
    awareness.on('change', onAwareness);

    return () => {
      yEls.unobserve(onEls);
      yFiles.unobserve(onEls);
      awareness.off('change', onAwareness);
    };
  }, [api]);

  useEffect(() => {
    const awareness = awarenessRef.current;
    if (!awareness) return;
    const prev = (awareness.getLocalState()?.user as Record<string, string> | undefined) ?? {};
    awareness.setLocalStateField('user', { ...prev, name: nickname });
  }, [nickname]);

  // Local scene -> Yjs
  const handleChange = useCallback(
    (
      elements: readonly ExcalidrawElementLike[],
      _appState: unknown,
      files: Record<string, BinaryFileData>
    ) => {
      const ydoc = ydocRef.current;
      if (!ydoc || applyingRemoteRef.current) return;
      const yEls = ydoc.getMap<ExcalidrawElementLike>(EXCALIDRAW_ELEMENTS_KEY);
      const yFiles = ydoc.getMap<BinaryFileData>(EXCALIDRAW_FILES_KEY);
      setElementCount(elements.filter((el) => !el.isDeleted).length);

      ydoc.transact(() => {
        for (const el of elements) {
          if (isNewer(el, yEls.get(el.id))) yEls.set(el.id, JSON.parse(JSON.stringify(el)));
        }
        for (const [id, file] of Object.entries(files)) {
          if (yFiles.has(id)) continue;
          if (file.dataURL.length > EXCALIDRAW_MAX_FILE_BYTES) {
            toast.error(t('imageTooLarge'));
            continue;
          }
          yFiles.set(id, file);
        }
      }, LOCAL_ORIGIN);
    },
    []
  );

  const handlePointerUpdate = useCallback(
    (payload: {
      pointer: { x: number; y: number; tool: 'pointer' | 'laser' };
      button: 'down' | 'up';
    }) => {
      awarenessRef.current?.setLocalStateField('pointer', payload.pointer);
      awarenessRef.current?.setLocalStateField('button', payload.button);
    },
    []
  );

  const initialData = useMemo(() => ({ libraryItems: loadExcalidrawLibrary() }), []);
  const excalidrawTheme = resolvedTheme === 'dark' ? 'dark' : 'light';

  const renderTopRightUI = useCallback(
    () => (readOnly ? null : <ExcalidrawIconPicker api={api} theme={excalidrawTheme} />),
    [api, excalidrawTheme, readOnly]
  );

  const handleDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (readOnly || !api) return;
      if (e.dataTransfer.types.includes(LUCIDE_ICON_DRAG_MIME)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    },
    [api, readOnly]
  );

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (readOnly || !api) return;
      const raw = e.dataTransfer.getData(LUCIDE_ICON_DRAG_MIME);
      if (!raw) return;
      e.preventDefault();
      e.stopPropagation();

      try {
        const payload = JSON.parse(raw) as LucideIconDragPayload;
        const rect = e.currentTarget.getBoundingClientRect();
        const appState = api.getAppState();
        const zoom = appState.zoom.value || 1;
        const sceneX = (e.clientX - rect.left) / zoom - appState.scrollX;
        const sceneY = (e.clientY - rect.top) / zoom - appState.scrollY;
        insertLucideIconAt(api, { ...payload, sceneX, sceneY });
      } catch {
        // Ignore malformed drag payload
      }
    },
    [api, readOnly]
  );

  return (
    <div
      data-testid="excalidraw-container"
      data-element-count={elementCount}
      onDragOverCapture={handleDragOver}
      onDropCapture={handleDrop}
      className="relative min-h-0 w-full flex-1 overflow-hidden"
    >
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        onLibraryChange={saveExcalidrawLibrary}
        renderTopRightUI={renderTopRightUI}
        theme={excalidrawTheme}
        langCode={EXCALIDRAW_LANG_CODE}
        viewModeEnabled={readOnly}
        isCollaborating
        onChange={handleChange as never}
        onPointerUpdate={handlePointerUpdate}
        name={undefined}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false } }}
      />
    </div>
  );
}

export default LiveExcalidrawEditor;
