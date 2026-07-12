// GET /health — liveness/readiness probe. Reports which integrations are live
// vs. running in dry-run mode. Never exposes secrets.

import { Router } from 'express';
import config from '../config.js';

export function healthRouter() {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({
      status: 'ok',
      env: config.env,
      dryRun: {
        tradestation: !config.features.tradestation,
        notion: !config.features.notion,
        email: !config.features.email,
      },
    });
  });
  return router;
}

export default healthRouter;
