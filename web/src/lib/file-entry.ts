export interface StagedFileItem {
  file: File;
  relativePath: string;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function fromFileList(list: FileList | File[]): StagedFileItem[] {
  const arr = Array.from(list);
  return arr.map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return {
      file,
      relativePath: normalizePath(rel && rel.length > 0 ? rel : file.name),
    };
  });
}

function getFileFromEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readAllDirectoryEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = dir.createReader();
    const collected: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (entries) => {
          if (entries.length === 0) {
            resolve(collected);
          } else {
            collected.push(...entries);
            readBatch();
          }
        },
        (err) => reject(err)
      );
    };
    readBatch();
  });
}

async function traverseEntry(
  entry: FileSystemEntry,
  prefix: string,
  out: StagedFileItem[]
): Promise<void> {
  if (entry.isFile) {
    const file = await getFileFromEntry(entry as FileSystemFileEntry);
    out.push({
      file,
      relativePath: normalizePath(`${prefix}${entry.name}`),
    });
    return;
  }
  if (entry.isDirectory) {
    const dir = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dir);
    const nextPrefix = `${prefix}${dir.name}/`;
    for (const child of children) {
      await traverseEntry(child, nextPrefix, out);
    }
  }
}

export async function getFilesFromDataTransfer(
  dataTransfer: DataTransfer | null | undefined
): Promise<StagedFileItem[]> {
  if (!dataTransfer) return [];

  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => ({
      item,
      entry: typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null,
    }));

  if (entries.some((e) => e.entry !== null)) {
    const out: StagedFileItem[] = [];
    for (const { item, entry } of entries) {
      if (entry) {
        await traverseEntry(entry, '', out);
      } else if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) out.push({ file: f, relativePath: normalizePath(f.name) });
      }
    }
    return out;
  }

  return fromFileList(dataTransfer.files);
}
