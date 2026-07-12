import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAlert } from '../src/utils/validate.js';

test('accepts a well-formed market order', () => {
  const res = parseAlert({ symbol: 'aapl', side: 'BUY', quantity: 10, orderType: 'market' });
  assert.equal(res.ok, true);
  assert.equal(res.trade.symbol, 'AAPL'); // normalized upper-case
  assert.equal(res.trade.side, 'buy');
  assert.equal(res.trade.price, null);
});

test('requires a price for limit orders', () => {
  const res = parseAlert({ symbol: 'MSFT', side: 'sell', quantity: 5, orderType: 'limit' });
  assert.equal(res.ok, false);
  assert.match(res.errors.join(' '), /price/i);
});

test('rejects non-positive quantity', () => {
  const res = parseAlert({ symbol: 'MSFT', side: 'buy', quantity: 0, orderType: 'market' });
  assert.equal(res.ok, false);
});

test('rejects invalid side', () => {
  const res = parseAlert({ symbol: 'MSFT', side: 'hodl', quantity: 1 });
  assert.equal(res.ok, false);
});

test('rejects malformed symbol', () => {
  const res = parseAlert({ symbol: 'not a symbol!!', side: 'buy', quantity: 1 });
  assert.equal(res.ok, false);
});

test('rejects non-object body', () => {
  assert.equal(parseAlert(null).ok, false);
  assert.equal(parseAlert('nope').ok, false);
});

test('defaults orderType to market', () => {
  const res = parseAlert({ symbol: 'TSLA', side: 'buy', quantity: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.trade.orderType, 'market');
});
