import { Router } from 'express';
import { assertAmount } from '../amounts.js';
import { pool } from '../db.js';
import { unauthorized } from '../middleware/auth.js';

export const meRouter = Router();

// An access token stays valid after its account is deleted, so each route
// answers 401 when the user no longer exists.

meRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT email, currency, starting_balance, created_at,
       starting_balance + (
         SELECT COALESCE(SUM(CASE c.kind WHEN 'income' THEN t.amount ELSE -t.amount END), 0)
         FROM transactions t
         JOIN categories c ON c.id = t.category_id
         WHERE t.user_id = users.id
       ) AS current_balance
     FROM users
     WHERE id = $1`,
    [req.userId],
  );
  const user = rows[0];
  if (!user) throw unauthorized();

  res.json({
    email: user.email,
    currency: user.currency,
    startingBalance: Number(user.starting_balance),
    currentBalance: Number(user.current_balance),
    createdAt: user.created_at,
  });
});

meRouter.patch('/', async (req, res) => {
  const { startingBalance } = req.body;
  assertAmount(startingBalance, 'startingBalance');

  const { rowCount } = await pool.query(
    'UPDATE users SET starting_balance = $1 WHERE id = $2',
    [startingBalance, req.userId],
  );
  if (rowCount === 0) throw unauthorized();
  res.sendStatus(204);
});

meRouter.delete('/', async (req, res) => {
  // the foreign keys delete the user's categories and transactions too
  const { rowCount } = await pool.query('DELETE FROM users WHERE id = $1', [
    req.userId,
  ]);
  if (rowCount === 0) throw unauthorized();
  res.sendStatus(204);
});
