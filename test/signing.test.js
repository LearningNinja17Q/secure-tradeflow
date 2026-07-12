import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  verifyWebhook,
  signApprovalToken,
  verifyApprovalToken,
  safeEqual,
} from '../src/utils/signing.js';

const SECRET = 'unit-test-secret';

test('safeEqual matches equal, rejects unequal and length mismatch', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('verifyWebhook accepts a correct x-signature', () => {
  const rawBody = JSON.stringify({ symbol: 'AAPL' });
  const sig = createHmac('sha256', SECRET).update(rawBody).digest('hex');
  assert.equal(verifyWebhook({ rawBody, signatureHeader: `sha256=${sig}`, secret: SECRET }), true);
});

test('verifyWebhook rejects a bad signature', () => {
  assert.equal(
    verifyWebhook({ rawBody: '{}', signatureHeader: 'sha256=deadbeef', secret: SECRET }),
    false,
  );
});

test('verifyWebhook accepts a matching passphrase', () => {
  assert.equal(verifyWebhook({ passphrase: SECRET, secret: SECRET }), true);
  assert.equal(verifyWebhook({ passphrase: 'wrong', secret: SECRET }), false);
});

test('verifyWebhook fails closed with no secret', () => {
  assert.equal(verifyWebhook({ passphrase: 'x', secret: '' }), false);
});

test('approval token round-trips', () => {
  const token = signApprovalToken({ id: 'abc', action: 'approve', secret: SECRET, ttlSeconds: 60 });
  const payload = verifyApprovalToken({ token, secret: SECRET });
  assert.equal(payload.id, 'abc');
  assert.equal(payload.action, 'approve');
});

test('approval token rejects tampering', () => {
  const token = signApprovalToken({ id: 'abc', action: 'approve', secret: SECRET, ttlSeconds: 60 });
  const tampered = `${token}x`;
  assert.equal(verifyApprovalToken({ token: tampered, secret: SECRET }), null);
});

test('approval token rejects wrong secret', () => {
  const token = signApprovalToken({ id: 'abc', action: 'approve', secret: SECRET, ttlSeconds: 60 });
  assert.equal(verifyApprovalToken({ token, secret: 'other' }), null);
});

test('approval token expires', () => {
  const past = Date.now() - 120_000;
  const token = signApprovalToken({ id: 'abc', action: 'approve', secret: SECRET, ttlSeconds: 60, now: past });
  assert.equal(verifyApprovalToken({ token, secret: SECRET }), null);
});
