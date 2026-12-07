import { Router } from 'express';
import { pool } from '../db.js';
import createError from 'http-errors';
import {
  assertPasswordLength,
  hashPassword,
  verifyPassword,
} from '../passwords.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../tokens.js';
import { authRateLimit } from '../middleware/rate-limit.js';

const UNIQUE_VIOLATION = '23505';
const REFRESH_COOKIE = 'refreshToken';
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/api/v1/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export const authRouter = Router();

authRouter.post('/register', authRateLimit, async (req, res) => {
  const { email, password, currency = 'EUR' } = req.body;
  assertPasswordLength(password);
  const hash = await hashPassword(password);

  let user;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, currency)
       VALUES ($1, $2, $3)
       RETURNING email, currency, starting_balance, created_at`,
      [email.toLowerCase(), hash, currency],
    );
    user = rows[0];
  } catch (err) {
    // the unique constraint, not a prior SELECT, so two concurrent
    // registrations of the same email cannot both succeed
    if (err.code === UNIQUE_VIOLATION && err.constraint === 'users_email_key') {
      throw createError(409, 'Email already registered');
    }
    throw err;
  }

  // a new account has no transaction: the balance is the starting balance
  const balance = Number(user.starting_balance);
  res.status(201).location('/api/v1/me').json({
    email: user.email,
    currency: user.currency,
    startingBalance: balance,
    currentBalance: balance,
    createdAt: user.created_at,
  });
});

authRouter.post('/login', authRateLimit, async (req, res) => {
  const { email, password } = req.body;
  assertPasswordLength(password);

  const { rows } = await pool.query(
    'SELECT id, password_hash FROM users WHERE email = $1',
    [email.toLowerCase()],
  );
  const user = rows[0];

  // same answer for an unknown email and a wrong password
  if (!(await verifyPassword(password, user?.password_hash))) {
    throw createError(401, 'Invalid email or password');
  }

  res.cookie(REFRESH_COOKIE, signRefreshToken(user.id), REFRESH_COOKIE_OPTIONS);
  res.json({ accessToken: signAccessToken(user.id) });
});

authRouter.post('/refresh', async (req, res) => {
  const userId = req.cookies?.[REFRESH_COOKIE]
    ? verifyRefreshToken(req.cookies[REFRESH_COOKIE])
    : null;
  if (userId === null)
    throw createError(401, 'Missing, expired or invalid refresh token');

  const { rows } = await pool.query('SELECT id FROM users WHERE id = $1', [
    userId,
  ]);
  if (rows.length === 0)
    throw createError(401, 'Missing, expired or invalid refresh token');

  res.cookie(REFRESH_COOKIE, signRefreshToken(userId), REFRESH_COOKIE_OPTIONS);
  res.json({ accessToken: signAccessToken(userId) });
});

authRouter.post('/logout', (req, res) => {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/api/v1/auth',
  });
  res.status(204).end();
});
