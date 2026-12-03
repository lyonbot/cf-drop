import { customAlphabet } from 'nanoid';

const slugAlphabet = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 8);
const idAlphabet = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 16);

export function createShortSlug(): string {
  return slugAlphabet();
}

export function createEntityId(): string {
  return idAlphabet();
}
