// scripts/demo.js
// End-to-end demo of the research pipeline with NO Discord access required.
// Reads fixtures, runs parse -> classify -> store into a scratch JSON file,
// then shows the HITL confirm/veto lookup against a couple of mock candidates.
//
//   node scripts/demo.js
//
import { readFileSync } from 'node:fs';
import { ingest } from '../discord/pipeline.js';
import { confirm } from '../hitl/confirm.js';
import { load } from '../utils/store.js';

const STORE = new URL('../data/demo-research-context.json', import.meta.url).pathname;
const fixtures = JSON.parse(
  readFileSync(new URL('../fixtures/sample-messages.json', import.meta.url), 'utf8'),
);

console.log(`\n=== Ingesting ${fixtures.length} sample messages ===`);
const { records, result } = ingest(fixtures, { storePath: STORE });
console.log(`added=${result.added} skipped=${result.skipped} total=${result.total}\n`);

for (const r of records) {
  const levels = [
    r.entry != null ? `entry ${r.entry}` : null,
    r.targets.length ? `targets ${r.targets.join('/')}` : null,
    r.stop != null ? `stop ${r.stop}` : null,
  ].filter(Boolean).join(', ') || '—';
  console.log(`[${r.ticker || '??'} ${r.direction}] conf=${r.parseConfidence}`);
  console.log(`  levels: ${levels}`);
  console.log(`  tags:   ${r.tags.join(', ')}`);
  console.log(`  raw:    ${r.rawText.slice(0, 70)}${r.rawText.length > 70 ? '…' : ''}\n`);
}

// Idempotency check: re-ingest the same messages, expect all skipped.
const second = ingest(fixtures, { storePath: STORE });
console.log(`Re-ingest (dedupe check): added=${second.result.added} skipped=${second.result.skipped}\n`);

// HITL confirm/veto against mock signal-engine candidates.
const now = Date.parse('2026-07-14T15:00:00Z');
const candidates = [
  { ticker: 'ES', direction: 'long' },   // supported (msg-1001) + conflicting (msg-1006) -> flag
  { ticker: 'NQ', direction: 'short' },  // supported (msg-1003) -> confirm
  { ticker: 'CL', direction: 'long' },   // nothing -> no-data
];
console.log('=== HITL confirm/veto lookups ===');
for (const c of candidates) {
  const { verdict, supporting, conflicting } = confirm(c, { now, storePath: STORE });
  console.log(`${c.ticker} ${c.direction}: ${verdict.toUpperCase()} `
    + `(support=${supporting.length}, conflict=${conflicting.length})`);
}
console.log(`\nStore now holds ${load(STORE).length} records at data/demo-research-context.json`);
