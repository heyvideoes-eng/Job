import { createHash } from 'crypto';

/**
 * Generate a dedup hash from job title + company + location.
 * Normalizes by lowercasing and stripping extra whitespace.
 */
export function generateDedupHash(title: string, company: string, location: string): string {
  const normalized = [title, company, location]
    .map((s) => s.toLowerCase().trim().replace(/\s+/g, ' '))
    .join('|');
  return createHash('sha256').update(normalized).digest('hex');
}

/**
 * Generate a unique ID
 */
export function generateId(): string {
  return crypto.randomUUID();
}
