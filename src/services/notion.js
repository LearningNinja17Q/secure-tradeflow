// Notion tracking. Every trade intent is logged as a page in a Notion database
// so there's an auditable trail of what was proposed, approved/rejected, and
// executed. Falls back to no-op logging when Notion is not configured.

import { Client } from '@notionhq/client';
import config from '../config.js';
import logger from '../utils/logger.js';

let client = null;
function getClient() {
  if (!client && config.features.notion) {
    client = new Client({ auth: config.notion.apiKey });
  }
  return client;
}

function properties(trade, status) {
  return {
    Name: { title: [{ text: { content: `${trade.side.toUpperCase()} ${trade.symbol}` } }] },
    Symbol: { rich_text: [{ text: { content: trade.symbol } }] },
    Side: { select: { name: trade.side } },
    OrderType: { select: { name: trade.orderType } },
    Quantity: { number: trade.quantity },
    Price: { number: trade.price ?? undefined },
    Status: { select: { name: status } },
  };
}

// Create the tracking page. Returns the Notion page id, or null in dry run.
export async function recordTrade(trade, status = 'Pending') {
  const c = getClient();
  if (!c) {
    logger.warn('Notion not configured — skipping trade record (dry run).', {
      symbol: trade.symbol,
      status,
    });
    return null;
  }
  try {
    const page = await c.pages.create({
      parent: { database_id: config.notion.databaseId },
      properties: properties(trade, status),
    });
    logger.info('Recorded trade in Notion.', { symbol: trade.symbol, pageId: page.id });
    return page.id;
  } catch (err) {
    // Notion tracking failures must not block the trading pipeline; log and move on.
    logger.error('Notion recordTrade failed.', { detail: err.message });
    return null;
  }
}

// Update an existing tracking page's status (e.g. Pending -> Executed).
export async function updateStatus(pageId, status, extra = {}) {
  const c = getClient();
  if (!c || !pageId) return;
  try {
    const props = { Status: { select: { name: status } } };
    if (extra.brokerOrderId) {
      props.BrokerOrderId = { rich_text: [{ text: { content: String(extra.brokerOrderId) } }] };
    }
    await c.pages.update({ page_id: pageId, properties: props });
    logger.info('Updated Notion trade status.', { pageId, status });
  } catch (err) {
    logger.error('Notion updateStatus failed.', { detail: err.message });
  }
}

export default { recordTrade, updateStatus };
