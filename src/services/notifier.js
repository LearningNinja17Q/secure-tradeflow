// Human-in-the-loop notifications. When a trade is queued it emails the
// operator with one-click approve / reject links carrying a signed, expiring
// token. Falls back to logging the links when SMTP is not configured.

import nodemailer from 'nodemailer';
import config from '../config.js';
import logger from '../utils/logger.js';

let transporter = null;
function getTransporter() {
  if (!transporter && config.features.email) {
    transporter = nodemailer.createTransport({
      host: config.email.host,
      port: config.email.port,
      secure: config.email.secure,
      auth: config.email.user ? { user: config.email.user, pass: config.email.pass } : undefined,
    });
  }
  return transporter;
}

function renderEmail(trade, links) {
  const priceLine = trade.price != null ? ` @ ${trade.price}` : '';
  const text = [
    'A new trade requires your approval:',
    '',
    `  ${trade.side.toUpperCase()} ${trade.quantity} ${trade.symbol} (${trade.orderType})${priceLine}`,
    trade.strategy ? `  strategy: ${trade.strategy}` : null,
    '',
    `Approve: ${links.approve}`,
    `Reject:  ${links.reject}`,
    '',
    `This request expires in ${Math.round(config.approvalTtlSeconds / 60)} minutes.`,
  ].filter(Boolean).join('\n');

  const html = `
    <h2>Trade approval required</h2>
    <p><strong>${trade.side.toUpperCase()} ${trade.quantity} ${trade.symbol}</strong>
       (${trade.orderType})${priceLine}</p>
    ${trade.strategy ? `<p>strategy: ${trade.strategy}</p>` : ''}
    <p>
      <a href="${links.approve}">✅ Approve</a> &nbsp;|&nbsp;
      <a href="${links.reject}">❌ Reject</a>
    </p>
    <p>This request expires in ${Math.round(config.approvalTtlSeconds / 60)} minutes.</p>
  `;
  return { text, html };
}

export async function sendApprovalRequest(trade, links) {
  const t = getTransporter();
  if (!t) {
    logger.warn('Email not configured — approval links (dry run):', {
      symbol: trade.symbol,
      approve: links.approve,
      reject: links.reject,
    });
    return { delivered: false };
  }
  await t.sendMail({
    from: config.email.from,
    to: config.email.to,
    subject: `[Secure-Tradeflow] Approve ${trade.side.toUpperCase()} ${trade.symbol}?`,
    ...renderEmail(trade, links),
  });
  logger.info('Sent approval request email.', { symbol: trade.symbol });
  return { delivered: true };
}

export default { sendApprovalRequest };
