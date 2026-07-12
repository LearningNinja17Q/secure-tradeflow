// The human-in-the-loop approval engine, and the heart of the system.
//
// Flow:
//   1. queue(trade)     -> records "Pending" in Notion, emails signed links,
//                          returns the pending record.
//   2. approve(id,token)-> verifies the token, places the order via the broker,
//                          marks "Executed" (or "Failed").
//   3. reject(id,token) -> verifies the token, marks "Rejected". No order sent.
//
// Pending state is held in an in-memory store keyed by id. For a single-node
// deployment this is sufficient; swap `store` for Redis/DB to scale out. The
// signed token is stateless, so approval links survive process restarts as long
// as the pending record is re-hydrated from Notion (left as a future task).

import { randomUUID } from 'node:crypto';
import config from '../config.js';
import logger from '../utils/logger.js';
import { signApprovalToken, verifyApprovalToken } from '../utils/signing.js';
import { placeOrder } from '../broker/tradestation.js';
import { recordTrade, updateStatus } from './notion.js';
import { sendApprovalRequest } from './notifier.js';

const STATUS = Object.freeze({
  PENDING: 'Pending',
  APPROVED: 'Approved',
  EXECUTED: 'Executed',
  REJECTED: 'Rejected',
  FAILED: 'Failed',
});

// Simple in-memory store. Exposed for tests via createStore().
export function createStore() {
  const map = new Map();
  return {
    set: (id, rec) => map.set(id, rec),
    get: (id) => map.get(id),
    delete: (id) => map.delete(id),
    get size() {
      return map.size;
    },
  };
}

export function createApprovalEngine(deps = {}) {
  const store = deps.store || createStore();
  const broker = deps.placeOrder || placeOrder;
  const notionRecord = deps.recordTrade || recordTrade;
  const notionUpdate = deps.updateStatus || updateStatus;
  const notify = deps.sendApprovalRequest || sendApprovalRequest;
  const secret = deps.secret || config.approvalSecret;
  const ttl = deps.ttlSeconds || config.approvalTtlSeconds;
  const baseUrl = deps.baseUrl || config.baseUrl;

  function buildLinks(id) {
    const approveToken = signApprovalToken({ id, action: 'approve', secret, ttlSeconds: ttl });
    const rejectToken = signApprovalToken({ id, action: 'reject', secret, ttlSeconds: ttl });
    return {
      approve: `${baseUrl}/approvals/${id}/approve?token=${approveToken}`,
      reject: `${baseUrl}/approvals/${id}/reject?token=${rejectToken}`,
    };
  }

  async function queue(trade) {
    const id = randomUUID();
    const pageId = await notionRecord(trade, STATUS.PENDING);
    const record = { id, trade, status: STATUS.PENDING, pageId, createdAt: Date.now() };
    store.set(id, record);
    const links = buildLinks(id);
    await notify(trade, links);
    logger.info('Trade queued for approval.', { id, symbol: trade.symbol });
    return { id, status: STATUS.PENDING, links };
  }

  // Validate a token against an id and expected action. Returns the record or
  // throws a tagged error the route layer maps to an HTTP status.
  function authorize(id, token, expectedAction) {
    const record = store.get(id);
    if (!record) throw tagged('not_found', 'No pending trade with that id.');
    const payload = verifyApprovalToken({ token, secret });
    if (!payload || payload.id !== id || payload.action !== expectedAction) {
      throw tagged('forbidden', 'Invalid or expired approval token.');
    }
    if (record.status !== STATUS.PENDING) {
      throw tagged('conflict', `Trade already ${record.status.toLowerCase()}.`);
    }
    return record;
  }

  async function approve(id, token) {
    const record = authorize(id, token, 'approve');
    record.status = STATUS.APPROVED;
    try {
      const result = await broker(record.trade);
      record.status = STATUS.EXECUTED;
      record.brokerOrderId = result.brokerOrderId;
      await notionUpdate(record.pageId, STATUS.EXECUTED, { brokerOrderId: result.brokerOrderId });
      logger.info('Trade approved and executed.', { id, brokerOrderId: result.brokerOrderId });
      return { id, status: STATUS.EXECUTED, broker: result };
    } catch (err) {
      record.status = STATUS.FAILED;
      await notionUpdate(record.pageId, STATUS.FAILED);
      logger.error('Trade approved but execution failed.', { id, detail: err.message });
      throw tagged('broker_error', 'Order execution failed after approval.');
    }
  }

  async function reject(id, token) {
    const record = authorize(id, token, 'reject');
    record.status = STATUS.REJECTED;
    await notionUpdate(record.pageId, STATUS.REJECTED);
    logger.info('Trade rejected.', { id });
    return { id, status: STATUS.REJECTED };
  }

  return { queue, approve, reject, store, STATUS };
}

function tagged(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export { STATUS };
export default createApprovalEngine;
