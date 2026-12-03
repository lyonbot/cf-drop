import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { DEFAULT_USER_ID, LoginRequestSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  getClientIp,
  recordLoginFailure,
  setSessionCookie,
  signSessionToken,
  verifyAdminPassword,
} from '../lib/auth';

export const authRoutes = new Hono<AppEnv>()
  .post('/auth/login', zValidator('json', LoginRequestSchema), async (c) => {
    const ip = getClientIp(c);
    const rate = checkLoginRateLimit(ip);
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSec ?? 60));
      return c.json({ error: 'Too many failed login attempts. Try again later.' }, 429);
    }

    const { password } = c.req.valid('json');
    const valid = await verifyAdminPassword(c.env, password);
    if (!valid) {
      recordLoginFailure(ip);
      return c.json({ error: 'Invalid password' }, 401);
    }

    clearLoginFailures(ip);
    const token = await signSessionToken(c.env, DEFAULT_USER_ID);
    setSessionCookie(c, token);
    return c.json({
      ok: true as const,
      userId: DEFAULT_USER_ID,
      token,
    });
  })
  .post('/auth/logout', (c) => {
    clearSessionCookie(c);
    return c.json({ ok: true as const });
  })
  .get('/auth/me', (c) => {
    const authenticated = c.get('isAdmin');
    return c.json({
      authenticated,
      userId: authenticated ? c.get('userId') : null,
      authMethod: c.get('authMethod'),
    });
  });
