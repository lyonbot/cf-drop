import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  ADMIN_CSRF_HEADER,
  ADMIN_CSRF_VALUE,
  DEFAULT_USER_ID,
  SESSION_COOKIE_NAME,
} from '../../shared/schemas';
import type { AppEnv, Env } from '../env';

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const loginFailures = new Map<string, RateLimitBucket>();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const buf = new ArrayBuffer(binary.length);
    const out = new Uint8Array(buf);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function sha256Bytes(value: string): Promise<Uint8Array<ArrayBuffer>> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

type WorkersSubtle = SubtleCrypto & {
  timingSafeEqual?: (a: BufferSource, b: BufferSource) => boolean;
};

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  const subtle = crypto.subtle as WorkersSubtle;
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(hashA, hashB);
  }
  let diff = 0;
  for (let i = 0; i < hashA.length; i++) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

export async function verifyAdminPassword(env: Pick<Env, 'PASSWORD'>, candidate: string): Promise<boolean> {
  const expected = env.PASSWORD ?? '';
  if (!expected || !candidate) return false;
  return timingSafeEqualStrings(expected, candidate);
}

async function getSigningKey(secretSource: string): Promise<CryptoKey> {
  const keyMaterial = await sha256Bytes(`cf-drop-session-v1:${secretSource}`);
  return crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function resolveSecret(env: Pick<Env, 'PASSWORD' | 'SESSION_SECRET'>): string {
  return env.SESSION_SECRET || env.PASSWORD || '';
}

export interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
}

export async function signSessionToken(
  env: Pick<Env, 'PASSWORD' | 'SESSION_SECRET'>,
  userId = DEFAULT_USER_ID,
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<string> {
  const secret = resolveSecret(env);
  if (!secret) {
    throw new Error('PASSWORD or SESSION_SECRET is not configured');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: userId,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await getSigningKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  env: Pick<Env, 'PASSWORD' | 'SESSION_SECRET'>,
  token: string
): Promise<SessionPayload | null> {
  const secret = resolveSecret(env);
  if (!secret || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = fromBase64Url(sigB64);
  const payloadBytes = fromBase64Url(payloadB64);
  if (!sigBytes || !payloadBytes) return null;

  const key = await getSigningKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    new TextEncoder().encode(payloadB64)
  );
  if (!valid) return null;

  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as SessionPayload;
    if (!payload?.sub || typeof payload.exp !== 'number') return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function signScopedToken(
  env: Pick<Env, 'PASSWORD' | 'SESSION_SECRET'>,
  scope: string,
  ttlSeconds = 3600
): Promise<string> {
  const secret = resolveSecret(env) || 'ephemeral-anon-secret';
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify({ scope, exp })));
  const key = await getSigningKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return `${body}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifyScopedToken(
  env: Pick<Env, 'PASSWORD' | 'SESSION_SECRET'>,
  token: string,
  expectedScope: string
): Promise<boolean> {
  const secret = resolveSecret(env) || 'ephemeral-anon-secret';
  const [body, sigB64] = token.split('.');
  if (!body || !sigB64) return false;
  const sigBytes = fromBase64Url(sigB64);
  const bodyBytes = fromBase64Url(body);
  if (!sigBytes || !bodyBytes) return false;
  const key = await getSigningKey(secret);
  const ok = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(body));
  if (!ok) return false;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as { scope: string; exp: number };
    return parsed.scope === expectedScope && parsed.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export async function hashPassword(raw: string): Promise<string> {
  return toHex(await sha256Bytes(`cf-drop-pw:${raw}`));
}

export function getClientIp(c: Context): string {
  return (
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local'
  );
}

export function checkLoginRateLimit(ip: string, now = Date.now()): { allowed: boolean; retryAfterSec?: number } {
  const bucket = loginFailures.get(ip);
  if (!bucket) return { allowed: true };
  if (now >= bucket.resetAt) {
    loginFailures.delete(ip);
    return { allowed: true };
  }
  if (bucket.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip: string, now = Date.now()): void {
  const existing = loginFailures.get(ip);
  if (!existing || now >= existing.resetAt) {
    loginFailures.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

export function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

export function resetAllLoginRateLimits(): void {
  loginFailures.clear();
}

export function isHttpsRequest(c: Context): boolean {
  const proto = c.req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim().toLowerCase() === 'https';
  return new URL(c.req.url).protocol === 'https:';
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    path: '/api',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    path: '/api',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
  });
}

export async function resolveAuthState(c: Context<AppEnv>): Promise<{
  isAdmin: boolean;
  userId: string;
  authMethod: 'cookie' | 'bearer' | 'password' | null;
}> {
  const authHeader = c.req.header('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const credential = authHeader.slice(7).trim();
    if (credential) {
      const payload = await verifySessionToken(c.env, credential);
      if (payload) {
        return { isAdmin: true, userId: payload.sub, authMethod: 'bearer' };
      }
      if (await verifyAdminPassword(c.env, credential)) {
        return { isAdmin: true, userId: DEFAULT_USER_ID, authMethod: 'bearer' };
      }
    }
  }

  const xPassword = c.req.header('x-password');
  if (xPassword && (await verifyAdminPassword(c.env, xPassword))) {
    return { isAdmin: true, userId: DEFAULT_USER_ID, authMethod: 'password' };
  }

  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  if (cookieToken) {
    const payload = await verifySessionToken(c.env, cookieToken);
    if (payload) {
      return { isAdmin: true, userId: payload.sub, authMethod: 'cookie' };
    }
  }

  return { isAdmin: false, userId: '', authMethod: null };
}

export const attachAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const state = await resolveAuthState(c);
  c.set('isAdmin', state.isAdmin);
  c.set('userId', state.userId);
  c.set('authMethod', state.authMethod);
  await next();
};

export function validateCookieRequestIsolation(c: Context): { ok: boolean; reason?: string } {
  const xrw = c.req.header(ADMIN_CSRF_HEADER);
  if (xrw !== ADMIN_CSRF_VALUE) {
    return { ok: false, reason: 'Missing required X-Requested-With header' };
  }

  const reqOrigin = new URL(c.req.url).origin;
  const origin = c.req.header('origin');
  if (origin !== undefined) {
    if (origin === 'null' || origin !== reqOrigin) {
      return { ok: false, reason: 'Cross-origin or sandboxed origin rejected' };
    }
  }

  const secFetchSite = c.req.header('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, reason: 'Cross-site request rejected' };
  }

  const referer = c.req.header('referer');
  if (referer) {
    try {
      const refUrl = new URL(referer);
      if (refUrl.origin !== reqOrigin || refUrl.pathname.startsWith('/f/')) {
        return { ok: false, reason: 'Referer from hosted content path rejected' };
      }
    } catch {
      return { ok: false, reason: 'Invalid Referer header' };
    }
  }

  return { ok: true };
}

export const adminGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('isAdmin')) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  if (c.get('authMethod') === 'cookie') {
    const isolation = validateCookieRequestIsolation(c);
    if (!isolation.ok) {
      return c.json({ error: isolation.reason || 'Forbidden' }, 403);
    }
  }

  await next();
};
