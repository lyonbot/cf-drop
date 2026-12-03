import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  recordLoginFailure,
  resetAllLoginRateLimits,
  signSessionToken,
  timingSafeEqualStrings,
  validateCookieRequestIsolation,
  verifyAdminPassword,
  verifySessionToken,
} from '../src/lib/auth';
import { hasRawTraversalAttempt, normalizeRelativePath } from '../src/lib/path';

describe('Phase 1: Auth, Security Isolation & Path Normalization', () => {
  beforeEach(() => {
    resetAllLoginRateLimits();
  });

  it('compares passwords in constant time and rejects empty passwords', async () => {
    expect(await timingSafeEqualStrings('secret123', 'secret123')).toBe(true);
    expect(await timingSafeEqualStrings('secret123', 'secret124')).toBe(false);
    expect(await verifyAdminPassword({ PASSWORD: '' }, '')).toBe(false);
    expect(await verifyAdminPassword({ PASSWORD: 'abc' }, '')).toBe(false);
    expect(await verifyAdminPassword({ PASSWORD: 'abc' }, 'abc')).toBe(true);
  });

  it('signs and verifies HMAC-SHA256 stateless tokens and rejects tampered/expired tokens', async () => {
    const env = { PASSWORD: 'super-secret-password' };
    const token = await signSessionToken(env, 'admin', 60);
    const verified = await verifySessionToken(env, token);
    expect(verified?.sub).toBe('admin');

    const [body, sig] = token.split('.');
    const tampered = `${body}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    expect(await verifySessionToken(env, tampered)).toBeNull();

    const expired = await signSessionToken(env, 'admin', -10);
    expect(await verifySessionToken(env, expired)).toBeNull();
  });

  it('enforces per-IP login rate limit and clears on success', () => {
    const ip = '203.0.113.10';
    for (let i = 0; i < 10; i++) {
      expect(checkLoginRateLimit(ip, 1000).allowed).toBe(true);
      recordLoginFailure(ip, 1000);
    }
    const blocked = checkLoginRateLimit(ip, 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    clearLoginFailures(ip);
    expect(checkLoginRateLimit(ip, 2000).allowed).toBe(true);
  });

  it('validates /api/admin/* cookie isolation headers strictly', async () => {
    const app = new Hono();
    app.post('/test', (c) => {
      const check = validateCookieRequestIsolation(c);
      return c.json(check, check.ok ? 200 : 403);
    });

    // Missing X-Requested-With
    let res = await app.request('http://localhost:8787/test', { method: 'POST' });
    expect(res.status).toBe(403);

    // Sandbox Origin: null
    res = await app.request('http://localhost:8787/test', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'cf-drop',
        Origin: 'null',
      },
    });
    expect(res.status).toBe(403);

    // Referer from hosted static site /f/:id/*
    res = await app.request('http://localhost:8787/test', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'cf-drop',
        Origin: 'http://localhost:8787',
        Referer: 'http://localhost:8787/f/abc/evil.html',
      },
    });
    expect(res.status).toBe(403);

    // Valid same-origin admin call
    res = await app.request('http://localhost:8787/test', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'cf-drop',
        Origin: 'http://localhost:8787',
        Referer: 'http://localhost:8787/admin/settings',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    expect(res.status).toBe(200);
  });

  it('normalizes relative paths and blocks traversal attempts', () => {
    expect(normalizeRelativePath('/assets\\app.js')).toBe('assets/app.js');
    expect(() => normalizeRelativePath('../secret.txt')).toThrow();
    expect(() => normalizeRelativePath('a/../../b')).toThrow();
    expect(() => normalizeRelativePath('%2e%2e/secret')).toThrow();
    expect(() => normalizeRelativePath('bad\x00name')).toThrow();

    expect(hasRawTraversalAttempt('/f/slug/../etc/passwd')).toBe(true);
    expect(hasRawTraversalAttempt('/f/slug/%2e%2e/etc/passwd')).toBe(true);
    expect(hasRawTraversalAttempt('/f/slug/assets/app.js')).toBe(false);
  });
});
