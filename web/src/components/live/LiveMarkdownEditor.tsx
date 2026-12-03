import { markdown as markdownLang } from '@codemirror/lang-markdown';
import { Compartment, EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, basicSetup } from 'codemirror';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  ArrowUpDown,
  Bold,
  Code,
  Heading2,
  Italic,
  Link as LinkIcon,
  Table as TableIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { yCollab } from 'y-codemirror.next';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { MarkdownViewer } from '@/components/drop/MarkdownViewer';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

const CURSOR_PALETTE = [
  { color: '#2563eb', light: 'rgba(37, 99, 235, 0.20)' },
  { color: '#16a34a', light: 'rgba(22, 163, 74, 0.20)' },
  { color: '#d97706', light: 'rgba(217, 119, 6, 0.20)' },
  { color: '#db2777', light: 'rgba(219, 39, 119, 0.20)' },
  { color: '#7c3aed', light: 'rgba(124, 58, 237, 0.20)' },
  { color: '#0891b2', light: 'rgba(8, 145, 178, 0.20)' },
  { color: '#dc2626', light: 'rgba(220, 38, 38, 0.20)' },
  { color: '#4f46e5', light: 'rgba(79, 70, 229, 0.20)' },
];

interface LiveMarkdownEditorProps {
  ws: WebSocket | null;
  nickname: string;
  sessionId: string | null;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  fallbackText?: string;
}

