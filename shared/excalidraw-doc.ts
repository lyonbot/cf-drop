/**
 * `.excalidraw` file <-> Yjs room state. Shared by the Worker (LiveRoomDO seeds/serializes the
 * room) and the web client (preview). Elements live in `Y.Map('elements')` keyed by element id,
 * files (images) in `Y.Map('files')` keyed by file id.
 */

export const EXCALIDRAW_ELEMENTS_KEY = 'elements';
export const EXCALIDRAW_FILES_KEY = 'files';

/** Per-image cap: files are embedded as data URLs in Yjs updates (DO SQLite row limit is 2MB). */
export const EXCALIDRAW_MAX_FILE_BYTES = 1024 * 1024;

export interface ExcalidrawElementLike {
  id: string;
  version?: number;
  versionNonce?: number;
  index?: string | null;
  isDeleted?: boolean;
  [key: string]: unknown;
}

export interface ExcalidrawFileLike {
  id: string;
  dataURL: string;
  [key: string]: unknown;
}

export interface ParsedExcalidrawFile {
  elements: ExcalidrawElementLike[];
  files: Record<string, ExcalidrawFileLike>;
}

export function parseExcalidrawFile(text: string): ParsedExcalidrawFile {
  const empty: ParsedExcalidrawFile = { elements: [], files: {} };
  if (!text.trim()) return empty;
  try {
    const json = JSON.parse(text) as { elements?: unknown; files?: unknown };
    const elements = Array.isArray(json.elements)
      ? (json.elements as ExcalidrawElementLike[]).filter(
          (el) => el && typeof el === 'object' && typeof el.id === 'string'
        )
      : [];
    const files =
      json.files && typeof json.files === 'object'
        ? (json.files as Record<string, ExcalidrawFileLike>)
        : {};
    return { elements, files };
  } catch {
    return empty;
  }
}

/** Z-order: fractional `index` when present, otherwise the original order. */
export function sortElementsByIndex<T extends ExcalidrawElementLike>(elements: T[]): T[] {
  return elements
    .map((el, i) => ({ el, i }))
    .sort((a, b) => {
      const ai = a.el.index ?? null;
      const bi = b.el.index ?? null;
      if (ai !== null && bi !== null && ai !== bi) return ai < bi ? -1 : 1;
      return a.i - b.i;
    })
    .map(({ el }) => el);
}

export function serializeExcalidrawFile(
  elements: ExcalidrawElementLike[],
  files: Record<string, ExcalidrawFileLike>
): string {
  const visible = sortElementsByIndex(elements.filter((el) => !el.isDeleted));
  const usedFileIds = new Set(
    visible.map((el) => el.fileId).filter((id): id is string => typeof id === 'string')
  );
  const usedFiles: Record<string, ExcalidrawFileLike> = {};
  for (const id of usedFileIds) {
    if (files[id]) usedFiles[id] = files[id];
  }
  return JSON.stringify(
    { type: 'excalidraw', version: 2, source: 'cf-drop', elements: visible, appState: {}, files: usedFiles },
    null,
    2
  );
}
