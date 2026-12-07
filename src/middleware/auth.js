import createError from 'http-errors';
import { verifyAccessToken } from '../tokens.js';

// Paths relative to /api/v1 that need no access token
const PUBLIC_PATHS = new Set([
  '/auth/register',
  '/auth/login',
  '/auth/refresh',
  '/auth/logout',
  '/health',
  '/openapi.json',
  '/docs',
]);

// A loop rather than /\/+$/, whose backtracking is quadratic on paths full of slashes
function isPublic(path) {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end--;
  return PUBLIC_PATHS.has(path.slice(0, end)) || path.startsWith('/docs/');
}

export function unauthorized() {
  return createError(401, 'Missing, expired or invalid token');
}

export function authenticate(req, res, next) {
  if (isPublic(req.path)) return next();

  const parts = (req.get('Authorization') ?? '').split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return next(unauthorized());
  }

  const userId = verifyAccessToken(parts[1]);
  if (userId === null) return next(unauthorized());

  req.userId = userId;
  next();
}
