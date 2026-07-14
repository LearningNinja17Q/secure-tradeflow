// utils/store.js
// Local JSON store for research-context records. This is the file the rest of
// Trading OS reads from — deliberately a plain JSON array on disk so any
// process (the signal engine, a dashboard, a review script) can consume it
// without a database. Appends are idempotent: a record is deduped by its
// Discord message id (falling back to a hash of author+text) so the poller can
// re-read the same visible messages without creating duplicates.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

const DEFAULT_PATH = process.env.RESEARCH_STORE_PATH
  || new URL('../data/research-context.json', import.meta.url).pathname;

function dedupeKey(rec) {
  if (rec.id) return `id:${rec.id}`;
  const h = createHash('sha1').update(`${rec.author || ''}|${rec.rawText || ''}`).digest('hex');
  return `hash:${h}`;
}

export function load(path = DEFAULT_PATH) {
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist(records, path) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(records, null, 2) + '\n', 'utf8');
}

/**
 * Append records, skipping any whose dedupe key already exists.
 * @returns {{added:number, skipped:number, total:number}}
 */
export function append(records, path = DEFAULT_PATH) {
  const existing = load(path);
  const seen = new Set(existing.map(dedupeKey));
  let added = 0, skipped = 0;
  for (const rec of records) {
    const key = dedupeKey(rec);
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    existing.push(rec);
    added++;
  }
  if (added) persist(existing, path);
  return { added, skipped, total: existing.length };
}

export const storePath = DEFAULT_PATH;
