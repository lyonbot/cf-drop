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
