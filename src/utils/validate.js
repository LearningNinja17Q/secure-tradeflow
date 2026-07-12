// Validation + normalization for inbound TradingView alert payloads.
//
// A TradingView alert is arbitrary user-authored JSON, so we never trust it.
// This narrows it down to a strict, typed trade intent and rejects anything
// malformed before it can reach the approval queue or the broker.

const SIDES = new Set(['buy', 'sell']);
const ORDER_TYPES = new Set(['market', 'limit', 'stop', 'stop_limit']);
const SYMBOL_RE = /^[A-Z0-9.\-/]{1,15}$/;

function fail(errors, message) {
  errors.push(message);
}

// Returns { ok: true, trade } or { ok: false, errors: [...] }.
export function parseAlert(body) {
  const errors = [];
  if (!body || typeof body !== 'object') {
    return { ok: false, errors: ['Alert body must be a JSON object.'] };
  }

  const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
  if (!SYMBOL_RE.test(symbol)) {
    fail(errors, 'Field "symbol" is required and must be a valid ticker (A-Z, 0-9, . - /).');
  }

  const side = typeof body.side === 'string' ? body.side.trim().toLowerCase() : '';
  if (!SIDES.has(side)) {
    fail(errors, 'Field "side" must be one of: buy, sell.');
  }

  const orderType = typeof body.orderType === 'string'
    ? body.orderType.trim().toLowerCase()
    : 'market';
  if (!ORDER_TYPES.has(orderType)) {
    fail(errors, 'Field "orderType" must be one of: market, limit, stop, stop_limit.');
  }

  const quantity = Number(body.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    fail(errors, 'Field "quantity" must be a positive number.');
  }

  let price;
  if (orderType !== 'market') {
    price = Number(body.price);
    if (!Number.isFinite(price) || price <= 0) {
      fail(errors, `Field "price" is required and must be positive for ${orderType} orders.`);
    }
  }

  if (errors.length) return { ok: false, errors };

  const trade = {
    symbol,
    side,
    orderType,
    quantity,
    price: price ?? null,
    // Free-form context the strategy may attach; kept for audit but not trusted.
    strategy: typeof body.strategy === 'string' ? body.strategy.slice(0, 120) : null,
    comment: typeof body.comment === 'string' ? body.comment.slice(0, 500) : null,
  };
  return { ok: true, trade };
}
