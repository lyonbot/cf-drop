/**
 * Strict path normalization and traversal defense for relative_path & URL segments.
 */
export function normalizeRelativePath(input: string): string {
  if (!input || typeof input !== 'string') {
    throw new Error('Path must be a non-empty string');
  }
  if (/[\x00-\x1f\x7f]/.test(input)) {
    throw new Error('Path contains invalid control characters');
  }

  let decoded = input;
  if (/%/i.test(input)) {
    try {
      decoded = decodeURIComponent(input);
    } catch {
      throw new Error('Path contains malformed percent-encoding');
    }
    if (/[\x00-\x1f\x7f]/.test(decoded)) {
      throw new Error('Decoded path contains invalid control characters');
    }
  }

  const unified = decoded.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!unified) {
    throw new Error('Path cannot be empty');
  }

  const segments = unified.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Invalid path segment: "${seg}"`);
    }
  }

  return segments.join('/');
}

export function hasRawTraversalAttempt(rawPath: string): boolean {
  if (/[\x00-\x1f\x7f\\]/.test(rawPath)) return true;
  const lowered = rawPath.toLowerCase();
  if (lowered.includes('%2e') || lowered.includes('%5c') || lowered.includes('%00')) {
    return true;
  }
  return rawPath.split('/').some((seg) => seg === '..' || seg === '.');
}

export function sanitizePipeName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);
  return cleaned || 'pipe';
}
