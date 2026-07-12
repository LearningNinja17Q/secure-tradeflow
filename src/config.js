// Centralized configuration loading and validation.
//
// Secrets are read from the environment (see .env.example). Nothing here is
// logged. When credentials for an external integration are missing the system
// starts in "dry run" mode: alerts are validated and queued for approval, but
// no live order is sent and no external write occurs. This lets the scaffold
// run end-to-end locally without real broker/Notion credentials.

import 'dotenv/config';

function bool(value, fallback = false) {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 3000),
  // Public base URL, used to build approval links in notification emails.
  baseUrl: process.env.BASE_URL || `http://localhost:${int(process.env.PORT, 3000)}`,

  // Shared secret used to verify TradingView webhook signatures (HMAC-SHA256).
  webhookSecret: process.env.WEBHOOK_SECRET || '',

  // Secret used to sign one-time approval tokens embedded in email links.
  approvalSecret: process.env.APPROVAL_SECRET || process.env.WEBHOOK_SECRET || '',
  // How long an approval link stays valid, in seconds.
  approvalTtlSeconds: int(process.env.APPROVAL_TTL_SECONDS, 60 * 60),

  rateLimit: {
    windowMs: int(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000),
    max: int(process.env.RATE_LIMIT_MAX, 30),
  },

  tradestation: {
    apiUrl: process.env.TRADESTATION_API_URL || 'https://api.tradestation.com/v3',
    apiKey: process.env.TRADESTATION_API_KEY || '',
    apiSecret: process.env.TRADESTATION_API_SECRET || '',
    accountId: process.env.TRADESTATION_ACCOUNT_ID || '',
  },

  notion: {
    apiKey: process.env.NOTION_API_KEY || '',
    databaseId: process.env.NOTION_DATABASE_ID || '',
  },

  email: {
    host: process.env.SMTP_HOST || '',
    port: int(process.env.SMTP_PORT, 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.ALERT_FROM_EMAIL || 'alerts@secure-tradeflow.local',
    to: process.env.ALERT_TO_EMAIL || '',
  },
};

// Feature flags derived from whether the relevant credentials are present.
config.features = {
  tradestation: Boolean(config.tradestation.apiKey && config.tradestation.accountId),
  notion: Boolean(config.notion.apiKey && config.notion.databaseId),
  email: Boolean(config.email.host && config.email.to),
};

// Config problems that should stop startup regardless of dry-run mode.
export function validateConfig(cfg = config) {
  const errors = [];
  if (!cfg.webhookSecret) {
    errors.push('WEBHOOK_SECRET is required to verify inbound TradingView alerts.');
  }
  if (!cfg.approvalSecret) {
    errors.push('APPROVAL_SECRET (or WEBHOOK_SECRET) is required to sign approval links.');
  }
  if (cfg.env === 'production') {
    if (!cfg.features.tradestation) errors.push('TradeStation credentials are required in production.');
    if (!cfg.features.email) errors.push('SMTP settings are required in production for approvals.');
  }
  return errors;
}

export default config;
