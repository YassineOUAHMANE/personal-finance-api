import createError from 'http-errors';

const DEFAULT_LIMIT = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const MAX_CLEANUP_INTERVAL_MS = 60 * 1000;

function parsePositiveInteger(value, fallback) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

export function readAuthRateLimitConfig() {
  const limit = parsePositiveInteger(
    process.env.AUTH_RATE_LIMIT,
    DEFAULT_LIMIT,
  );
  const windowMs = parsePositiveInteger(
    process.env.AUTH_RATE_LIMIT_WINDOW_MS,
    DEFAULT_WINDOW_MS,
  );

  return { limit, windowMs };
}

function pruneExpiredRequests(requestState, now, windowMs) {
  for (const [clientIp, requests] of requestState) {
    const activeRequests = requests.filter(
      (timestamp) => now - timestamp < windowMs,
    );
    if (activeRequests.length === 0) {
      requestState.delete(clientIp);
    } else if (activeRequests.length !== requests.length) {
      requestState.set(clientIp, activeRequests);
    }
  }
}

export function createAuthRateLimiter(
  requestState = new Map(),
  getNow = () => Date.now(),
) {
  let nextCleanupAt = 0;

  function cleanupExpiredRequests(now, windowMs) {
    if (now < nextCleanupAt) return;

    pruneExpiredRequests(requestState, now, windowMs);
    nextCleanupAt = now + Math.min(windowMs, MAX_CLEANUP_INTERVAL_MS);
  }

  function authRateLimit(req, res, next) {
    const { limit, windowMs } = readAuthRateLimitConfig();
    const now = getNow();
    cleanupExpiredRequests(now, windowMs);
    const clientIp = req.ip;

    const requests = requestState.get(clientIp) ?? [];
    const activeRequests = requests.filter(
      (timestamp) => now - timestamp < windowMs,
    );

    if (activeRequests.length === 0) {
      requestState.delete(clientIp);
    }

    if (activeRequests.length >= limit) {
      const retryAfter = Math.max(
        1,
        Math.ceil((activeRequests[0] + windowMs - now) / 1000),
      );
      res.set('Retry-After', String(retryAfter));
      return next(createError(429, 'Too many requests, try again later'));
    }

    activeRequests.push(now);
    requestState.set(clientIp, activeRequests);
    next();
  }

  authRateLimit.reset = () => {
    requestState.clear();
    nextCleanupAt = 0;
  };

  return authRateLimit;
}

export const authRateLimit = createAuthRateLimiter();

export function resetAuthRateLimitState() {
  authRateLimit.reset();
}
