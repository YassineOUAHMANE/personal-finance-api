import assert from 'node:assert';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp } from '../src/server.js';
import { signAccessToken } from '../src/tokens.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';

const app = createApp();

// Users and transactions are inserted directly in the database: their
// routes are not needed to test categories.
async function createUser(email) {
  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, repeat('x', 60)) RETURNING id",
    [email],
  );
  return rows[0].id;
}

async function createTransaction(userId, categoryId) {
  await pool.query(
    "INSERT INTO transactions (user_id, category_id, amount, date, label) VALUES ($1, $2, '10.00', '2026-10-05', 'test')",
    [userId, categoryId],
  );
}

describe('categories', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'categories-test%'");

  let userId;
  let token;

  const list = (query = {}, as = token) =>
    request(app)
      .get('/api/v1/categories')
      .query(query)
      .auth(as, { type: 'bearer' });
  const create = (body, as = token) =>
    request(app)
      .post('/api/v1/categories')
      .auth(as, { type: 'bearer' })
      .send(body);
  const update = (id, body, as = token) =>
    request(app)
      .patch(`/api/v1/categories/${id}`)
      .auth(as, { type: 'bearer' })
      .send(body);
  const remove = (id, as = token) =>
    request(app)
      .delete(`/api/v1/categories/${id}`)
      .auth(as, { type: 'bearer' });

  async function createCategory(body) {
    const res = await create(body);
    assert.equal(res.status, 201);
    return res.body.id;
  }

  async function listNames() {
    return (await list()).body.items.map((c) => c.name);
  }

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(async function () {
    userId = await createUser('categories-test@example.com');
    token = signAccessToken(userId);
  });
  afterEach(cleanUp);

  describe('POST /categories', function () {
    it('creates an expense category with a monthly limit', async function () {
      const res = await create({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300.5,
      });
      assert.equal(res.status, 201);
      const { id, ...category } = res.body;
      assert.equal(res.headers.location, `/api/v1/categories/${id}`);
      assert.deepEqual(category, {
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300.5,
      });
    });

    it('creates a category without a monthly limit', async function () {
      const res = await create({ name: 'Salary', kind: 'income' });
      assert.equal(res.status, 201);
      assert.equal(res.body.monthlyLimit, null);
    });

    it('answers 400 to a monthly limit with more than two decimal places', async function () {
      const res = await create({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300.555,
      });
      assert.equal(res.status, 400);
      assert.deepEqual(res.body.errors, [
        {
          field: 'monthlyLimit',
          message: 'must have at most two decimal places',
        },
      ]);
      assert.deepEqual(await listNames(), []);
    });

    it('answers 400 to a monthly limit the database cannot hold', async function () {
      const res = await create({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 10000000000,
      });
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'monthlyLimit');
    });

    it('answers 422 to a monthly limit on an income category', async function () {
      const res = await create({
        name: 'Salary',
        kind: 'income',
        monthlyLimit: 100,
      });
      assert.equal(res.status, 422);
      assert.equal(
        res.body.message,
        'Only expense categories can have a monthly limit',
      );
      assert.deepEqual(await listNames(), []);
    });

    it('answers 409 when the name is already used', async function () {
      await createCategory({ name: 'Food', kind: 'expense' });
      const res = await create({ name: 'Food', kind: 'income' });
      assert.equal(res.status, 409);
      assert.equal(res.body.message, 'Category name already used');
    });

    it('lets two users use the same name', async function () {
      const otherId = await createUser('categories-test-other@example.com');
      await createCategory({ name: 'Food', kind: 'expense' });
      const res = await create(
        { name: 'Food', kind: 'expense' },
        signAccessToken(otherId),
      );
      assert.equal(res.status, 201);
    });

    it('answers 401 to a token whose account was deleted', async function () {
      await pool.query('DELETE FROM users WHERE id = $1', [userId]);
      const res = await create({ name: 'Food', kind: 'expense' });
      assert.equal(res.status, 401);
    });
  });

  describe('GET /categories', function () {
    it('lists only my categories, sorted by name, with the total', async function () {
      const otherId = await createUser('categories-test-other@example.com');
      await create({ name: 'Rent', kind: 'expense' }, signAccessToken(otherId));
      const salary = await createCategory({ name: 'Salary', kind: 'income' });
      const food = await createCategory({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300,
      });

      const res = await list();
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        items: [
          { id: food, name: 'Food', kind: 'expense', monthlyLimit: 300 },
          { id: salary, name: 'Salary', kind: 'income', monthlyLimit: null },
        ],
        total: 2,
      });
    });

    it('returns one page with page and limit, and the total of all pages', async function () {
      for (const name of ['A', 'B', 'C']) {
        await createCategory({ name, kind: 'expense' });
      }
      const res = await list({ page: 2, limit: 2 });
      assert.equal(res.status, 200);
      assert.equal(res.body.total, 3);
      assert.deepEqual(
        res.body.items.map((c) => c.name),
        ['C'],
      );
    });
  });

  describe('PATCH /categories/{id}', function () {
    it('renames a category and changes its monthly limit', async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      const res = await update(id, { name: 'Groceries', monthlyLimit: 250 });
      assert.equal(res.status, 204);

      const [category] = (await list()).body.items;
      assert.deepEqual(category, {
        id,
        name: 'Groceries',
        kind: 'expense',
        monthlyLimit: 250,
      });
    });

    it('keeps the fields that are left out, and removes the limit when it is null', async function () {
      const id = await createCategory({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300,
      });

      await update(id, { name: 'Groceries' });
      assert.equal((await list()).body.items[0].monthlyLimit, 300);

      await update(id, { monthlyLimit: null });
      assert.deepEqual((await list()).body.items[0], {
        id,
        name: 'Groceries',
        kind: 'expense',
        monthlyLimit: null,
      });
    });

    it('refuses to change the kind', async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      const res = await update(id, { kind: 'income' });
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'kind');
    });

    it('answers 400 to a monthly limit with more than two decimal places, and keeps the old one', async function () {
      const id = await createCategory({
        name: 'Food',
        kind: 'expense',
        monthlyLimit: 300,
      });
      const res = await update(id, { monthlyLimit: 250.555 });
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'monthlyLimit');
      assert.equal((await list()).body.items[0].monthlyLimit, 300);
    });

    it('answers 422 to a monthly limit on an income category', async function () {
      const id = await createCategory({ name: 'Salary', kind: 'income' });
      const res = await update(id, { monthlyLimit: 100 });
      assert.equal(res.status, 422);
      assert.equal(
        res.body.message,
        'Only expense categories can have a monthly limit',
      );
    });

    it('answers 409 when the new name is already used', async function () {
      await createCategory({ name: 'Food', kind: 'expense' });
      const id = await createCategory({ name: 'Rent', kind: 'expense' });
      const res = await update(id, { name: 'Food' });
      assert.equal(res.status, 409);
      assert.equal(res.body.message, 'Category name already used');
    });

    it("answers 404 to another user's category", async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      const otherToken = signAccessToken(
        await createUser('categories-test-other@example.com'),
      );
      const res = await update(id, { name: 'Mine' }, otherToken);
      assert.equal(res.status, 404);
      assert.deepEqual(await listNames(), ['Food']);
    });
  });

  describe('DELETE /categories/{id}', function () {
    it('deletes a category', async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      const res = await remove(id);
      assert.equal(res.status, 204);
      assert.deepEqual(await listNames(), []);
    });

    it('answers 409 while transactions still use the category', async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      await createTransaction(userId, id);
      const res = await remove(id);
      assert.equal(res.status, 409);
      assert.equal(res.body.message, 'Category still used by transactions');
      assert.deepEqual(await listNames(), ['Food']);
    });

    it("answers 404 to another user's category", async function () {
      const id = await createCategory({ name: 'Food', kind: 'expense' });
      const otherToken = signAccessToken(
        await createUser('categories-test-other@example.com'),
      );
      const res = await remove(id, otherToken);
      assert.equal(res.status, 404);
      assert.deepEqual(await listNames(), ['Food']);
    });
  });
});
