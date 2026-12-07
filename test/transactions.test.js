import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp } from '../src/server.js';
import { signAccessToken } from '../src/tokens.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';

const app = createApp();

// Users and categories are inserted directly in the database: their routes
// are not needed to test transactions.
async function createUser(email) {
  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, repeat('x', 60)) RETURNING id",
    [email],
  );
  return rows[0].id;
}

async function createCategory(userId, name, kind) {
  const { rows } = await pool.query(
    'INSERT INTO categories (user_id, name, kind) VALUES ($1, $2, $3) RETURNING id',
    [userId, name, kind],
  );
  return rows[0].id;
}

describe('transactions', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'transactions-test%'");

  let userId;
  let token;
  let food; // an expense category of the user
  let salary; // an income category of the user

  const list = (query = {}, as = token) =>
    request(app)
      .get('/api/v1/transactions')
      .query(query)
      .auth(as, { type: 'bearer' });
  const create = (body, as = token) =>
    request(app)
      .post('/api/v1/transactions')
      .auth(as, { type: 'bearer' })
      .send(body);
  const read = (id, as = token) =>
    request(app).get(`/api/v1/transactions/${id}`).auth(as, { type: 'bearer' });
  const update = (id, body, as = token) =>
    request(app)
      .patch(`/api/v1/transactions/${id}`)
      .auth(as, { type: 'bearer' })
      .send(body);
  const remove = (id, as = token) =>
    request(app)
      .delete(`/api/v1/transactions/${id}`)
      .auth(as, { type: 'bearer' });

  const transactionBody = (overrides = {}) => ({
    amount: 20.35,
    date: '2026-10-05',
    label: 'Groceries',
    categoryId: food,
    ...overrides,
  });

  async function createTransaction(overrides) {
    const res = await create(transactionBody(overrides));
    assert.equal(res.status, 201);
    return res.body;
  }

  async function listLabels(query) {
    return (await list(query)).body.items.map((t) => t.label);
  }

  async function createOtherUser() {
    const otherId = await createUser('transactions-test-other@example.com');
    return {
      id: otherId,
      token: signAccessToken(otherId),
      food: await createCategory(otherId, 'Food', 'expense'),
    };
  }

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(async function () {
    userId = await createUser('transactions-test@example.com');
    token = signAccessToken(userId);
    food = await createCategory(userId, 'Food', 'expense');
    salary = await createCategory(userId, 'Salary', 'income');
  });
  afterEach(cleanUp);

  describe('POST /transactions', function () {
    it('creates a transaction and answers it', async function () {
      const res = await create(transactionBody());
      assert.equal(res.status, 201);
      const { id, ...transaction } = res.body;
      assert.equal(res.headers.location, `/api/v1/transactions/${id}`);
      assert.deepEqual(transaction, {
        amount: 20.35,
        date: '2026-10-05',
        label: 'Groceries',
        categoryId: food,
        type: 'expense',
      });
    });

    it('takes the type from the kind of the category', async function () {
      const income = await createTransaction({ categoryId: salary });
      assert.equal(income.type, 'income');
      const expense = await createTransaction({ categoryId: food });
      assert.equal(expense.type, 'expense');
    });

    it('stores the amount exactly, so that sums have no rounding error', async function () {
      await createTransaction({ amount: 0.1 });
      await createTransaction({ amount: 0.2 });
      await createTransaction({ amount: 20.35 });
      const { rows } = await pool.query(
        `SELECT array_agg(amount::text ORDER BY amount) AS amounts,
                SUM(amount)::text AS total
         FROM transactions WHERE user_id = $1`,
        [userId],
      );
      assert.deepEqual(rows[0].amounts, ['0.10', '0.20', '20.35']);
      assert.equal(rows[0].total, '20.65');
    });

    it('accepts amounts with zero, one or two decimal places', async function () {
      for (const amount of [10, 10.5, 10.55]) {
        const transaction = await createTransaction({ amount });
        assert.equal(transaction.amount, amount);
      }
    });

    it('accepts the largest amount a NUMERIC(12,2) column can hold', async function () {
      const transaction = await createTransaction({ amount: 9999999999.99 });
      assert.equal(transaction.amount, 9999999999.99);
    });

    it('answers 400 to an amount with more than two decimal places', async function () {
      for (const amount of [20.355, 1.005, 0.015, 10.001]) {
        const res = await create(transactionBody({ amount }));
        assert.equal(res.status, 400, String(amount));
        assert.deepEqual(res.body.errors, [
          { field: 'amount', message: 'must have at most two decimal places' },
        ]);
      }
      assert.equal((await list()).body.total, 0);
    });

    it('answers 400 to an amount that is zero, negative or too large', async function () {
      for (const amount of [0, -5, 10000000000]) {
        const res = await create(transactionBody({ amount }));
        assert.equal(res.status, 400, String(amount));
        assert.equal(res.body.errors[0].field, 'amount');
      }
      assert.equal((await list()).body.total, 0);
    });

    it('answers 400 to a body that does not match the schema', async function () {
      const invalid = {
        'a missing label': { label: undefined },
        'an empty label': { label: '' },
        'a label of 101 characters': { label: 'x'.repeat(101) },
        'an amount written as text': { amount: '20.35' },
        'a date that does not exist': { date: '2026-02-30' },
        'a date that is not ISO 8601': { date: '05/10/2026' },
        'a category id that is not a UUID': { categoryId: 'food' },
      };
      for (const [name, overrides] of Object.entries(invalid)) {
        const res = await create(transactionBody(overrides));
        assert.equal(res.status, 400, name);
        assert.ok(res.body.errors.length > 0, name);
      }
    });

    it('refuses the fields it computes itself', async function () {
      const res = await create(transactionBody({ type: 'income' }));
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'type');
    });

    it("answers 404 to another user's category", async function () {
      const other = await createOtherUser();
      const res = await create(transactionBody({ categoryId: other.food }));
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, {
        status: 404,
        message: 'Resource not found',
      });
      assert.equal((await list()).body.total, 0);
    });

    it('answers 404 to a category that does not exist', async function () {
      const res = await create(transactionBody({ categoryId: randomUUID() }));
      assert.equal(res.status, 404);
    });

    it('answers 401 to a token whose account was deleted', async function () {
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
      const res = await create(transactionBody());
      assert.equal(res.status, 401);
    });
  });

  describe('GET /transactions', function () {
    it('lists only my transactions, newest first, with the total', async function () {
      const other = await createOtherUser();
      await create(
        transactionBody({ categoryId: other.food, label: 'Not mine' }),
        other.token,
      );
      const oct2 = await createTransaction({ date: '2026-10-02', label: 'b' });
      const oct3 = await createTransaction({
        date: '2026-10-03',
        label: 'c',
        amount: 1500,
        categoryId: salary,
      });
      const oct1 = await createTransaction({ date: '2026-10-01', label: 'a' });

      const res = await list();
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { items: [oct3, oct2, oct1], total: 3 });
      assert.deepEqual(res.body.items[0], {
        id: oct3.id,
        amount: 1500,
        date: '2026-10-03',
        label: 'c',
        categoryId: salary,
        type: 'income',
      });
    });

    it('returns an empty list when there is no transaction', async function () {
      const res = await list();
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { items: [], total: 0 });
    });

    it('filters by date range, both ends included', async function () {
      for (const date of [
        '2026-09-30',
        '2026-10-01',
        '2026-10-15',
        '2026-10-31',
        '2026-11-01',
      ]) {
        await createTransaction({ date, label: date });
      }
      assert.deepEqual(
        await listLabels({ from: '2026-10-01', to: '2026-10-31' }),
        ['2026-10-31', '2026-10-15', '2026-10-01'],
      );
      assert.deepEqual(await listLabels({ from: '2026-10-31' }), [
        '2026-11-01',
        '2026-10-31',
      ]);
      assert.deepEqual(await listLabels({ to: '2026-09-30' }), ['2026-09-30']);
    });

    it('filters by type', async function () {
      await createTransaction({ label: 'lunch' });
      await createTransaction({ label: 'pay', categoryId: salary });
      assert.deepEqual(await listLabels({ type: 'income' }), ['pay']);
      assert.deepEqual(await listLabels({ type: 'expense' }), ['lunch']);
    });

    it('filters by category', async function () {
      const rent = await createCategory(userId, 'Rent', 'expense');
      await createTransaction({ label: 'lunch' });
      await createTransaction({ label: 'october rent', categoryId: rent });
      assert.deepEqual(await listLabels({ categoryId: rent }), [
        'october rent',
      ]);
    });

    it('combines the filters, and counts only the matching transactions', async function () {
      await createTransaction({ date: '2026-10-01', label: 'old lunch' });
      await createTransaction({ date: '2026-10-20', label: 'new lunch' });
      await createTransaction({
        date: '2026-10-20',
        label: 'pay',
        categoryId: salary,
      });
      const res = await list({
        from: '2026-10-10',
        type: 'expense',
        categoryId: food,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 1);
      assert.deepEqual(
        res.body.items.map((t) => t.label),
        ['new lunch'],
      );
    });

    it("finds nothing in another user's category", async function () {
      const other = await createOtherUser();
      await create(transactionBody({ categoryId: other.food }), other.token);
      const res = await list({ categoryId: other.food });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { items: [], total: 0 });
    });

    it('returns one page with page and limit, and the total of all pages', async function () {
      for (const day of ['01', '02', '03', '04', '05']) {
        await createTransaction({ date: `2026-10-${day}`, label: day });
      }
      const second = await list({ page: 2, limit: 2 });
      assert.equal(second.status, 200);
      assert.equal(second.body.total, 5);
      assert.deepEqual(
        second.body.items.map((t) => t.label),
        ['03', '02'],
      );
      assert.deepEqual(await listLabels({ page: 3, limit: 2 }), ['01']);
      const beyond = await list({ page: 4, limit: 2 });
      assert.deepEqual(beyond.body, { items: [], total: 5 });
    });

    it('never repeats or skips a transaction of the same day between pages', async function () {
      for (const label of ['a', 'b', 'c']) {
        await createTransaction({ date: '2026-10-05', label });
      }
      const seen = [];
      for (const page of [1, 2, 3]) {
        const res = await list({ page, limit: 1 });
        seen.push(...res.body.items.map((t) => t.id));
      }
      assert.equal(new Set(seen).size, 3);
    });

    it('returns 20 transactions by default and up to 100', async function () {
      await pool.query(
        `INSERT INTO transactions (user_id, category_id, amount, date, label)
         SELECT $1::uuid, $2::uuid, 1, DATE '2026-01-01' + n, 'bulk'
         FROM generate_series(1, 105) AS n`,
        [userId, food],
      );
      const byDefault = await list();
      assert.equal(byDefault.body.items.length, 20);
      assert.equal(byDefault.body.total, 105);
      const largest = await list({ limit: 100 });
      assert.equal(largest.body.items.length, 100);
    });

    it('answers 400 to a limit above 100, and to a page below 1', async function () {
      assert.equal((await list({ limit: 101 })).status, 400);
      assert.equal((await list({ limit: 0 })).status, 400);
      assert.equal((await list({ page: 0 })).status, 400);
    });

    it('answers 400 to a parameter it does not know or cannot read', async function () {
      for (const query of [
        { sort: 'amount' },
        { from: '2026-13-01' },
        { to: 'yesterday' },
        { type: 'savings' },
        { categoryId: 'food' },
      ]) {
        const res = await list(query);
        assert.equal(res.status, 400, JSON.stringify(query));
        assert.ok(res.body.errors.length > 0);
      }
    });
  });

  describe('GET /transactions/{id}', function () {
    it('returns the transaction', async function () {
      const created = await createTransaction({ categoryId: salary });
      const res = await read(created.id);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, created);
    });

    it("answers 404 to another user's transaction", async function () {
      const created = await createTransaction();
      const other = await createOtherUser();
      const res = await read(created.id, other.token);
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, {
        status: 404,
        message: 'Resource not found',
      });
    });

    it('answers 404 to a transaction that does not exist', async function () {
      const res = await read(randomUUID());
      assert.equal(res.status, 404);
    });

    it('answers 400 to an id that is not a UUID', async function () {
      const res = await read('not-a-uuid');
      assert.equal(res.status, 400);
    });
  });

  describe('PATCH /transactions/{id}', function () {
    it('updates every field', async function () {
      const { id } = await createTransaction();
      const res = await update(id, {
        amount: 1500,
        date: '2026-11-01',
        label: 'Pay',
        categoryId: salary,
      });
      assert.equal(res.status, 204);
      assert.deepEqual((await read(id)).body, {
        id,
        amount: 1500,
        date: '2026-11-01',
        label: 'Pay',
        categoryId: salary,
        type: 'income',
      });
    });

    it('keeps the fields that are left out', async function () {
      const created = await createTransaction();
      const res = await update(created.id, { label: 'Dinner' });
      assert.equal(res.status, 204);
      assert.deepEqual((await read(created.id)).body, {
        ...created,
        label: 'Dinner',
      });
    });

    it('changes the type when the category changes', async function () {
      const { id } = await createTransaction({ categoryId: food });
      await update(id, { categoryId: salary });
      assert.equal((await read(id)).body.type, 'income');
      await update(id, { categoryId: food });
      assert.equal((await read(id)).body.type, 'expense');
    });

    it('stores a changed amount exactly', async function () {
      const { id } = await createTransaction();
      await update(id, { amount: 0.3 });
      const { rows } = await pool.query(
        'SELECT amount::text AS amount FROM transactions WHERE id = $1',
        [id],
      );
      assert.equal(rows[0].amount, '0.30');
    });

    it('answers 400 to an amount with more than two decimal places', async function () {
      const created = await createTransaction();
      const res = await update(created.id, { amount: 20.355 });
      assert.equal(res.status, 400);
      assert.deepEqual(res.body.errors, [
        { field: 'amount', message: 'must have at most two decimal places' },
      ]);
      assert.deepEqual((await read(created.id)).body, created);
    });

    it('answers 400 to an empty body or to a field that cannot change', async function () {
      const { id } = await createTransaction();
      for (const body of [{}, { type: 'income' }, { id: randomUUID() }]) {
        const res = await update(id, body);
        assert.equal(res.status, 400, JSON.stringify(body));
      }
    });

    it("answers 404 to another user's transaction, and leaves it unchanged", async function () {
      const created = await createTransaction();
      const other = await createOtherUser();
      const res = await update(created.id, { label: 'Mine now' }, other.token);
      assert.equal(res.status, 404);
      assert.deepEqual((await read(created.id)).body, created);
    });

    it("answers 404 to another user's category, and leaves the transaction unchanged", async function () {
      const created = await createTransaction();
      const other = await createOtherUser();
      const res = await update(created.id, { categoryId: other.food });
      assert.equal(res.status, 404);
      assert.deepEqual((await read(created.id)).body, created);
    });

    it('answers 404 to a category that does not exist', async function () {
      const { id } = await createTransaction();
      const res = await update(id, { categoryId: randomUUID() });
      assert.equal(res.status, 404);
    });

    it('answers 404 to a transaction that does not exist', async function () {
      const res = await update(randomUUID(), { label: 'Nothing' });
      assert.equal(res.status, 404);
    });
  });

  describe('DELETE /transactions/{id}', function () {
    it('deletes a transaction', async function () {
      const { id } = await createTransaction();
      const res = await remove(id);
      assert.equal(res.status, 204);
      assert.equal((await read(id)).status, 404);
      assert.equal((await list()).body.total, 0);
    });

    it("answers 404 to another user's transaction, and keeps it", async function () {
      const created = await createTransaction();
      const other = await createOtherUser();
      const res = await remove(created.id, other.token);
      assert.equal(res.status, 404);
      assert.deepEqual((await read(created.id)).body, created);
    });

    it('answers 404 to a transaction that is already deleted', async function () {
      const { id } = await createTransaction();
      await remove(id);
      const res = await remove(id);
      assert.equal(res.status, 404);
    });
  });
});
