// utils/parse.js
// Best-effort extraction of a structured trade-research record from a free-form
// Discord message. Trading-room text is messy, so this never throws and never
// discards the original: rawText is always retained and low-confidence parses
// are flagged (parseConfidence) for human review rather than dropped.

const DIRECTION_WORDS = {
  long: 'long', buy: 'long', bull: 'long', bullish: 'long', bid: 'long',
  short: 'short', sell: 'short', bear: 'short', bearish: 'short',
};

// Scheduled-catalyst keywords that mark news risk around an idea.
const CATALYST_WORDS = [
  'cpi', 'fomc', 'nfp', 'ppi', 'pce', 'jobless', 'payroll', 'earnings',
  'fed', 'powell', 'rate decision', 'gdp', 'jackson hole', 'opex',
];

const CONVICTION_WORDS = {
  'high conviction': 'high', 'high-conviction': 'high', 'full size': 'full',
  'full-size': 'full', 'starter': 'starter', 'scalp': 'scalp',
  'watching': 'watching', 'watchlist': 'watching', 'lotto': 'speculative',
  'runner': 'runner',
};

const num = (s) => Number(String(s).replace(/[, ]/g, ''));

// Pull the first plausible ticker: $AAPL, /ES, ES, BTC, es futures, etc.
function extractTicker(text) {
  const dollar = text.match(/\$([A-Za-z]{1,6})\b/);
  if (dollar) return dollar[1].toUpperCase();
  const slash = text.match(/\/([A-Za-z]{1,4})\b/);
  if (slash) return slash[1].toUpperCase();
  // Bare uppercase symbol near the start (common in "ES long ..." posts).
  const bare = text.match(/\b([A-Z]{1,5})\b/);
  if (bare && !['A', 'I', 'THE', 'FOMC', 'CPI', 'NFP'].includes(bare[1])) {
    return bare[1].toUpperCase();
  }
  return null;
}

function extractDirection(text) {
  const t = text.toLowerCase();
  for (const [word, dir] of Object.entries(DIRECTION_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(t)) return dir;
  }
  return 'neutral';
}

// entry: "entry X", "@ X", "long X", "add X", or "long at X".
// The trailing (?!\s*:) guard rejects clock times like "8:30" so a catalyst
// note ("CPI at 8:30 ET") isn't misread as an entry price.
function extractEntry(text) {
  const m =
    text.match(/\b(?:entry|enter|@|at|long|short|add)\s*:?\s*(\d[\d,]*\.?\d*)(?!\s*:)/i);
  return m ? num(m[1]) : null;
}

// targets: "target(s) X", "tp X", "T1 X / T2 Y", or "X / Y" price ladders
function extractTargets(text) {
  const targets = [];
  const labelled = text.matchAll(/\b(?:target|targets|tp|t\d)\s*:?\s*([\d,. /]+)/gi);
  for (const m of labelled) {
    for (const p of m[1].split(/[/,\s]+/)) {
      const n = num(p);
      if (n && !targets.includes(n)) targets.push(n);
    }
  }
  return targets;
}

function extractStop(text) {
  const m = text.match(/\b(?:stop|sl|stop-?loss|invalidation|invalid)\s*:?\s*(\d[\d,]*\.?\d*)/i);
  return m ? num(m[1]) : null;
}

// zone: "demand/supply X-Y" or an explicit "zone ..." phrase
function extractZone(text) {
  const range = text.match(/\b(demand|supply|institutional|order block|ob|fvg)\b[^.\n]*?(\d[\d,]*\.?\d*)\s*[-to]+\s*(\d[\d,]*\.?\d*)/i);
  if (range) return range[0].trim();
  const named = text.match(/\bzone\b[^.\n]*/i);
  return named ? named[0].trim() : null;
}

function extractCatalyst(text) {
  const t = text.toLowerCase();
  const hit = CATALYST_WORDS.find((w) => t.includes(w));
  if (!hit) return null;
  const around = text.match(new RegExp(`[^.\\n]*${hit}[^.\\n]*`, 'i'));
  return around ? around[0].trim() : hit.toUpperCase();
}

function extractConviction(text) {
  const t = text.toLowerCase();
  for (const [word, val] of Object.entries(CONVICTION_WORDS)) {
    if (t.includes(word)) return val;
  }
  return null;
}

// Confidence heuristic: reward structured signal fields, so a chatty message
// with no direction/levels lands low and gets routed to human review.
function scoreConfidence(rec) {
  let score = 0;
  if (rec.ticker) score += 0.3;
  if (rec.direction && rec.direction !== 'neutral') score += 0.25;
  if (rec.entry != null) score += 0.15;
  if (rec.targets.length) score += 0.15;
  if (rec.stop != null) score += 0.15;
  return Math.min(1, Number(score.toFixed(2)));
}

/**
 * @param {{id?:string, text:string, author?:string, url?:string, capturedAt?:string}} msg
 * @returns {object} structured research-context record
 */
export function parseMessage(msg) {
  const text = (msg.text || '').trim();
  const rec = {
    id: msg.id || null,
    sourceMsgUrl: msg.url || null,
    capturedAt: msg.capturedAt || null,
    author: msg.author || null,
    rawText: text,
    ticker: extractTicker(text),
    direction: extractDirection(text),
    entry: extractEntry(text),
    targets: extractTargets(text),
    stop: extractStop(text),
    zone: extractZone(text),
    catalyst: extractCatalyst(text),
    conviction: extractConviction(text),
  };
  rec.parseConfidence = scoreConfidence(rec);
  return rec;
}
