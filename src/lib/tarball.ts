import { getSlicedStream, parseHttpRange } from './r2';

export interface TarballFile {
  name: string;
  size: number;
  mtime: number;
  read(
    offset: number,
    length: number
  ): Promise<
    | Uint8Array
    | {
        stream: ReadableStream<Uint8Array>;
        offset: number;
        length: number;
      }
  >;
}

interface TarballBlock {
  offset: number;
  length: number;
  read: TarballFile['read'];
}

function dirname(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function writeAscii(target: Uint8Array, start: number, length: number, value: string): void {
  const encoded = new TextEncoder().encode(value);
  const copyLen = Math.min(encoded.byteLength, length);
  target.set(encoded.subarray(0, copyLen), start);
}

function toOctal(num: number, width: number): string {
  const str = Math.max(0, Math.floor(num)).toString(8);
  return str.padStart(width - 1, '0').slice(-(width - 1)) + '\0';
}

function splitTarPath(fullName: string): { name: string; prefix: string } {
  const encoder = new TextEncoder();
  const clean = fullName.replace(/^\/+/, '');
  if (encoder.encode(clean).byteLength <= 100) {
    return { name: clean, prefix: '' };
  }
  const parts = clean.split('/');
  for (let i = parts.length - 1; i >= 1; i--) {
    const prefix = parts.slice(0, i).join('/');
    const name = parts.slice(i).join('/');
    if (encoder.encode(name).byteLength <= 100 && encoder.encode(prefix).byteLength <= 155) {
      return { name, prefix };
    }
  }
  // Fallback truncate if single filename exceeds 100 bytes
  return { name: clean.slice(-100), prefix: '' };
}

function createTarHeader(opts: {
  fileName: string;
  fileSize: number;
  mode?: number;
  mtime?: number;
  typeFlag?: '0' | '5';
}): Uint8Array {
  const header = new Uint8Array(512);
  const { name, prefix } = splitTarPath(opts.fileName);

  writeAscii(header, 0, 100, name);
  writeAscii(header, 100, 8, toOctal(opts.mode ?? 0o644, 8));
  writeAscii(header, 108, 8, toOctal(0, 8));
  writeAscii(header, 116, 8, toOctal(0, 8));
  writeAscii(header, 124, 12, toOctal(opts.fileSize, 12));
  writeAscii(header, 136, 12, toOctal(opts.mtime ?? Math.floor(Date.now() / 1000), 12));
  writeAscii(header, 148, 8, '        ');
  writeAscii(header, 156, 1, opts.typeFlag ?? '0');
  writeAscii(header, 257, 6, 'ustar\0');
  writeAscii(header, 263, 2, '00');
  if (prefix) {
    writeAscii(header, 345, 155, prefix);
  }

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i];
  writeAscii(header, 148, 8, toOctal(checksum, 7) + ' ');

  return header;
}

function createDirectoryTarHeader(dirPath: string): Uint8Array {
  const normalized = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
  return createTarHeader({
    fileName: normalized,
    fileSize: 0,
    mode: 0o755,
    typeFlag: '5',
  });
}

function createTarballLayout(files: TarballFile[]) {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  const blocks: TarballBlock[] = [];
  let offset = 0;
  const createdDirs = new Set<string>(['']);

  for (const file of sorted) {
    const parts = dirname(file.name).split('/').filter(Boolean);
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!createdDirs.has(acc)) {
        createdDirs.add(acc);
        const dirName = acc;
        blocks.push({
          offset,
          length: 512,
          read: async () => createDirectoryTarHeader(dirName),
        });
        offset += 512;
      }
    }

    blocks.push({
      offset,
      length: 512,
      read: async () =>
        createTarHeader({
          fileName: file.name,
          fileSize: file.size,
          mtime: file.mtime,
          typeFlag: '0',
        }),
    });
    offset += 512;

    if (file.size > 0) {
      const paddedSize = Math.ceil(file.size / 512) * 512;
      const paddingBytes = paddedSize - file.size;

      blocks.push({
        offset,
        length: file.size,
        read: file.read,
      });
      offset += file.size;

      if (paddingBytes > 0) {
        blocks.push({
          offset,
          length: paddingBytes,
          read: async () => new Uint8Array(paddingBytes),
        });
        offset += paddingBytes;
      }
    }
  }

  // Standard 1024-byte zero EOF trailer
  blocks.push({
    offset,
    length: 1024,
    read: async () => new Uint8Array(1024),
  });
  offset += 1024;

  return { blocks, size: offset };
}

export function createSeekableTarball(files: TarballFile[]) {
  const { blocks, size } = createTarballLayout(files);

  function getReader(rangeHeader?: string | null) {
    const parsed = parseHttpRange(size, rangeHeader);
    if (!parsed.valid) {
      return null;
    }

    const { start, end, hasRange } = parsed;
    let activeSubReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let cancelled = false;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (const block of blocks) {
            if (cancelled) return;
            const blockEnd = block.offset + block.length;
            if (blockEnd <= start) continue;
            if (block.offset >= end) break;

            const sliceStart = Math.max(0, start - block.offset);
            const sliceEnd = Math.min(block.length, end - block.offset);
            const sliceLength = sliceEnd - sliceStart;
            if (sliceLength <= 0) continue;

            const result = await block.read(sliceStart, sliceLength);
            if (result instanceof Uint8Array) {
              const out =
                result.byteLength === sliceLength && sliceStart === 0
                  ? result
                  : result.subarray(
                      result.byteLength === block.length ? sliceStart : 0,
                      (result.byteLength === block.length ? sliceStart : 0) + sliceLength
                    );
              controller.enqueue(out);
            } else {
              const skipInReturnedStream = Math.max(0, sliceStart - result.offset);
              const sliced = getSlicedStream(result.stream, skipInReturnedStream, sliceLength);
              const reader = sliced.getReader();
              activeSubReader = reader;
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (cancelled) return;
                if (value && value.byteLength > 0) {
                  controller.enqueue(value);
                }
              }
              activeSubReader = null;
            }
          }
          if (!cancelled) {
            controller.close();
          }
        } catch (err) {
          if (!cancelled) {
            controller.error(err);
          }
        }
      },
      async cancel(reason) {
        cancelled = true;
        if (activeSubReader) {
          await activeSubReader.cancel(reason).catch(() => {});
          activeSubReader = null;
        }
      },
    });

    return { start, end, hasRange, size, stream };
  }

  return { size, getReader };
}
