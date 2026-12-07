import jwt from 'jsonwebtoken';

const ALGORITHM = 'HS256';
const ACCESS_TOKEN_TTL = '1h';
const REFRESH_TOKEN_TTL = '7d';

function accessSecret() {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set');
  return secret;
}

function refreshSecret() {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) throw new Error('JWT_REFRESH_SECRET is not set');
  return secret;
}

export function signAccessToken(userId) {
  return jwt.sign({}, accessSecret(), {
    algorithm: ALGORITHM,
    expiresIn: ACCESS_TOKEN_TTL,
    subject: userId,
  });
}

// Returns the user id of a valid access token, or `null` when the token is malformed, badly signed, expired or has no subject.
// Only HS256 is accepted, so a token using another algorithm is rejected.

export function verifyAccessToken(token) {
  const secret = accessSecret();
  try {
    const { sub } = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    return typeof sub === 'string' && sub !== '' ? sub : null;
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null;
    throw err;
  }
}

export function signRefreshToken(userId) {
  return jwt.sign({}, refreshSecret(), {
    algorithm: ALGORITHM,
    expiresIn: REFRESH_TOKEN_TTL,
    subject: userId,
  });
}

export function verifyRefreshToken(token) {
  const secret = refreshSecret();
  try {
    const { sub } = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    return typeof sub === 'string' && sub !== '' ? sub : null;
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null;
    throw err;
  }
}
