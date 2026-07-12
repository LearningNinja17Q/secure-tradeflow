// Express app assembly. Exported separately from the listener (index.js) so the
// app can be imported directly in tests without binding a port.

import express from 'express';
import rateLimit from 'express-rate-limit';
import config from './config.js';
import securityHeaders from './middleware/security.js';
import errorHandler from './middleware/errorHandler.js';
import { webhookRouter } from './routes/webhook.js';
import { approvalsRouter } from './routes/approvals.js';
import { healthRouter } from './routes/health.js';
import { createApprovalEngine } from './services/approvals.js';

export function createApp(deps = {}) {
  const app = express();
  const engine = deps.engine || createApprovalEngine();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind a reverse proxy / tunnel for TradingView.
  app.use(securityHeaders);

  // Capture the raw body so webhook signatures can be verified byte-for-byte.
  app.use(express.json({
    limit: '32kb',
    verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); },
  }));

  const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.max,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/health', healthRouter());
  app.use('/webhook', limiter, webhookRouter(engine));
  app.use('/approvals', limiter, approvalsRouter(engine));

  // 404 for anything else.
  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(errorHandler);

  return app;
}

export default createApp;
