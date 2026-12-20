import type { D1Database } from '@cloudflare/workers-types';
import { Kysely } from 'kysely';
import { D1Dialect } from 'kysely-d1';
import type { Database } from './types';

type DialectDb = ConstructorParameters<typeof D1Dialect>[0]['database'];

export function createDb(d1: D1Database): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new D1Dialect({ database: d1 as unknown as DialectDb }),
  });
}

export type AppDb = Kysely<Database>;

// Cloudflare D1 enforces a hard limit of 100 bound parameters per SQL statement.
// Keep IN (...) chunks at <= 80 so fixed WHERE / SET parameters always fit safely.
export const D1_MAX_IN_PARAMS = 80;

export function chunkArray<T>(items: readonly T[], chunkSize = D1_MAX_IN_PARAMS): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function queryInChunks<TItem, TResult>(
  items: readonly TItem[],
  run: (chunk: TItem[]) => Promise<TResult[]>,
  chunkSize = D1_MAX_IN_PARAMS
): Promise<TResult[]> {
  const unique = Array.from(new Set(items));
  if (unique.length === 0) return [];
  const chunks = chunkArray(unique, chunkSize);
  if (chunks.length === 1) {
    return run(chunks[0]);
  }
  const pages = await Promise.all(chunks.map((chunk) => run(chunk)));
  return pages.flat();
}

export async function executeInChunks<TItem>(
  items: readonly TItem[],
  run: (chunk: TItem[]) => Promise<void>,
  chunkSize = D1_MAX_IN_PARAMS
): Promise<void> {
  const unique = Array.from(new Set(items));
  for (const chunk of chunkArray(unique, chunkSize)) {
    await run(chunk);
  }
}
