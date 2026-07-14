// hitl/confirm.js
// Human-in-the-loop decision support. Given a candidate the signal engine
// produced, look up recent Discord research context for the same ticker and
// report whether that context CONFIRMS, CONFLICTS with, or is silent on the
// idea. This never executes or sizes anything — it returns evidence for the
// human approving the trade.

import { load } from '../utils/store.js';

const FRESHNESS_MS = 1000 * 60 * 60 * 24; // 24h default window

function ageMs(rec, now) {
  const t = Date.parse(rec.capturedAt || '');
  return Number.isNaN(t) ? Infinity : now - t;
}

/**
 * @param {{ticker:string, direction:'long'|'short'}} candidate
 * @param {{now?:number, windowMs?:number, storePath?:string}} [opts]
 * @returns {{verdict:'confirm'|'conflict'|'no-data', supporting:object[], conflicting:object[]}}
 */
export function confirm(candidate, opts = {}) {
  const now = opts.now ?? Date.parse('2026-07-14T00:00:00Z'); // caller passes real now in prod
  const windowMs = opts.windowMs ?? FRESHNESS_MS;
  const ticker = (candidate.ticker || '').toUpperCase();

  const relevant = load(opts.storePath).filter(
    (r) => (r.ticker || '').toUpperCase() === ticker
      && !r.tags?.includes('noise')
      && ageMs(r, now) <= windowMs,
  );

  const supporting = relevant.filter((r) => r.direction === candidate.direction);
  const conflicting = relevant.filter(
    (r) => r.direction && r.direction !== 'neutral' && r.direction !== candidate.direction,
  );

  let verdict = 'no-data';
  if (supporting.length && !conflicting.length) verdict = 'confirm';
  else if (conflicting.length && !supporting.length) verdict = 'conflict';
  else if (supporting.length && conflicting.length) verdict = 'conflict'; // mixed -> flag for human
  return { verdict, supporting, conflicting };
}
