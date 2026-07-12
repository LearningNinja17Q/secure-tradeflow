import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApprovalEngine, createStore } from '../src/services/approvals.js';
import { signApprovalToken } from '../src/utils/signing.js';

const SECRET = 'engine-test-secret';

// Build an engine with all external side effects stubbed, so the test exercises
// the real approval state machine without touching the broker, Notion, or SMTP.
function buildEngine(overrides = {}) {
  const calls = { placed: [], recorded: [], updated: [], notified: [] };
  const engine = createApprovalEngine({
    store: createStore(),
    secret: SECRET,
    ttlSeconds: 60,
    baseUrl: 'http://test.local',
    placeOrder: async (trade) => {
      calls.placed.push(trade);
      return { status: 'simulated', brokerOrderId: 'order-1', dryRun: true };
    },
    recordTrade: async (trade, status) => {
      calls.recorded.push({ trade, status });
      return 'page-1';
    },
    updateStatus: async (pageId, status, extra) => {
      calls.updated.push({ pageId, status, extra });
    },
    sendApprovalRequest: async (trade, links) => {
      calls.notified.push({ trade, links });
      return { delivered: true };
    },
    ...overrides,
  });
  return { engine, calls };
}

const TRADE = { symbol: 'AAPL', side: 'buy', orderType: 'market', quantity: 10, price: null };

test('queue records Pending and sends a notification', async () => {
  const { engine, calls } = buildEngine();
  const result = await engine.queue(TRADE);
  assert.equal(result.status, 'Pending');
  assert.ok(result.id);
  assert.equal(calls.recorded.length, 1);
  assert.equal(calls.recorded[0].status, 'Pending');
  assert.equal(calls.notified.length, 1);
  assert.match(calls.notified[0].links.approve, /\/approvals\/.+\/approve\?token=/);
});

test('approve with a valid token executes the order and marks Executed', async () => {
  const { engine, calls } = buildEngine();
  const { id } = await engine.queue(TRADE);
  const token = signApprovalToken({ id, action: 'approve', secret: SECRET, ttlSeconds: 60 });
  const result = await engine.approve(id, token);
  assert.equal(result.status, 'Executed');
  assert.equal(calls.placed.length, 1);
  assert.ok(calls.updated.some((u) => u.status === 'Executed'));
});

test('reject with a valid token marks Rejected and never places an order', async () => {
  const { engine, calls } = buildEngine();
  const { id } = await engine.queue(TRADE);
  const token = signApprovalToken({ id, action: 'reject', secret: SECRET, ttlSeconds: 60 });
  const result = await engine.reject(id, token);
  assert.equal(result.status, 'Rejected');
  assert.equal(calls.placed.length, 0);
});

test('approve rejects an approve token used on the reject route (wrong action)', async () => {
  const { engine } = buildEngine();
  const { id } = await engine.queue(TRADE);
  const rejectToken = signApprovalToken({ id, action: 'reject', secret: SECRET, ttlSeconds: 60 });
  await assert.rejects(() => engine.approve(id, rejectToken), (e) => e.code === 'forbidden');
});

test('approve rejects an unknown id', async () => {
  const { engine } = buildEngine();
  const token = signApprovalToken({ id: 'nope', action: 'approve', secret: SECRET, ttlSeconds: 60 });
  await assert.rejects(() => engine.approve('nope', token), (e) => e.code === 'not_found');
});

test('a trade cannot be approved twice', async () => {
  const { engine } = buildEngine();
  const { id } = await engine.queue(TRADE);
  const token = signApprovalToken({ id, action: 'approve', secret: SECRET, ttlSeconds: 60 });
  await engine.approve(id, token);
  await assert.rejects(() => engine.approve(id, token), (e) => e.code === 'conflict');
});

test('broker failure marks the trade Failed and surfaces broker_error', async () => {
  const { engine, calls } = buildEngine({
    placeOrder: async () => { throw new Error('broker down'); },
  });
  const { id } = await engine.queue(TRADE);
  const token = signApprovalToken({ id, action: 'approve', secret: SECRET, ttlSeconds: 60 });
  await assert.rejects(() => engine.approve(id, token), (e) => e.code === 'broker_error');
  assert.ok(calls.updated.some((u) => u.status === 'Failed'));
});
