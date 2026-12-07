import assert from 'node:assert';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp } from '../src/server.js';
import { signAccessToken } from '../src/tokens.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';

const app = createApp();

// Rows are inserted directly in the database: the routes that create
// categories and transactions come in other tickets.
async function createUser(email, startingBalance = '0') {
  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash, starting_balance) VALUES ($1, repeat('x', 60), $2) RETURNING id",
    [email, startingBalance],
  );
  return rows[0].id;
}

async function createCategory(userId, kind) {
  const { rows } = await pool.query(
    'INSERT INTO categories (user_id, name, kind) VALUES ($1, $2, $2) RETURNING id',
    [userId, kind],
  );
  return rows[0].id;
}

async function createTransaction(userId, categoryId, amount) {
  await pool.query(
    "INSERT INTO transactions (user_id, category_id, amount, date, label) VALUES ($1, $2, $3, '2026-10-05', 'test')",
    [userId, categoryId, amount],
  );
}

async function countRows(userId) {
  const { rows } = await pool.query(
    `SELECT
       (SELECT count(*) FROM users WHERE id = $1) AS users,
       (SELECT count(*) FROM categories WHERE user_id = $1) AS categories,
       (SELECT count(*) FROM transactions WHERE user_id = $1) AS transactions`,
    [userId],
  );
  return rows[0];
}

describe('GET, PATCH and DELETE /me', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'me-test%'");
  const getMe = (token) =>
    request(app).get('/api/v1/me').auth(token, { type: 'bearer' });
  const patchMe = (token, body) =>
    request(app).patch('/api/v1/me').auth(token, { type: 'bearer' }).send(body);
  const deleteMe = (token) =>
    request(app).delete('/api/v1/me').auth(token, { type: 'bearer' });

  let userId;
  let token;

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(async function () {
    userId = await createUser('me-test@example.com', '100.00');
    token = signAccessToken(userId);
  });
  afterEach(cleanUp);

  it('GET /me returns the profile with the starting balance plus incomes minus expenses', async function () {
    const salary = await createCategory(userId, 'income');
    const food = await createCategory(userId, 'expense');
    // in JavaScript, 100 + 0.2 - 0.1 gives 100.10000000000001
    await createTransaction(userId, salary, '0.20');
    await createTransaction(userId, food, '0.10');

    const res = await getMe(token);
    assert.equal(res.status, 200);
    const { createdAt, ...profile } = res.body;
    assert.ok(createdAt);
    assert.deepEqual(profile, {
      email: 'me-test@example.com',
      currency: 'EUR',
      startingBalance: 100,
      currentBalance: 100.1,
    });
  });

  it("GET /me ignores other users' transactions", async function () {
    const otherId = await createUser('me-test-other@example.com');
    const otherSalary = await createCategory(otherId, 'income');
    await createTransaction(otherId, otherSalary, '500.00');

    const res = await getMe(token);
    assert.equal(res.body.currentBalance, 100);
  });

  it('PATCH /me sets the starting balance, and the current balance follows', async function () {
    const res = await patchMe(token, { startingBalance: -20.35 });
    assert.equal(res.status, 204);

    const me = await getMe(token);
    assert.equal(me.body.startingBalance, -20.35);
    assert.equal(me.body.currentBalance, -20.35);
  });

  it('PATCH /me answers 400 to more than two decimal places, and keeps the starting balance', async function () {
    const res = await patchMe(token, { startingBalance: 10.555 });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors, [
      {
        field: 'startingBalance',
        message: 'must have at most two decimal places',
      },
    ]);
    assert.equal((await getMe(token)).body.startingBalance, 100);
  });

  it('PATCH /me stores a negative starting balance exactly', async function () {
    await patchMe(token, { startingBalance: -0.3 });
    const { rows } = await pool.query(
      'SELECT starting_balance::text AS balance FROM users WHERE id = $1',
      [userId],
    );
    assert.equal(rows[0].balance, '-0.30');
  });

  it('PATCH /me accepts the largest and the smallest balance the database can hold', async function () {
    for (const startingBalance of [9999999999.99, -9999999999.99]) {
      assert.equal((await patchMe(token, { startingBalance })).status, 204);
      assert.equal((await getMe(token)).body.startingBalance, startingBalance);
    }
  });

  it('PATCH /me answers 400 to a balance the database cannot hold', async function () {
    for (const startingBalance of [10000000000, -10000000000]) {
      const res = await patchMe(token, { startingBalance });
      assert.equal(res.status, 400, String(startingBalance));
      assert.equal(res.body.errors[0].field, 'startingBalance');
    }
  });

  it('PATCH /me refuses to change the currency', async function () {
    const res = await patchMe(token, { startingBalance: 0, currency: 'USD' });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].field, 'currency');
  });

  it('DELETE /me answers 204 and leaves no row of the user, but keeps other users', async function () {
    const food = await createCategory(userId, 'expense');
    await createTransaction(userId, food, '12.00');
    const otherId = await createUser('me-test-other@example.com');
    const otherFood = await createCategory(otherId, 'expense');
    await createTransaction(otherId, otherFood, '12.00');

    const res = await deleteMe(token);
    assert.equal(res.status, 204);
    assert.deepEqual(await countRows(userId), {
      users: '0',
      categories: '0',
      transactions: '0',
    });
    assert.deepEqual(await countRows(otherId), {
      users: '1',
      categories: '1',
      transactions: '1',
    });
  });

  it('answers 401 to a token whose account was deleted', async function () {
    await deleteMe(token);
    assert.equal((await getMe(token)).status, 401);
    assert.equal((await patchMe(token, { startingBalance: 0 })).status, 401);
    assert.equal((await deleteMe(token)).status, 401);
  });
});
