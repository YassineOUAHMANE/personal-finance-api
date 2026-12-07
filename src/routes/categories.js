import { Router } from 'express';
import createError from 'http-errors';
import { assertAmount } from '../amounts.js';
import { pool } from '../db.js';
import { unauthorized } from '../middleware/auth.js';

export const categoriesRouter = Router();

// The database constraints enforce the rules, so their errors are turned
// into the matching HTTP answers.
const CONSTRAINT_ERRORS = {
  categories_user_id_name_key: () =>
    createError(409, 'Category name already used'),
  categories_monthly_limit_check: () =>
    createError(422, 'Only expense categories can have a monthly limit'),
  transactions_category_user_fkey: () =>
    createError(409, 'Category still used by transactions'),
  // an access token stays valid after its account is deleted
  categories_user_id_fkey: unauthorized,
};

async function query(sql, params) {
  try {
    return await pool.query(sql, params);
  } catch (err) {
    const toHttpError = CONSTRAINT_ERRORS[err.constraint];
    throw toHttpError ? toHttpError() : err;
  }
}

function toCategory(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    monthlyLimit: row.monthly_limit === null ? null : Number(row.monthly_limit),
  };
}

categoriesRouter.get('/', async (req, res) => {
  const { page, limit } = req.query;
  const [items, count] = await Promise.all([
    query(
      `SELECT id, name, kind, monthly_limit FROM categories
       WHERE user_id = $1
       ORDER BY name
       LIMIT $2 OFFSET $3`,
      [req.userId, limit, (page - 1) * limit],
    ),
    query('SELECT count(*) FROM categories WHERE user_id = $1', [req.userId]),
  ]);
  res.json({
    items: items.rows.map(toCategory),
    total: Number(count.rows[0].count),
  });
});

categoriesRouter.post('/', async (req, res) => {
  const { name, kind, monthlyLimit = null } = req.body;
  if (typeof monthlyLimit === 'number') {
    assertAmount(monthlyLimit, 'monthlyLimit');
  }
  const { rows } = await query(
    `INSERT INTO categories (user_id, name, kind, monthly_limit)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, kind, monthly_limit`,
    [req.userId, name, kind, monthlyLimit],
  );
  const category = toCategory(rows[0]);
  res.status(201).location(`/api/v1/categories/${category.id}`).json(category);
});

categoriesRouter.patch('/:id', async (req, res) => {
  // A field left out keeps its value; a null monthlyLimit removes the limit.
  const { name, monthlyLimit } = req.body;
  if (typeof monthlyLimit === 'number') {
    assertAmount(monthlyLimit, 'monthlyLimit');
  }

  const { rowCount } = await query(
    `UPDATE categories
     SET name = COALESCE($3, name),
         monthly_limit = CASE WHEN $4 THEN $5 ELSE monthly_limit END
     WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.userId, name, 'monthlyLimit' in req.body, monthlyLimit],
  );
  if (rowCount === 0) throw createError(404, 'Resource not found');
  res.sendStatus(204);
});

categoriesRouter.delete('/:id', async (req, res) => {
  const { rowCount } = await query(
    'DELETE FROM categories WHERE id = $1 AND user_id = $2',
    [req.params.id, req.userId],
  );
  if (rowCount === 0) throw createError(404, 'Resource not found');
  res.sendStatus(204);
});
