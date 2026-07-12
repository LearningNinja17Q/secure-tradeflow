// POST /webhook/tradingview
// Receives a TradingView alert, validates it, and queues it for human approval.
// The alert is NOT executed here — execution only happens after approval.

import { Router } from 'express';
import { parseAlert } from '../utils/validate.js';
import verifyWebhookMiddleware from '../middleware/verifyWebhook.js';

export function webhookRouter(engine) {
  const router = Router();

  router.post('/tradingview', verifyWebhookMiddleware, async (req, res, next) => {
    const parsed = parseAlert(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: 'Invalid alert.', details: parsed.errors });
    }
    try {
      const result = await engine.queue(parsed.trade);
      // 202 Accepted: understood and queued, awaiting human approval.
      return res.status(202).json({
        message: 'Trade queued for approval.',
        id: result.id,
        status: result.status,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default webhookRouter;
