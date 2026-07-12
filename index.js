// Entry point: validate configuration, then start the HTTP listener.

import config, { validateConfig } from './src/config.js';
import { createApp } from './src/server.js';
import logger from './src/utils/logger.js';

const errors = validateConfig();
if (errors.length) {
  for (const e of errors) logger.error(`Config error: ${e}`);
  process.exit(1);
}

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info('Secure-Tradeflow listening.', {
    port: config.port,
    env: config.env,
    dryRun: {
      tradestation: !config.features.tradestation,
      notion: !config.features.notion,
      email: !config.features.email,
    },
  });
});

function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down.`);
  server.close(() => process.exit(0));
  // Force-exit if connections don't drain promptly.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export { app, server };
