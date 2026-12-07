import { Router } from 'express';
import createError from 'http-errors';
import { assertAmount } from '../amounts.js';
import { pool } from '../db.js';
import { unauthorized } from '../middleware/auth.js';

export const transactionsRouter = Router();

const notFound = () => createError(404, 'Resource not found');

const CONSTRAINT_ERRORS = {
  // the category does not exist, or belongs to another user
  transactions_category_user_fkey: notFound,
  // an access token stays valid after its account is deleted
  transactions_user_id_fkey: unauthorized,
};

async function query(sql, params) {
  try {
    return await pool.query(sql, params);
  } catch (err) {
    const toHttpError = CONSTRAINT_ERRORS[err.constraint];
    throw toHttpError ? toHttpError() : err;
  }
}

const COLUMNS = `t.id, t.amount, to_char(t.date, 'YYYY-MM-DD') AS date,
  t.label, t.category_id, c.kind AS type`;
const FROM = 'FROM transactions t JOIN categories c ON c.id = t.category_id';

// Query parameters of the list, and the condition each one adds
const FILTERS = [
  ['from', 't.date >='],
  ['to', 't.date <='],
  ['type', 'c.kind ='],
  ['categoryId', 't.category_id ='],
];

function toTransaction(row) {
  return {
    id: row.id,
    amount: Number(row.amount),
    date: row.date,
    label: row.label,
    categoryId: row.category_id,
    type: row.type,
  };
}

transactionsRouter.get('/', async (req, res) => {
  const { page, limit } = req.query;

  // Only the conditions of the filters that were sent. The conditions are
  // constants of this file; the values always go through query parameters.
  const where = ['t.user_id = $1'];
  const params = [req.userId];
  for (const [name, condition] of FILTERS) {
    if (req.query[name] === undefined) continue;
    params.push(req.query[name]);
    where.push(`${condition} $${params.length}`);
  }
  const matching = `${FROM} WHERE ${where.join(' AND ')}`;

  // Newest first; the id keeps transactions of the same day in a fixed
  // order, so no transaction appears twice or is skipped between two pages.
  const [items, count] = await Promise.all([
    query(
      `SELECT ${COLUMNS} ${matching}
       ORDER BY t.date DESC, t.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    ),
    query(`SELECT count(*) ${matching}`, params),
  ]);
  res.json({
    items: items.rows.map(toTransaction),
    total: Number(count.rows[0].count),
  });
});

transactionsRouter.post('/', async (req, res) => {
  const { amount, date, label, categoryId } = req.body;
  assertAmount(amount);

  const { rows } = await query(
    `WITH inserted AS (
       INSERT INTO transactions (user_id, category_id, amount, date, label)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *
     )
     SELECT ${COLUMNS}
     FROM inserted t JOIN categories c ON c.id = t.category_id`,
    [req.userId, categoryId, String(amount), date, label],
  );
  const transaction = toTransaction(rows[0]);
  res
    .status(201)
    .location(`/api/v1/transactions/${transaction.id}`)
    .json(transaction);
});

transactionsRouter.get('/:id', async (req, res) => {
  const { rows } = await query(
    `SELECT ${COLUMNS} ${FROM} WHERE t.id = $1 AND t.user_id = $2`,
    [req.params.id, req.userId],
  );
  if (rows.length === 0) throw notFound();
  res.json(toTransaction(rows[0]));
});

transactionsRouter.patch('/:id', async (req, res) => {
  const { amount, date, label, categoryId } = req.body;
  if (amount !== undefined) assertAmount(amount);

  const { rowCount } = await query(
    `UPDATE transactions
     SET amount = COALESCE($3, amount),
         date = COALESCE($4, date),
         label = COALESCE($5, label),
         category_id = COALESCE($6, category_id)
     WHERE id = $1 AND user_id = $2`,
    [
      req.params.id,
      req.userId,
      amount === undefined ? null : String(amount),
      date,
      label,
      categoryId,
    ],
  );
  if (rowCount === 0) throw notFound();
  res.sendStatus(204);
});

transactionsRouter.delete('/:id', async (req, res) => {
  const { rowCount } = await query(
    'DELETE FROM transactions WHERE id = $1 AND user_id = $2',
    [req.params.id, req.userId],
  );
  if (rowCount === 0) throw notFound();
  res.sendStatus(204);
});
