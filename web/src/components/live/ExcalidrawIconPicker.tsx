import { CaptureUpdateAction, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { FileId } from '@excalidraw/excalidraw/element/types';
import type { BinaryFileData, DataURL, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { Loader2, Search, Shapes, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { type DragEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@/i18n/messages/live-editors';
import {
  DEFAULT_ICON_COLOR,
  ICON_COLOR_PRESETS,
  iconPreviewFilter,
} from '@/lib/excalidraw-icon-color';

export const LUCIDE_ICON_DRAG_MIME = 'application/x-cfdrop-lucide-icon';

export interface LucideIconDragPayload {
  name: string;
  dataURL: DataURL;
}

export function insertLucideIconAt(
  api: ExcalidrawImperativeAPI,
  payload: LucideIconDragPayload & { sceneX: number; sceneY: number }
): void {
  const fileId = `lucide-${payload.name}-${crypto.randomUUID().slice(0, 8)}` as FileId;
  const file: BinaryFileData = {
    id: fileId,
    dataURL: payload.dataURL,
    mimeType: 'image/svg+xml',
    created: Date.now(),
  };

  const [imageEl] = convertToExcalidrawElements([
    {
      type: 'image',
      x: payload.sceneX - ICON_SIZE_ON_CANVAS / 2,
      y: payload.sceneY - ICON_SIZE_ON_CANVAS / 2,
      width: ICON_SIZE_ON_CANVAS,
      height: ICON_SIZE_ON_CANVAS,
      fileId,
      status: 'saved',
    },
  ]);

  api.addFiles([file]);
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), imageEl],
    appState: {
      selectedElementIds: { [imageEl.id]: true },
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

interface ExcalidrawIconPickerProps {
  api: ExcalidrawImperativeAPI | null;
  theme: 'light' | 'dark';
}

const MAX_VISIBLE_ICONS = 96;
const ICON_SIZE_ON_CANVAS = 64;

function svgElementToDataUrl(svgEl: SVGSVGElement, strokeColor: string): DataURL {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(ICON_SIZE_ON_CANVAS));
  clone.setAttribute('height', String(ICON_SIZE_ON_CANVAS));
  clone.setAttribute('stroke', strokeColor);
  clone.removeAttribute('class');
  // The picker preview carries the dark-mode filter; the stored icon must not.
  clone.removeAttribute('style');

  const xml = new XMLSerializer().serializeToString(clone);
  const bytes = new TextEncoder().encode(xml);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}` as DataURL;
}

export function ExcalidrawIconPicker({ api, theme }: ExcalidrawIconPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [iconsMap, setIconsMap] = useState<Record<string, LucideIcon> | null>(null);
  const [loading, setLoading] = useState(false);
  // Always a light-theme colour: the dark canvas inverts SVG icons like it inverts strokes,
  // so storing the light value is what makes an icon follow the theme (see excalidraw-icon-color).
  const [color, setColor] = useState<string>(DEFAULT_ICON_COLOR);
  const containerRef = useRef<HTMLDivElement>(null);

  // Lazy-load the full Lucide icon registry only when the picker is opened
  useEffect(() => {
    if (!open || iconsMap) return;
    let cancelled = false;
    setLoading(true);
    import('lucide-react/dist/esm/icons/index.mjs')
      .then((mod) => {
        if (!cancelled) {
          setIconsMap(mod as unknown as Record<string, LucideIcon>);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, iconsMap]);

  // Close on Escape or outside click
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const iconEntries = useMemo(() => {
    if (!iconsMap) return [];
    const entries = Object.entries(iconsMap);
    const needle = query.trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (!needle) return entries;
    return entries.filter(([name]) => name.toLowerCase().includes(needle));
  }, [iconsMap, query]);

  const visibleEntries = useMemo(
    () => iconEntries.slice(0, MAX_VISIBLE_ICONS),
    [iconEntries]
  );

  const handleInsertIcon = useCallback(
    (name: string, e: MouseEvent<HTMLButtonElement>) => {
      if (!api) return;
      const svgEl = e.currentTarget.querySelector('svg');
      if (!svgEl) return;

      const dataURL = svgElementToDataUrl(svgEl, color);
      const appState = api.getAppState();
      const zoom = appState.zoom.value || 1;
      const sceneX = appState.width / (2 * zoom) - appState.scrollX;
      const sceneY = appState.height / (2 * zoom) - appState.scrollY;

      insertLucideIconAt(api, { name, dataURL, sceneX, sceneY });
      setOpen(false);
    },
    [api, color]
  );

  const handleDragStart = useCallback(
    (name: string, e: DragEvent<HTMLButtonElement>) => {
      const svgEl = e.currentTarget.querySelector('svg');
      if (!svgEl) return;
      const dataURL = svgElementToDataUrl(svgEl, color);
      const payload: LucideIconDragPayload = { name, dataURL };
      e.dataTransfer.setData(LUCIDE_ICON_DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'copy';
    },
    [color]
  );

  // Show swatches and previews as they will look on the canvas in the current theme.
  const previewFilter = iconPreviewFilter(theme);

  return (
    <div ref={containerRef} className="relative flex items-center">
      <button
        type="button"
        data-testid="excalidraw-icon-picker-trigger"
        onClick={() => setOpen((v) => !v)}
        disabled={!api}
        title={t('insertIcon')}
        className="flex h-9 items-center gap-1.5 rounded-lg border border-black/10 bg-[var(--island-bg-color,#ffffff)] px-2.5 text-xs font-medium text-[var(--color-on-surface,#1b1b1f)] shadow-xs transition hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10"
      >
        <Shapes className="h-4 w-4" />
        <span>{t('icons')}</span>
      </button>

      {open && (
        <div
          data-testid="excalidraw-icon-picker-panel"
          className="absolute top-11 right-0 z-50 flex w-80 flex-col overflow-hidden rounded-xl border border-black/10 bg-[var(--island-bg-color,#ffffff)] text-[var(--color-on-surface,#1b1b1f)] shadow-xl dark:border-white/15"
        >
          <div className="flex items-center gap-2 border-b border-black/10 px-3 py-2 dark:border-white/10">
            <Search className="h-4 w-4 shrink-0 opacity-60" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('iconSearchPlaceholder')}
              className="w-full bg-transparent text-xs outline-none placeholder:opacity-50"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="rounded p-0.5 opacity-60 hover:opacity-100"
                aria-label={t('clearSearch')}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between border-b border-black/10 px-3 py-2 dark:border-white/10">
            <span className="text-[11px] opacity-65">{t('iconColor')}</span>
            <div className="flex items-center gap-1.5">
              {ICON_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setColor(preset)}
                  aria-label={t('pickColor', { color: preset })}
                  aria-pressed={color === preset}
                  className={`h-4 w-4 overflow-hidden rounded-full border transition ${
                    color === preset
                      ? 'scale-110 ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-zinc-900'
                      : 'border-black/20 dark:border-white/25'
                  }`}
                >
                  <span
                    className="block h-full w-full"
                    style={{ backgroundColor: preset, filter: previewFilter }}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-2">
            {loading ? (
              <div className="flex h-36 items-center justify-center gap-2 text-xs opacity-65">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{t('loadingIcons')}</span>
              </div>
            ) : visibleEntries.length === 0 ? (
              <div className="flex h-28 items-center justify-center text-xs opacity-60">
                {t('noIcons')}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-6 gap-1">
                  {visibleEntries.map(([name, Icon]) => (
                    <button
                      key={name}
                      type="button"
                      draggable
                      title={t('iconTitle', { name })}
                      onClick={(e) => handleInsertIcon(name, e)}
                      onDragStart={(e) => handleDragStart(name, e)}
                      className="flex h-10 w-full cursor-grab items-center justify-center rounded-md transition hover:bg-black/8 active:cursor-grabbing dark:hover:bg-white/10"
                      style={{ color }}
                    >
                      <Icon size={20} strokeWidth={1.75} style={{ filter: previewFilter }} />
                    </button>
                  ))}
                </div>
                {iconEntries.length > MAX_VISIBLE_ICONS && (
                  <p className="mt-2 text-center text-[11px] opacity-55">
                    {t('showingFirst', { max: MAX_VISIBLE_ICONS, total: iconEntries.length })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
