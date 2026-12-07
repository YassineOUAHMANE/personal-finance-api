import assert from 'node:assert';
import pg from 'pg';

describe('database schema', function () {
  let client;

  before(async function () {
    if (!process.env.DATABASE_URL) {
      // skip these tests if DATABASE_URL is not set
      this.skip();
    }
    client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });

  after(async function () {
    if (client) {
      await client.end();
    }
  });

  // Each test runs in a transaction that is rolled back, so the database stays clean
  beforeEach(() => client.query('BEGIN'));
  afterEach(() => client.query('ROLLBACK'));

  async function createUser(email = 'ahmad@example.com') {
    const { rows } = await client.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, repeat('x', 60)) RETURNING id",
      [email],
    );
    return rows[0].id;
  }

  async function createCategory(userId, name, kind = 'expense', limit = null) {
    const { rows } = await client.query(
      'INSERT INTO categories (user_id, name, kind, monthly_limit) VALUES ($1, $2, $3, $4) RETURNING id',
      [userId, name, kind, limit],
    );
    return rows[0].id;
  }

  async function createTransaction(userId, categoryId, amount = '10.00') {
    await client.query(
      "INSERT INTO transactions (user_id, category_id, amount, date, label) VALUES ($1, $2, $3, '2026-10-05', 'test')",
      [userId, categoryId, amount],
    );
  }

  // The savepoint keeps the transaction usable after an expected failure.
  async function assertFails(code, fn) {
    await client.query('SAVEPOINT before_failure');
    await assert.rejects(fn, (err) => err.code === code);
    await client.query('ROLLBACK TO SAVEPOINT before_failure');
  }

  // PostgreSQL error codes we will use to validate behavior

  // unique rule was broken
  const UNIQUE_VIOLATION = '23505';

  // foreign key rule was broken
  const FOREIGN_KEY_VIOLATION = '23503';

  //check rule was broken
  const CHECK_VIOLATION = '23514';

  describe('amounts', function () {
    it('stores every money column as an exact decimal with two places', async function () {
      const { rows } = await client.query(`
        SELECT table_name, column_name, numeric_precision, numeric_scale
        FROM information_schema.columns
        WHERE (table_name, column_name) IN
          (('users', 'starting_balance'), ('categories', 'monthly_limit'), ('transactions', 'amount'))
      `);
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.equal(row.numeric_precision, 12, row.column_name);
        assert.equal(row.numeric_scale, 2, row.column_name);
      }
    });

    it('adds amounts exactly in SQL (0.10 + 0.20 gives 0.30)', async function () {
      const userId = await createUser();
      const categoryId = await createCategory(userId, 'Food');
      await createTransaction(userId, categoryId, '0.10');
      await createTransaction(userId, categoryId, '0.20');
      const { rows } = await client.query(
        'SELECT SUM(amount) AS total FROM transactions WHERE user_id = $1',
        [userId],
      );
      assert.equal(rows[0].total, '0.30');
    });

    it('rejects a transaction whose amount is zero or negative', async function () {
      const userId = await createUser();
      const categoryId = await createCategory(userId, 'Food');
      await assertFails(CHECK_VIOLATION, () =>
        createTransaction(userId, categoryId, '0'),
      );
      await assertFails(CHECK_VIOLATION, () =>
        createTransaction(userId, categoryId, '-5.00'),
      );
    });
  });

  describe('integrity rules', function () {
    it('gives a new user the default currency, starting balance and creation date', async function () {
      const userId = await createUser();
      const { rows } = await client.query(
        'SELECT currency, starting_balance, created_at FROM users WHERE id = $1',
        [userId],
      );
      assert.equal(rows[0].currency, 'EUR');
      assert.equal(rows[0].starting_balance, '0.00');
      assert.ok(rows[0].created_at);
    });

    it('rejects a second user with the same email', async function () {
      await createUser('ahmad@example.com');
      await assertFails(UNIQUE_VIOLATION, () =>
        createUser('ahmad@example.com'),
      );
    });

    it('rejects an email that is not in lowercase', async function () {
      await assertFails(CHECK_VIOLATION, () => createUser('ahmad@Example.com'));
    });

    it('rejects a duplicate category name for one user but allows it for another user', async function () {
      const ahmad = await createUser('ahmad@example.com');
      const jack = await createUser('jack@example.com');
      await createCategory(ahmad, 'Food');
      await createCategory(jack, 'Food');
      await assertFails(UNIQUE_VIOLATION, () => createCategory(ahmad, 'Food'));
    });

    it('rejects a category kind other than income or expense', async function () {
      const userId = await createUser();
      await assertFails(CHECK_VIOLATION, () =>
        createCategory(userId, 'Odd', 'savings'),
      );
    });

    it('accepts a monthly limit only on an expense category and only above zero', async function () {
      const userId = await createUser();
      await createCategory(userId, 'Food', 'expense', '200.00');
      await assertFails(CHECK_VIOLATION, () =>
        createCategory(userId, 'Salary', 'income', '100.00'),
      );
      await assertFails(CHECK_VIOLATION, () =>
        createCategory(userId, 'Rent', 'expense', '0'),
      );
    });

    it('rejects a transaction whose category belongs to another user', async function () {
      const ahmad = await createUser('ahmad@example.com');
      const jack = await createUser('jack@example.com');
      const jacksCategory = await createCategory(jack, 'Food');
      await assertFails(FOREIGN_KEY_VIOLATION, () =>
        createTransaction(ahmad, jacksCategory),
      );
    });

    it('refuses to delete a category that is still used by a transaction', async function () {
      const userId = await createUser();
      const categoryId = await createCategory(userId, 'Food');
      await createTransaction(userId, categoryId);
      await assertFails(FOREIGN_KEY_VIOLATION, () =>
        client.query('DELETE FROM categories WHERE id = $1', [categoryId]),
      );
    });

    it('deletes a category that no transaction uses', async function () {
      const userId = await createUser();
      const categoryId = await createCategory(userId, 'Food');
      const res = await client.query('DELETE FROM categories WHERE id = $1', [
        categoryId,
      ]);
      assert.equal(res.rowCount, 1);
    });

    it('deletes the categories and transactions of a deleted user and leaves other users untouched', async function () {
      const ahmad = await createUser('ahmad@example.com');
      const jack = await createUser('jack@example.com');
      const ahmadsCategory = await createCategory(ahmad, 'Food');
      const jacksCategory = await createCategory(jack, 'Food');
      await createTransaction(ahmad, ahmadsCategory);
      await createTransaction(jack, jacksCategory);

      await client.query('DELETE FROM users WHERE id = $1', [ahmad]);

      const owned = await client.query(
        `SELECT
           (SELECT count(*) FROM categories WHERE user_id = $1) AS categories,
           (SELECT count(*) FROM transactions WHERE user_id = $1) AS transactions`,
        [ahmad],
      );
      assert.equal(owned.rows[0].categories, '0');
      assert.equal(owned.rows[0].transactions, '0');

      const others = await client.query(
        'SELECT count(*) FROM transactions WHERE user_id = $1',
        [jack],
      );
      assert.equal(others.rows[0].count, '1');
    });
  });

  describe('indexes', function () {
    it('indexes transactions on (user_id, date) and on category_id', async function () {
      const { rows } = await client.query(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'transactions'",
      );
      const definitions = rows.map((row) => row.indexdef);
      assert.ok(
        definitions.some((def) => def.includes('(user_id, date)')),
        'missing index on (user_id, date)',
      );
      assert.ok(
        definitions.some((def) => def.includes('(category_id)')),
        'missing index on (category_id)',
      );
    });
  });
});
