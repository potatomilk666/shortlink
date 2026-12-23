import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  computeExpiryIso,
  detectDeviceType,
  extractReferrerHost,
  generateShortCode,
  isLinkExpired,
  sanitizeTitle,
  toDayKey,
  validateShortCode,
  validateTargetUrl,
} from '../lib/shortlink.js';

test('validateTargetUrl accepts valid http/https URLs and blocks unsafe schemes', () => {
  assert.equal(
    validateTargetUrl('  https://github.com/potatomilk666  '),
    'https://github.com/potatomilk666'
  );
  assert.equal(validateTargetUrl('http://example.com/a?b=1'), 'http://example.com/a?b=1');

  assert.throws(() => validateTargetUrl(''), /不能为空/);
  assert.throws(() => validateTargetUrl('javascript:alert(1)'), /仅支持 http/);
  assert.throws(() => validateTargetUrl('data:text/html,hi'), /仅支持 http/);
  assert.throws(() => validateTargetUrl('not-a-url'), /格式不正确/);
});

test('validateShortCode enforces length, charset, and reserved words', () => {
  assert.equal(validateShortCode('my-resume_01'), 'my-resume_01');
  assert.throws(() => validateShortCode('ab'), /3~24/);
  assert.throws(() => validateShortCode('bad/code'), /3~24/);
  assert.throws(() => validateShortCode('api'), /保留词/);
  assert.throws(() => validateShortCode('ADMIN'), /保留词/);
});

test('generateShortCode produces valid Base62 codes of expected length', () => {
  const code = generateShortCode(6);
  assert.equal(code.length, 6);
  assert.match(code, /^[0-9a-zA-Z]{6}$/);
});

test('expiry computation and expiration checks work accurately', () => {
  const base = Date.parse('2026-12-23T00:00:00.000Z');
  assert.equal(computeExpiryIso('never', base), null);
  const in24h = computeExpiryIso('24h', base);
  assert.equal(in24h, '2026-12-24T00:00:00.000Z');

  assert.equal(isLinkExpired(null, base), false);
  assert.equal(isLinkExpired(in24h, base + 1000), false);
  assert.equal(isLinkExpired(in24h, base + 24 * 60 * 60 * 1000), true);
});

test('device detection, referrer host extraction, title sanitization, and dayKey', () => {
  assert.equal(
    detectDeviceType('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile'),
    'mobile'
  );
  assert.equal(detectDeviceType('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)'), 'tablet');
  assert.equal(detectDeviceType('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), 'desktop');
  assert.equal(detectDeviceType('curl/8.5.0'), 'bot');

  assert.equal(extractReferrerHost('https://news.ycombinator.com/item?id=1'), 'news.ycombinator.com');
  assert.equal(extractReferrerHost(''), 'direct');
  assert.equal(extractReferrerHost('invalid-url'), 'direct');

  assert.equal(sanitizeTitle('  个人作品集  '), '个人作品集');
  assert.throws(() => sanitizeTitle('a'.repeat(81)), /80/);

  assert.equal(toDayKey('2026-12-23T11:30:00.000Z'), '2026-12-23');
});

test('SlidingWindowRateLimiter enforces per-key window limits and resets after expiry', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 10_000 });
  const t0 = 1_000_000;

  assert.equal(limiter.check('user-1', t0).allowed, true);
  assert.equal(limiter.check('user-1', t0 + 1000).allowed, true);

  const blocked = limiter.check('user-1', t0 + 2000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSec, 8);

  // 另一用户互不影响
  assert.equal(limiter.check('user-2', t0 + 2000).allowed, true);

  // 窗口过期后恢复放行
  assert.equal(limiter.check('user-1', t0 + 10_001).allowed, true);
});
