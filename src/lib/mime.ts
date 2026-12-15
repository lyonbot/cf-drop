import mime from 'mime/lite';

export function detectMimeType(filePath: string, fallback = 'application/octet-stream'): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return 'text/markdown; charset=utf-8';
  }
  if (lower.endsWith('.txt') || lower.endsWith('.log') || lower.endsWith('.jsonl')) {
    return 'text/plain; charset=utf-8';
  }
  if (lower.endsWith('.excalidraw')) {
    return 'application/json; charset=utf-8';
  }
  if (lower.endsWith('.drawio')) {
    return 'application/xml; charset=utf-8';
  }
  const detected = mime.getType(filePath);
  if (!detected) return fallback;
  if (
    detected.startsWith('text/') ||
    detected === 'application/javascript' ||
    detected === 'application/json' ||
    detected === 'application/xml' ||
    detected === 'image/svg+xml'
  ) {
    return detected.includes('charset=') ? detected : `${detected}; charset=utf-8`;
  }
  return detected;
}

export function isSandboxMime(contentType: string): boolean {
  const base = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    base === 'text/html' ||
    base === 'application/xhtml+xml' ||
    base === 'image/svg+xml' ||
    base === 'application/xml' ||
    base === 'text/xml'
  );
}

export function isMarkdownPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown');
}

export function getDiagramKind(filePath: string): 'excalidraw' | 'drawio' | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.excalidraw')) return 'excalidraw';
  if (lower.endsWith('.drawio')) return 'drawio';
  return null;
}

export function isBrowserUserAgent(ua: string | undefined | null): boolean {
  if (!ua) return false;
  const lower = ua.toLowerCase();
  if (
    lower.includes('curl/') ||
    lower.includes('wget/') ||
    lower.includes('httpie/') ||
    lower.includes('python-requests') ||
    lower.includes('undici') ||
    lower.includes('node-fetch') ||
    lower.includes('go-http-client') ||
    lower.includes('libwww-perl') ||
    lower.includes('powershell')
  ) {
    return false;
  }
  return (
    lower.includes('mozilla/') ||
    lower.includes('chrome/') ||
    lower.includes('safari/') ||
    lower.includes('firefox/') ||
    lower.includes('edg/') ||
    lower.includes('opera/')
  );
}

function startsWithBytes(bytes: Uint8Array, prefix: number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
}

function startsWithAscii(bytes: Uint8Array, text: string, offset = 0): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function isLikelyPlainText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  // Inspect up to 64 KiB, trimming any incomplete trailing UTF-8 sequence.
  let end = Math.min(bytes.length, 65536);
  if (end < bytes.length) {
    while (end > 0 && (bytes[end - 1] & 0xc0) === 0x80) {
      end--;
    }
    if (end > 0 && (bytes[end - 1] & 0x80) !== 0) {
      end--;
    }
  }
  const sample = end === bytes.length ? bytes : bytes.subarray(0, end);
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x1b) {
      return false;
    }
    if (b === 0x7f) return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
    return true;
  } catch {
    return false;
  }
}

export function detectExtensionFromBytes(bytes: Uint8Array): { ext: string; isText: boolean } {
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: '.png', isText: false };
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { ext: '.jpg', isText: false };
  }
  if (startsWithAscii(bytes, 'GIF87a') || startsWithAscii(bytes, 'GIF89a')) {
    return { ext: '.gif', isText: false };
  }
  if (startsWithAscii(bytes, 'RIFF') && startsWithAscii(bytes, 'WEBP', 8)) {
    return { ext: '.webp', isText: false };
  }
  if (startsWithAscii(bytes, 'BM')) {
    return { ext: '.bmp', isText: false };
  }
  if (startsWithAscii(bytes, '%PDF-')) {
    return { ext: '.pdf', isText: false };
  }
  if (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06])
  ) {
    return { ext: '.zip', isText: false };
  }
  if (startsWithBytes(bytes, [0x1f, 0x8b, 0x08])) {
    return { ext: '.gz', isText: false };
  }
  if (startsWithAscii(bytes, 'ustar', 257)) {
    return { ext: '.tar', isText: false };
  }
  if (startsWithBytes(bytes, [0x28, 0xb5, 0x2f, 0xfd])) {
    return { ext: '.zst', isText: false };
  }
  if (startsWithBytes(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { ext: '.7z', isText: false };
  }
  if (startsWithBytes(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    return { ext: '.rar', isText: false };
  }
  if (startsWithAscii(bytes, 'ftyp', 4)) {
    return { ext: '.mp4', isText: false };
  }
  if (startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { ext: '.webm', isText: false };
  }
  if (startsWithAscii(bytes, 'RIFF') && startsWithAscii(bytes, 'WAVE', 8)) {
    return { ext: '.wav', isText: false };
  }
  if (startsWithAscii(bytes, 'OggS')) {
    return { ext: '.ogg', isText: false };
  }
  if (startsWithAscii(bytes, 'fLaC')) {
    return { ext: '.flac', isText: false };
  }
  if (
    startsWithAscii(bytes, 'ID3') ||
    startsWithBytes(bytes, [0xff, 0xfb]) ||
    startsWithBytes(bytes, [0xff, 0xf3]) ||
    startsWithBytes(bytes, [0xff, 0xf2])
  ) {
    return { ext: '.mp3', isText: false };
  }
  if (startsWithBytes(bytes, [0x00, 0x61, 0x73, 0x6d])) {
    return { ext: '.wasm', isText: false };
  }
  if (startsWithAscii(bytes, 'SQLite format 3\0')) {
    return { ext: '.sqlite', isText: false };
  }

  if (isLikelyPlainText(bytes)) {
    return { ext: '.md', isText: true };
  }
  return { ext: '.bin', isText: false };
}
