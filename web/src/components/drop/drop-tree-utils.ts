import type { EditorType } from '@shared/schemas';
import { t } from '@/i18n/messages/drop';

export interface DropFileItem {
  id: string;
  kind: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  activeLiveId: string | null;
  activeLiveEditor: string | null;
}

export interface DropRecordItem {
  id: string;
  slug: string;
  note: string;
  totalSize: number;
  isPublic: boolean;
  isAnon: boolean;
  createdAt: number;
  updatedAt: number;
  files: DropFileItem[];
}

export type FileTreeNode =
  | {
      type: 'dir';
      name: string;
      path: string;
      children: FileTreeNode[];
      fileCount: number;
      totalBytes: number;
    }
  | {
      type: 'file';
      name: string;
      path: string;
      file: DropFileItem;
    };

export type PreviewKind =
  | 'markdown'
  | 'html'
  | 'image'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'text'
  | 'excalidraw'
  | 'drawio'
  | 'binary';

const DIAGRAM_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'log',
  'csv',
  'tsv',
  'json',
  'jsonc',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'mts',
  'tsx',
  'css',
  'scss',
  'less',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'env',
  'sh',
  'bash',
  'zsh',
  'py',
  'go',
  'rs',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'sql',
  'graphql',
  'dockerfile',
  'makefile',
]);

export function getExtension(path: string): string {
  const base = path.split('/').pop() || '';
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return base.toLowerCase();
  return base.slice(idx + 1).toLowerCase();
}

export function encodeDropFilePath(relativePath: string): string {
  return relativePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function inferEditorType(path: string): EditorType | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return 'markdown';
  }
  if (lower.endsWith('.excalidraw')) return 'excalidraw';
  if (lower.endsWith('.drawio') || lower.endsWith('.xml')) return 'drawio';
  return null;
}

const EDITABLE_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Editor used by the admin "编辑" action: whiteboard/diagram files open their own editor,
 * every other small text-like file opens in the code/Markdown editor. Null = not editable.
 */
export function inferQuickEditType(file: DropFileItem): EditorType | null {
  const lower = file.relativePath.toLowerCase();
  if (lower.endsWith('.excalidraw')) return 'excalidraw';
  if (lower.endsWith('.drawio')) return 'drawio';
  if (file.sizeBytes > EDITABLE_TEXT_MAX_BYTES) return null;
  const kind = classifyFilePreview(file);
  return kind === 'markdown' || kind === 'text' || kind === 'html' ? 'markdown' : null;
}

export function classifyFilePreview(file: DropFileItem): PreviewKind {
  const ext = getExtension(file.relativePath);
  const mime = (file.mimeType || '').toLowerCase();

  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm' || ext === 'svg' || mime === 'text/html' || mime === 'image/svg+xml') {
    return 'html';
  }
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico'].includes(ext)) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) return 'audio';

  if (ext === 'excalidraw') return file.sizeBytes <= DIAGRAM_PREVIEW_MAX_BYTES ? 'excalidraw' : 'binary';
  if (ext === 'drawio') return file.sizeBytes <= DIAGRAM_PREVIEW_MAX_BYTES ? 'drawio' : 'binary';

  const maxInlineTextBytes = 2 * 1024 * 1024;
  if (
    file.sizeBytes <= maxInlineTextBytes &&
    (mime.startsWith('text/') ||
      mime === 'application/json' ||
      mime === 'application/javascript' ||
      mime === 'application/xml' ||
      TEXT_EXTENSIONS.has(ext))
  ) {
    return 'text';
  }

  return 'binary';
}

export function pickDefaultDropFile(files: DropFileItem[]): DropFileItem | null {
  if (files.length === 0) return null;
  const indexHtml = files.find((f) => f.relativePath === 'index.html');
  if (indexHtml) return indexHtml;
  const readme = files.find(
    (f) => f.relativePath === 'readme.md' || f.relativePath === 'README.md'
  );
  if (readme) return readme;
  const rootMarkdown = files.find(
    (f) => !f.relativePath.includes('/') && /\.(md|markdown)$/i.test(f.relativePath)
  );
  if (rootMarkdown) return rootMarkdown;
  return files[0] ?? null;
}

export function getRecordDisplayInfo(record: DropRecordItem) {
  const files = record.files;
  const firstFile = pickDefaultDropFile(files);
  const isStaticSite = files.some((f) => f.relativePath === 'index.html');
  const liveFile = files.find((f) => Boolean(f.activeLiveId)) ?? null;

  let title = record.slug;
  if (files.length === 1 && firstFile) {
    title = firstFile.relativePath.split('/').pop() || firstFile.relativePath;
  } else if (files.length > 1 && firstFile) {
    const topFolder = firstFile.relativePath.includes('/')
      ? firstFile.relativePath.split('/')[0]
      : null;
    const sameTopFolder =
      topFolder !== null && files.every((f) => f.relativePath.startsWith(`${topFolder}/`));
    if (isStaticSite) {
      title = sameTopFolder ? t('siteSuffix', { folder: topFolder }) : t('staticSite');
    } else if (sameTopFolder) {
      title = `${topFolder}/`;
    } else {
      title = firstFile.relativePath.split('/').pop() || firstFile.relativePath;
    }
  }

  return {
    title,
    firstFile,
    isStaticSite,
    liveFile,
  };
}

interface MutableDir {
  name: string;
  path: string;
  dirs: Map<string, MutableDir>;
  files: Array<{ name: string; path: string; file: DropFileItem }>;
}

export function buildFileTree(files: DropFileItem[]): FileTreeNode[] {
  const root: MutableDir = { name: '', path: '', dirs: new Map(), files: [] };

  for (const file of files) {
    const parts = file.relativePath.split('/').filter(Boolean);
    if (parts.length === 0) continue;
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const nextPath = cur.path ? `${cur.path}/${seg}` : seg;
      let nextDir = cur.dirs.get(seg);
      if (!nextDir) {
        nextDir = { name: seg, path: nextPath, dirs: new Map(), files: [] };
        cur.dirs.set(seg, nextDir);
      }
      cur = nextDir;
    }
    const base = parts[parts.length - 1];
    cur.files.push({ name: base, path: file.relativePath, file });
  }

  function finalize(dir: MutableDir): { nodes: FileTreeNode[]; fileCount: number; totalBytes: number } {
    const dirNodes: FileTreeNode[] = [];
    let totalCount = 0;
    let totalBytes = 0;

    const sortedDirs = Array.from(dir.dirs.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const sub of sortedDirs) {
      const res = finalize(sub);
      totalCount += res.fileCount;
      totalBytes += res.totalBytes;
      dirNodes.push({
        type: 'dir',
        name: sub.name,
        path: sub.path,
        children: res.nodes,
        fileCount: res.fileCount,
        totalBytes: res.totalBytes,
      });
    }

    const sortedFiles = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
    const fileNodes: FileTreeNode[] = sortedFiles.map((f) => {
      totalCount += 1;
      totalBytes += f.file.sizeBytes;
      return {
        type: 'file',
        name: f.name,
        path: f.path,
        file: f.file,
      };
    });

    return {
      nodes: [...dirNodes, ...fileNodes],
      fileCount: totalCount,
      totalBytes,
    };
  }

  return finalize(root).nodes;
}
