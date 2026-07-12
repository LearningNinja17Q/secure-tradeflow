// HMAC helpers used for two things:
//   1. Verifying inbound TradingView webhook signatures.
//   2. Signing/verifying one-time approval tokens carried in email links.
//
// All comparisons are constant-time to avoid timing side channels.

import { createHmac, timingSafeEqual } from 'node:crypto';

function hmacHex(secret, data) {
  return createHmac('sha256', secret).update(data).digest('hex');
}

// Constant-time string compare that never throws on length mismatch.
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// Verify a webhook signature. TradingView itself doesn't sign payloads, so the
// convention here is that the alert JSON includes a `passphrase` and/or the
// request carries an `x-signature: sha256=<hex>` header computed over the raw
// body with the shared secret. Either mechanism is accepted.
export function verifyWebhook({ rawBody, signatureHeader, passphrase, secret }) {
  if (!secret) return false;
  if (signatureHeader) {
    const provided = signatureHeader.replace(/^sha256=/i, '').trim();
    const expected = hmacHex(secret, rawBody ?? '');
    return safeEqual(provided, expected);
  }
  if (passphrase) {
    return safeEqual(passphrase, secret);
  }
  return false;
}

// Create a signed, expiring token binding an approval action to a trade id.
// Format: base64url(payloadJSON).hmacHex  — self-contained, no server storage
// of the token required (the pending trade itself is the source of truth).
export function signApprovalToken({ id, action, secret, ttlSeconds, now = Date.now() }) {
  const payload = {
    id,
    action,
    exp: Math.floor(now / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = hmacHex(secret, encoded);
  return `${encoded}.${sig}`;
}

// Verify a token and return its payload, or null if invalid/expired/tampered.
export function verifyApprovalToken({ token, secret, now = Date.now() }) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = hmacHex(secret, encoded);
  if (!safeEqual(sig, expected)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== 'number') return null;
  if (Math.floor(now / 1000) > payload.exp) return null;
  return payload;
}
