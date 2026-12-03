import { hc } from 'hono/client';
import { ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE } from '@shared/schemas';
import type { AppType } from '../../../src/routes/api';

function customFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has(ADMIN_CSRF_HEADER)) {
    headers.set(ADMIN_CSRF_HEADER, ADMIN_CSRF_VALUE);
  }
  return fetch(input, {
    ...init,
    credentials: 'include',
    headers,
  });
}

export const apiClient = hc<AppType>('/', {
  fetch: customFetch,
});

export const api = apiClient.api;
