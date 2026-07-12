// TradeStation execution client.
//
// This is a thin, dependency-light wrapper around the TradeStation v3 order
// API. It is intentionally conservative: when credentials are not configured
// it runs in dry-run mode and returns a simulated fill instead of placing a
// live order, so the rest of the pipeline can be exercised safely.
//
// NOTE: The live request shape below follows the documented TradeStation
// Brokerage API. Wire up real OAuth token exchange before using in production
// (see the `TODO(auth)` marker) — API key/secret alone are placeholders here.

import axios from 'axios';
import config from '../config.js';
import logger from '../utils/logger.js';

function toOrderRequest(trade, accountId) {
  const order = {
    AccountID: accountId,
    Symbol: trade.symbol,
    Quantity: String(trade.quantity),
    OrderType: trade.orderType === 'stop_limit' ? 'StopLimit' : capitalize(trade.orderType),
    TradeAction: trade.side.toUpperCase(), // BUY / SELL
    TimeInForce: { Duration: 'DAY' },
    Route: 'Intelligent',
  };
  if (trade.price != null) {
    if (trade.orderType === 'limit' || trade.orderType === 'stop_limit') {
      order.LimitPrice = String(trade.price);
    }
    if (trade.orderType === 'stop' || trade.orderType === 'stop_limit') {
      order.StopPrice = String(trade.price);
    }
  }
  return order;
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export async function placeOrder(trade) {
  if (!config.features.tradestation) {
    logger.warn('TradeStation credentials missing — simulating order (dry run).', {
      symbol: trade.symbol,
      side: trade.side,
    });
    return {
      status: 'simulated',
      brokerOrderId: `dry-${trade.symbol}-${trade.side}`,
      dryRun: true,
    };
  }

  const url = `${config.tradestation.apiUrl}/orderexecution/orders`;
  const orderRequest = toOrderRequest(trade, config.tradestation.accountId);

  try {
    // TODO(auth): exchange API key/secret for a short-lived OAuth bearer token
    // via the TradeStation token endpoint and cache it until expiry.
    const res = await axios.post(url, orderRequest, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 10_000,
    });
    const orderId = res.data?.Orders?.[0]?.OrderID ?? res.data?.OrderID ?? null;
    logger.info('TradeStation order placed.', { symbol: trade.symbol, orderId });
    return { status: 'submitted', brokerOrderId: orderId, dryRun: false };
  } catch (err) {
    logger.error('TradeStation order failed.', {
      symbol: trade.symbol,
      status: err.response?.status,
      detail: err.response?.data?.Message || err.message,
    });
    const error = new Error('Broker rejected or failed the order.');
    error.cause = err;
    throw error;
  }
}

export default { placeOrder };
