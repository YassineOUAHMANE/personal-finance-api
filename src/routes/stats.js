import { Router } from 'express';
import { pool } from '../db.js';

export const statsRouter = Router();

// Sums, shares and percentages are all computed by PostgreSQL on NUMERIC
// values, so no amount goes through JavaScript floating-point arithmetic.
// The date range in the join (not in WHERE) keeps the categories with
// nothing spent in the month.
const SPENDING_BY_CATEGORY = `
  SELECT id, name, spent,
    COALESCE(ROUND(100 * spent / NULLIF(SUM(spent) OVER (), 0), 2), 0) AS share,
    monthly_limit - spent AS remaining,
    ROUND(100 * spent / monthly_limit, 2) AS percent_used
  FROM (
    SELECT c.id, c.name, c.monthly_limit, COALESCE(SUM(t.amount), 0) AS spent
    FROM categories c
    LEFT JOIN transactions t
      ON t.category_id = c.id
      AND t.date >= $2::date
      AND t.date < $2::date + interval '1 month'
    WHERE c.user_id = $1 AND c.kind = 'expense'
    GROUP BY c.id
  ) AS spending
  ORDER BY spent DESC, name`;

statsRouter.get('/by-category', async (req, res) => {
  const { rows } = await pool.query(SPENDING_BY_CATEGORY, [
    req.userId,
    `${req.query.month}-01`,
  ]);
  res.json(
    rows.map((row) => {
      const spending = {
        categoryId: row.id,
        name: row.name,
        spent: Number(row.spent),
        share: Number(row.share),
      };
      // remaining is null when the category has no monthly limit
      if (row.remaining !== null) {
        spending.remaining = Number(row.remaining);
        spending.percentUsed = Number(row.percent_used);
      }
      return spending;
    }),
  );
});

// One row per month, from the oldest to the current one. The months come from
// generate_series, so those without a transaction appear with zeros. Sums and
// the net are computed by PostgreSQL on NUMERIC values, like above. The type
// of a transaction is the kind of its category.
const MONTHLY_STATISTICS = `
  SELECT to_char(month, 'YYYY-MM') AS month, income, expenses,
    income - expenses AS net
  FROM (
    SELECT m.month,
      COALESCE(SUM(t.amount) FILTER (WHERE c.kind = 'income'), 0) AS income,
      COALESCE(SUM(t.amount) FILTER (WHERE c.kind = 'expense'), 0) AS expenses
    FROM (
      SELECT d::date AS month
      FROM generate_series(
        date_trunc('month', CURRENT_DATE)::timestamp - ($2::int - 1) * interval '1 month',
        date_trunc('month', CURRENT_DATE)::timestamp,
        interval '1 month'
      ) AS d
    ) AS m
    LEFT JOIN transactions t
      ON t.user_id = $1
      AND t.date >= m.month
      AND t.date < m.month + interval '1 month'
    LEFT JOIN categories c ON c.id = t.category_id
    GROUP BY m.month
  ) AS totals
  ORDER BY month`;

statsRouter.get('/monthly', async (req, res) => {
  const { rows } = await pool.query(MONTHLY_STATISTICS, [
    req.userId,
    req.query.months,
  ]);
  res.json(
    rows.map((row) => ({
      month: row.month,
      income: Number(row.income),
      expenses: Number(row.expenses),
      net: Number(row.net),
    })),
  );
});
