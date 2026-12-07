import assert from 'node:assert';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp } from '../src/server.js';
import { signAccessToken } from '../src/tokens.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';

const app = createApp();

// Rows are inserted directly in the database: the routes that create
// categories and transactions come in other tickets.
async function createUser(email) {
  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, repeat('x', 60)) RETURNING id",
    [email],
  );
  return rows[0].id;
}

async function createCategory(userId, name, kind, monthlyLimit = null) {
  const { rows } = await pool.query(
    'INSERT INTO categories (user_id, name, kind, monthly_limit) VALUES ($1, $2, $3, $4) RETURNING id',
    [userId, name, kind, monthlyLimit],
  );
  return rows[0].id;
}

async function createTransaction(userId, categoryId, amount, date) {
  await pool.query(
    "INSERT INTO transactions (user_id, category_id, amount, date, label) VALUES ($1, $2, $3, $4, 'test')",
    [userId, categoryId, amount, date],
  );
}

describe('GET /stats/by-category', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'stats-test%'");
  const getStats = (query) =>
    request(app)
      .get('/api/v1/stats/by-category')
      .query(query)
      .auth(token, { type: 'bearer' });

  let userId;
  let token;

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(async function () {
    userId = await createUser('stats-test@example.com');
    token = signAccessToken(userId);
  });
  afterEach(cleanUp);

  it("returns the amount spent and the share of the month's expenses for each expense category", async function () {
    const food = await createCategory(userId, 'Food', 'expense');
    const rent = await createCategory(userId, 'Rent', 'expense');
    const salary = await createCategory(userId, 'Salary', 'income');
    // first and last day of the month; in JavaScript, 0.1 + 0.2 gives 0.30000000000000004
    await createTransaction(userId, food, '0.10', '2026-10-01');
    await createTransaction(userId, food, '0.20', '2026-10-31');
    await createTransaction(userId, rent, '0.70', '2026-10-05');
    // left out: an income, and expenses of the months before and after
    await createTransaction(userId, salary, '1000.00', '2026-10-05');
    await createTransaction(userId, food, '50.00', '2026-09-30');
    await createTransaction(userId, food, '50.00', '2026-11-01');
    // left out: another user's expense
    const otherId = await createUser('stats-test-other@example.com');
    const otherFood = await createCategory(otherId, 'Food', 'expense');
    await createTransaction(otherId, otherFood, '100.00', '2026-10-05');

    const res = await getStats({ month: '2026-10' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, [
      { categoryId: rent, name: 'Rent', spent: 0.7, share: 70 },
      { categoryId: food, name: 'Food', spent: 0.3, share: 30 },
    ]);
  });

  it('adds the remaining amount and the percentage used for categories with a monthly limit', async function () {
    const food = await createCategory(userId, 'Food', 'expense', '200.00');
    const fun = await createCategory(userId, 'Fun', 'expense', '50.00');
    const rent = await createCategory(userId, 'Rent', 'expense');
    await createTransaction(userId, food, '150.00', '2026-10-05');
    await createTransaction(userId, fun, '60.50', '2026-10-05');
    await createTransaction(userId, rent, '789.50', '2026-10-05');

    const res = await getStats({ month: '2026-10' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, [
      { categoryId: rent, name: 'Rent', spent: 789.5, share: 78.95 },
      {
        categoryId: food,
        name: 'Food',
        spent: 150,
        share: 15,
        remaining: 50,
        percentUsed: 75,
      },
      // over budget
      {
        categoryId: fun,
        name: 'Fun',
        spent: 60.5,
        share: 6.05,
        remaining: -10.5,
        percentUsed: 121,
      },
    ]);
  });

  it('lists the categories with nothing spent, with a zero share when the month has no expenses', async function () {
    const food = await createCategory(userId, 'Food', 'expense', '200.00');
    const rent = await createCategory(userId, 'Rent', 'expense');

    const res = await getStats({ month: '2026-10' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, [
      {
        categoryId: food,
        name: 'Food',
        spent: 0,
        share: 0,
        remaining: 200,
        percentUsed: 0,
      },
      { categoryId: rent, name: 'Rent', spent: 0, share: 0 },
    ]);
  });

  it('rounds the share and the percentage used to two decimals, halves up', async function () {
    const food = await createCategory(userId, 'Food', 'expense', '30.00');
    const rent = await createCategory(userId, 'Rent', 'expense', '640.00');
    await createTransaction(userId, food, '10.00', '2026-10-05');
    await createTransaction(userId, rent, '20.00', '2026-10-05');

    const res = await getStats({ month: '2026-10' });
    const [rentStats, foodStats] = res.body;
    // 20 / 30 and 10 / 30
    assert.equal(rentStats.share, 66.67);
    assert.equal(foodStats.share, 33.33);
    // 20 / 640 = 3.125 %
    assert.equal(rentStats.percentUsed, 3.13);
    // 10 / 30
    assert.equal(foodStats.percentUsed, 33.33);
  });

  it('answers 400 when the month is missing or not YYYY-MM', async function () {
    for (const query of [{}, { month: '2026-13' }, { month: '2026-1' }]) {
      const res = await getStats(query);
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'month');
    }
  });
});

describe('GET /stats/monthly', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'stats-test%'");
  const getStats = (query) =>
    request(app)
      .get('/api/v1/stats/monthly')
      .query(query)
      .auth(token, { type: 'bearer' });
  // First and last day of the month `offset` months from the current one,
  // asked to the database so that "current" follows the same clock and
  // time zone as the route.
  async function monthOf(offset) {
    const { rows } = await pool.query(
      `SELECT to_char(first, 'YYYY-MM') AS month,
        first::text AS first,
        (first + interval '1 month' - interval '1 day')::date::text AS last
      FROM (SELECT (date_trunc('month', CURRENT_DATE) + $1 * interval '1 month')::date AS first) AS m`,
      [offset],
    );
    return rows[0];
  }

  let userId;
  let token;
  let food;
  let salary;

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(async function () {
    userId = await createUser('stats-test@example.com');
    token = signAccessToken(userId);
    food = await createCategory(userId, 'Food', 'expense');
    salary = await createCategory(userId, 'Salary', 'income');
  });
  afterEach(cleanUp);

  it('returns the income, expenses and net of the last 6 months by default, oldest first', async function () {
    const months = [];
    for (let offset = -5; offset <= 0; offset++)
      months.push(await monthOf(offset));

    const res = await getStats({});
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body,
      months.map(({ month }) => ({
        month,
        income: 0,
        expenses: 0,
        net: 0,
      })),
    );
  });

  it('sums the incomes and the expenses of each month, and subtracts them to get the net', async function () {
    const current = await monthOf(0);
    const previous = await monthOf(-1);
    // first and last day of the month; in JavaScript, 0.1 + 0.2 gives 0.30000000000000004
    await createTransaction(userId, salary, '0.10', current.first);
    await createTransaction(userId, salary, '0.20', current.last);
    await createTransaction(userId, food, '0.10', current.first);
    await createTransaction(userId, food, '0.05', current.last);
    // a month in deficit has a negative net
    await createTransaction(userId, salary, '100.00', previous.first);
    await createTransaction(userId, food, '250.50', previous.last);

    const res = await getStats({});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.slice(-2), [
      { month: previous.month, income: 100, expenses: 250.5, net: -150.5 },
      { month: current.month, income: 0.3, expenses: 0.15, net: 0.15 },
    ]);
    // the other months are empty
    for (const entry of res.body.slice(0, -2)) {
      assert.deepEqual([entry.income, entry.expenses, entry.net], [0, 0, 0]);
    }
  });

  it('returns the number of months asked for, the current one included', async function () {
    const current = await monthOf(0);
    const previous = await monthOf(-1);
    const res = await getStats({ months: 2 });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.map((entry) => entry.month),
      [previous.month, current.month],
    );

    const year = await getStats({ months: 12 });
    assert.equal(year.body.length, 12);
    assert.equal(year.body[0].month, (await monthOf(-11)).month);
  });

  it('leaves out the months outside the period and the transactions of other users', async function () {
    const current = await monthOf(0);
    const oldest = await monthOf(-2);
    await createTransaction(userId, food, '10.00', current.first);
    await createTransaction(userId, salary, '20.00', oldest.first);
    // just before the period, and the month after it
    await createTransaction(userId, food, '50.00', (await monthOf(-3)).last);
    await createTransaction(userId, salary, '50.00', (await monthOf(1)).first);
    // another user's transactions
    const otherId = await createUser('stats-test-other@example.com');
    const otherFood = await createCategory(otherId, 'Food', 'expense');
    await createTransaction(otherId, otherFood, '99.00', current.first);

    const res = await getStats({ months: 3 });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, [
      { month: oldest.month, income: 20, expenses: 0, net: 20 },
      {
        month: (await monthOf(-1)).month,
        income: 0,
        expenses: 0,
        net: 0,
      },
      { month: current.month, income: 0, expenses: 10, net: -10 },
    ]);
  });

  it('answers 400 when months is not an integer between 1 and 60', async function () {
    for (const months of [0, -1, 61, 1.5, 'abc']) {
      const res = await getStats({ months });
      assert.equal(res.status, 400, `months=${months}`);
      assert.equal(res.body.errors[0].field, 'months');
    }
  });
});
