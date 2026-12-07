import assert from 'node:assert/strict';
import { createAuthRateLimiter } from '../src/middleware/rate-limit.js';

describe('rate-limit state cleanup', function () {
  it('prunes expired IPs when a different IP makes a request', function () {
    process.env.AUTH_RATE_LIMIT = '5';
    process.env.AUTH_RATE_LIMIT_WINDOW_MS = '1000';
    const requestState = new Map();
    let now = 1000;
    const rateLimit = createAuthRateLimiter(requestState, () => now);
    const res = { set() {} };
    const next = (err) => {
      if (err) throw err;
    };

    rateLimit({ ip: 'expired-ip' }, res, next);
    assert.deepEqual(requestState.get('expired-ip'), [1000]);

    now = 2001;
    rateLimit({ ip: 'different-ip' }, res, next);

    assert.equal(requestState.has('expired-ip'), false);
    assert.deepEqual(requestState.get('different-ip'), [2001]);
  });
});
