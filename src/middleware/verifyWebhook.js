// Authenticates inbound TradingView alerts before the payload is trusted.
//
// Requires the raw request body (captured by the JSON body parser's `verify`
// hook, see server.js) so the HMAC is computed over exactly what was received.

import config from '../config.js';
import logger from '../utils/logger.js';
import { verifyWebhook } from '../utils/signing.js';

export function verifyWebhookMiddleware(req, res, next) {
  const ok = verifyWebhook({
    rawBody: req.rawBody,
    signatureHeader: req.get('x-signature'),
    passphrase: req.body?.passphrase,
    secret: config.webhookSecret,
  });
  if (!ok) {
    logger.warn('Rejected webhook: signature/passphrase verification failed.', {
      ip: req.ip,
    });
    return res.status(401).json({ error: 'Unauthorized: invalid webhook signature.' });
  }
  return next();
}

export default verifyWebhookMiddleware;
