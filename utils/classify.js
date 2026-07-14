// utils/classify.js
// Rules-based tagger. Turns a parsed record into the context tags the
// human-in-the-loop layer filters on: setup / catalyst / conviction /
// noise / watchlist, plus descriptive context tags. Kept as plain rules so
// it is auditable and deterministic; an LLM-assist pass can be layered on
// later without changing the record shape.

/**
 * @param {object} rec parsed record from utils/parse.js
 * @returns {object} rec augmented with `tags` (string[])
 */
export function classify(rec) {
  const tags = new Set();
  const t = (rec.rawText || '').toLowerCase();

  const hasLevels = rec.entry != null || rec.targets.length > 0 || rec.stop != null;
  const directional = rec.direction && rec.direction !== 'neutral';

  // setup: a directional idea with at least one concrete level.
  if (directional && hasLevels) tags.add('setup');

  // watchlist: being watched, or directional intent without firm levels yet.
  if (rec.conviction === 'watching' || /\bwatch(ing|list)?\b/.test(t)) {
    tags.add('watchlist');
  } else if (directional && !hasLevels) {
    tags.add('watchlist');
  }

  // catalyst / news-risk: scheduled event referenced.
  if (rec.catalyst) {
    tags.add('catalyst');
    tags.add('news-risk');
  }

  // conviction: an explicit sizing/conviction cue.
  if (rec.conviction && rec.conviction !== 'watching') tags.add('conviction');
  if (rec.conviction === 'high' || rec.conviction === 'full') {
    tags.add('high-conviction-trend');
  }

  // descriptive context tags used downstream for tagging trade candidates.
  if (rec.zone) tags.add('zone');
  if (/\brange\b|\bchop\b|\bconsolidat/.test(t)) tags.add('range-bound');
  if (/\btrend|breakout|momentum\b/.test(t)) tags.add('trend');

  // noise: nothing actionable surfaced.
  if (tags.size === 0) tags.add('noise');

  return { ...rec, tags: [...tags] };
}
