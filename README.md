# Secure-Tradeflow

Secure automated trading system with **TradingView alerts**, **TradeStation execution**, **Notion tracking**, and **human-in-the-loop approvals**.

No alert ever reaches the broker automatically. Every trade is validated, logged, and held until a human approves it via a signed, expiring link.

## How it works

```
TradingView alert ──▶ /webhook/tradingview
                        │  1. verify HMAC signature / passphrase
                        │  2. validate + normalize the trade intent
                        │  3. record "Pending" in Notion
                        │  4. email signed approve/reject links
                        ▼
                   [ awaits human ]
                        │
        approve ────────┼──────── reject
           │                         │
   place order via              mark "Rejected"
   TradeStation                 (no order sent)
   mark "Executed"
```

## Endpoints

| Method     | Path                          | Purpose                                   |
| ---------- | ----------------------------- | ----------------------------------------- |
| `POST`     | `/webhook/tradingview`        | Receive an alert; queue it for approval   |
| `GET/POST` | `/approvals/:id/approve`      | Approve a pending trade (needs `?token=`) |
| `GET/POST` | `/approvals/:id/reject`       | Reject a pending trade (needs `?token=`)  |
| `GET`      | `/health`                     | Liveness + dry-run status                 |

## Security model

- **Webhook authentication** — HMAC-SHA256 over the raw body (`x-signature` header) or a shared `passphrase` in the alert JSON. Constant-time comparison.
- **Signed approval tokens** — each approve/reject link carries a self-contained, HMAC-signed token bound to the trade id, action, and an expiry.
- **Rate limiting**, strict **input validation**, minimal **security headers**, secret **redaction** in logs, and a body-size limit.

## Dry-run mode

Missing credentials degrade gracefully instead of failing:

- No TradeStation keys → orders are **simulated**, not sent.
- No Notion keys → tracking is skipped (logged only).
- No SMTP settings → approval links are **logged** instead of emailed.

`WEBHOOK_SECRET` (and `APPROVAL_SECRET`) are the only hard requirements. In `NODE_ENV=production`, TradeStation and SMTP credentials become mandatory.

## Getting started

```bash
cp .env.example .env      # fill in at least WEBHOOK_SECRET
npm install
npm start                 # or: npm run dev
```

### Quick local test (dry run)

```bash
export WEBHOOK_SECRET=test-secret
npm start
# In another shell — send an alert signed with the passphrase:
curl -X POST http://localhost:3000/webhook/tradingview \
  -H 'Content-Type: application/json' \
  -d '{"passphrase":"test-secret","symbol":"AAPL","side":"buy","quantity":10,"orderType":"market"}'
# The approve/reject links are printed to the server log (email dry run).
```

## Scripts

| Command          | Description                       |
| ---------------- | --------------------------------- |
| `npm start`      | Run the server                    |
| `npm run dev`    | Run with file watching            |
| `npm test`       | Run the `node:test` suite         |
| `npm run lint`   | Lint with ESLint                  |
| `npm run audit`  | Audit production dependencies     |

## Project layout

```
index.js                 entry point (config check + listener)
src/
  config.js              env loading, validation, feature flags
  server.js              express app assembly
  routes/                webhook, approvals, health
  middleware/            security headers, webhook verify, error handler
  broker/tradestation.js order execution client
  services/              approvals engine, notion, notifier
  utils/                 logger, signing, validation
test/                    node:test unit tests
```

## License

Proprietary — see [LICENSE.md](./LICENSE.md).