export function LiveMarkdownEditor({
  ws,
  nickname,
  sessionId,
  readOnly,
  onDirtyChange,
  fallbackText,
}: LiveMarkdownEditorProps) {
  const isDesktopWide = useMediaQuery('(min-width: 1024px)');
  const isMobile = !useMediaQuery('(min-width: 768px)');
  const { resolvedTheme } = useTheme();

  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>(() =>
    isDesktopWide ? 'split' : 'edit'
  );
  const [scrollSync, setScrollSync] = useState(true);
  const [previewText, setPreviewText] = useState(fallbackText ?? '');

  const scrollSyncRef = useRef(scrollSync);
  scrollSyncRef.current = scrollSync;
  const editorHostRef = useRef<HTMLDivElement>(null);
  const previewPaneRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const readOnlyCompartmentRef = useRef(new Compartment());
  const syncLockRef = useRef(false);

  const ydocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<awarenessProtocol.Awareness | null>(null);

  const effectiveMode = isMobile && mode === 'split' ? 'edit' : mode;

  useEffect(() => {
    if (isMobile && mode === 'split') setMode('edit');
  }, [isMobile, mode]);

  useEffect(() => {
    if (fallbackText !== undefined && !ydocRef.current) {
      setPreviewText(fallbackText);
    }
  }, [fallbackText]);

  // Initialize Y.Doc + Awareness + CodeMirror 6 once
  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('content');
    const awareness = new awarenessProtocol.Awareness(ydoc);
    ydocRef.current = ydoc;
    awarenessRef.current = awareness;

    const hashSource = sessionId || nickname || 'anon';
    let hash = 0;
    for (let i = 0; i < hashSource.length; i++) {
      hash = (hash * 31 + hashSource.charCodeAt(i)) >>> 0;
    }
    const palette = CURSOR_PALETTE[hash % CURSOR_PALETTE.length];
    awareness.setLocalStateField('user', {
      name: nickname,
      color: palette.color,
      colorLight: palette.light,
    });

    const updatePreview = () => {
      setPreviewText(ytext.toString());
    };
    ytext.observe(updatePreview);

    const undoManager = new Y.UndoManager(ytext);

    const baseTheme = EditorView.theme({
      '&': {
        height: '100%',
        fontSize: '14px',
        backgroundColor: 'transparent',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.65',
        padding: '12px 0',
      },
      '.cm-content': {
        padding: '0 16px',
      },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        borderRight: '1px solid var(--border)',
      },
    });

    const state = EditorState.create({
      doc: ytext.toString(),
      extensions: [
        basicSetup,
        markdownLang(),
        EditorView.lineWrapping,
        baseTheme,
        themeCompartmentRef.current.of(resolvedTheme === 'dark' ? oneDark : []),
        readOnlyCompartmentRef.current.of(EditorState.readOnly.of(readOnly)),
        yCollab(ytext, awareness, { undoManager }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    const onScrollerScroll = () => {
      if (!scrollSyncRef.current || syncLockRef.current || !previewPaneRef.current) return;
      const scroller = view.scrollDOM;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) return;
      const ratio = scroller.scrollTop / maxScroll;
      syncLockRef.current = true;
      const pEl = previewPaneRef.current;
      pEl.scrollTop = ratio * (pEl.scrollHeight - pEl.clientHeight);
      requestAnimationFrame(() => {
        syncLockRef.current = false;
      });
    };
    view.scrollDOM.addEventListener('scroll', onScrollerScroll);

    return () => {
      view.scrollDOM.removeEventListener('scroll', onScrollerScroll);
      ytext.unobserve(updatePreview);
      awareness.destroy();
      view.destroy();
      ydoc.destroy();
      viewRef.current = null;
      ydocRef.current = null;
      awarenessRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(resolvedTheme === 'dark' ? oneDark : []),
    });
  }, [resolvedTheme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartmentRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  useEffect(() => {
    const awareness = awarenessRef.current;
    if (!awareness) return;
    const prev = (awareness.getLocalState()?.user as Record<string, string> | undefined) ?? {};
    awareness.setLocalStateField('user', { ...prev, name: nickname });
  }, [nickname]);

  useEffect(() => {
    const ydoc = ydocRef.current;
    const awareness = awarenessRef.current;
    if (!ws || !ydoc || !awareness) return;

    const sendBinary = (data: Uint8Array) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data.slice());
      }
    };

    const sendSyncStep1 = () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, ydoc);
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onYDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      onDirtyChange(true);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onAwarenessUpdate = ({
      added,
      updated,
      removed,
    }: {
      added: number[];
      updated: number[];
      removed: number[];
    }) => {
      const changed = added.concat(updated).concat(removed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
      );
      sendBinary(encoding.toUint8Array(encoder));
    };

    const onWsMessage = async (event: MessageEvent) => {
      let bytes: Uint8Array | null = null;
      if (event.data instanceof ArrayBuffer) {
        bytes = new Uint8Array(event.data);
      } else if (event.data instanceof Blob) {
        bytes = new Uint8Array(await event.data.arrayBuffer());
      }
      if (!bytes || bytes.byteLength === 0) return;

      const decoder = decoding.createDecoder(bytes);
      const msgType = decoding.readVarUint(decoder);

      if (msgType === 0) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, ydoc, 'remote');
        if (syncType === syncProtocol.messageYjsSyncStep2) {
          onDirtyChange(false);
        }
        if (encoding.length(encoder) > 1) {
          sendBinary(encoding.toUint8Array(encoder));
        }
      } else if (msgType === 1) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(awareness, update, 'remote');
      }
    };

    ydoc.on('update', onYDocUpdate);
    awareness.on('update', onAwarenessUpdate);
    ws.addEventListener('message', onWsMessage);
    ws.addEventListener('open', sendSyncStep1);

    if (ws.readyState === WebSocket.OPEN) {
      sendSyncStep1();
    }

    return () => {
      ydoc.off('update', onYDocUpdate);
      awareness.off('update', onAwarenessUpdate);
      ws.removeEventListener('message', onWsMessage);
      ws.removeEventListener('open', sendSyncStep1);
    };
  }, [ws, onDirtyChange]);

  function applyFormat(kind: 'bold' | 'italic' | 'code' | 'heading' | 'link' | 'table') {
    const view = viewRef.current;
    if (!view || readOnly) return;
    const sel = view.state.selection.main;
    const selectedText = view.state.sliceDoc(sel.from, sel.to);
    let insert = '';
    let anchor = sel.from;
    let head = sel.from;

    if (kind === 'bold') {
      const inner = selectedText || '粗体文本';
      insert = `**${inner}**`;
      anchor = sel.from + 2;
      head = selectedText ? sel.from + insert.length : anchor + inner.length;
    } else if (kind === 'italic') {
      const inner = selectedText || '斜体文本';
      insert = `*${inner}*`;
      anchor = sel.from + 1;
      head = selectedText ? sel.from + insert.length : anchor + inner.length;
    } else if (kind === 'code') {
      if (selectedText.includes('\n')) {
        insert = `\`\`\`\n${selectedText}\n\`\`\``;
        anchor = sel.from + insert.length;
        head = anchor;
      } else {
        const inner = selectedText || 'code';
        insert = `\`${inner}\``;
        anchor = sel.from + 1;
        head = selectedText ? sel.from + insert.length : anchor + inner.length;
      }
    } else if (kind === 'heading') {
      const inner = selectedText || '标题';
      insert = `## ${inner}`;
      anchor = sel.from + 3;
      head = selectedText ? sel.from + insert.length : anchor + inner.length;
    } else if (kind === 'link') {
      const label = selectedText || '链接文本';
      insert = `[${label}](https://)`;
      if (selectedText) {
        anchor = sel.from + label.length + 3;
        head = sel.from + insert.length - 1;
      } else {
        anchor = sel.from + 1;
        head = anchor + label.length;
      }
    } else if (kind === 'table') {
      insert = `\n| 列1 | 列2 |\n| --- | --- |\n| 内容 | 内容 |\n`;
      anchor = sel.from + insert.length;
      head = anchor;
    }

    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: { anchor, head },
    });
    view.focus();
  }

  function handlePreviewScroll() {
    if (!scrollSyncRef.current || syncLockRef.current || !previewPaneRef.current || !viewRef.current) {
      return;
    }
    const pEl = previewPaneRef.current;
    const maxScroll = pEl.scrollHeight - pEl.clientHeight;
    if (maxScroll <= 0) return;
    const ratio = pEl.scrollTop / maxScroll;
    syncLockRef.current = true;
    const scroller = viewRef.current.scrollDOM;
    scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight);
    requestAnimationFrame(() => {
      syncLockRef.current = false;
    });
  }

  const formatDisabled = readOnly || effectiveMode === 'preview';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Sub-toolbar */}
      <div
        data-testid="md-subtoolbar"
        className="flex h-10 shrink-0 items-center justify-between gap-2 border-b bg-muted/30 px-2 md:px-3"
      >
        <div
          data-testid="md-format-bar"
          className={cn(
            'flex items-center gap-0.5 overflow-x-auto',
            formatDisabled && 'opacity-40'
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('bold')}
            data-testid="md-format-bold"
            aria-label="粗体"
            title="粗体"
          >
            <Bold className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('italic')}
            data-testid="md-format-italic"
            aria-label="斜体"
            title="斜体"
          >
            <Italic className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('code')}
            data-testid="md-format-code"
            aria-label="代码"
            title="代码"
          >
            <Code className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('heading')}
            data-testid="md-format-heading"
            aria-label="标题"
            title="标题"
          >
            <Heading2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('link')}
            data-testid="md-format-link"
            aria-label="链接"
            title="链接"
          >
            <LinkIcon className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={formatDisabled}
            className="h-8 w-8 md:h-7 md:w-7"
            onClick={() => applyFormat('table')}
            data-testid="md-format-table"
            aria-label="表格"
            title="表格"
          >
            <TableIcon className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {!isMobile && effectiveMode === 'split' ? (
            <Button
              type="button"
              variant={scrollSync ? 'secondary' : 'ghost'}
              size="icon"
              className="h-7 w-7"
              onClick={() => setScrollSync((s) => !s)}
              data-testid="md-scroll-sync-toggle"
              aria-label={scrollSync ? '关闭滚动同步' : '开启滚动同步'}
              title={scrollSync ? '已开启滚动同步' : '开启滚动同步'}
            >
              <ArrowUpDown className={cn('h-3.5 w-3.5', !scrollSync && 'opacity-50')} />
            </Button>
          ) : null}

          {isMobile ? (
            <Tabs value={effectiveMode} onValueChange={(v) => setMode(v as 'edit' | 'preview')}>
              <TabsList className="h-7" data-testid="md-mobile-tabs">
                <TabsTrigger value="edit" className="h-6 px-2.5 text-xs">
                  编辑
                </TabsTrigger>
                <TabsTrigger value="preview" className="h-6 px-2.5 text-xs">
                  预览
                </TabsTrigger>
              </TabsList>
            </Tabs>
          ) : (
            <Tabs
              value={effectiveMode}
              onValueChange={(v) => setMode(v as 'split' | 'edit' | 'preview')}
            >
              <TabsList className="h-7" data-testid="md-mode-switcher">
                <TabsTrigger value="split" className="h-6 px-2 text-xs">
                  分栏
                </TabsTrigger>
                <TabsTrigger value="edit" className="h-6 px-2 text-xs">
                  编辑
                </TabsTrigger>
                <TabsTrigger value="preview" className="h-6 px-2 text-xs">
                  预览
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </div>
      </div>

      {/* Editor & Preview Panes */}
      <div className="min-h-0 flex-1 flex overflow-hidden">
        <div
          ref={editorHostRef}
          data-testid="md-editor-pane"
          className={cn(
            'min-h-0 h-full overflow-hidden bg-background',
            effectiveMode === 'preview' ? 'hidden' : effectiveMode === 'split' ? 'w-1/2 border-r' : 'w-full'
          )}
        />
        <div
          ref={previewPaneRef}
          onScroll={handlePreviewScroll}
          data-testid="md-preview-pane"
          className={cn(
            'min-h-0 h-full overflow-y-auto bg-background p-4 md:p-6',
            effectiveMode === 'edit' ? 'hidden' : effectiveMode === 'split' ? 'w-1/2' : 'w-full'
          )}
        >
          <MarkdownViewer content={previewText} />
        </div>
      </div>
    </div>
  );
}

export default LiveMarkdownEditor;
