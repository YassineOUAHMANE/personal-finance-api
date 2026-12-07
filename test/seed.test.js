import assert from 'node:assert';
import pg from 'pg';
import {
  SEED_EMAILS,
  SEED_PASSWORD,
  TRANSACTIONS_PER_USER,
  USER_COUNT,
  buildDataset,
  formatCents,
} from '../scripts/seed/dataset.js';
import { hashSeedPassword, seedDatabase } from '../scripts/seed/database.js';
import { verifyPassword } from '../src/passwords.js';

const REFERENCE_DATE = '2026-10-31';

describe('seed dataset', function () {
  const dataset = buildDataset({ referenceDate: REFERENCE_DATE });

  const byUser = (rows) =>
    Map.groupBy(rows, (row) => row.userId ?? row.id).values();

  it('has 10 users with distinct lowercase emails', function () {
    assert.equal(dataset.users.length, USER_COUNT);
    const emails = dataset.users.map((u) => u.email);
    assert.deepEqual(emails, SEED_EMAILS);
    assert.equal(new Set(emails).size, USER_COUNT);
    for (const email of emails) assert.equal(email, email.toLowerCase());
  });

  it('has 1,000 transactions per user', function () {
    assert.equal(
      dataset.transactions.length,
      USER_COUNT * TRANSACTIONS_PER_USER,
    );
    for (const rows of byUser(dataset.transactions)) {
      assert.equal(rows.length, TRANSACTIONS_PER_USER);
    }
  });

  it('gives each user income and expense categories, some expense ones with a monthly limit', function () {
    for (const rows of byUser(dataset.categories)) {
      assert.ok(rows.some((c) => c.kind === 'income'));
      assert.ok(rows.some((c) => c.kind === 'expense'));
      assert.ok(rows.some((c) => c.kind === 'expense' && c.monthlyLimit));
      assert.ok(rows.some((c) => c.kind === 'expense' && !c.monthlyLimit));
      // the schema refuses a limit on an income category
      assert.ok(rows.every((c) => c.kind === 'expense' || !c.monthlyLimit));
      assert.equal(new Set(rows.map((c) => c.name)).size, rows.length);
    }
  });

  it('spreads the transactions over the 12 months before the reference date', function () {
    const earliest = '2025-11-01'; // 365 days before 2026-10-31 is excluded
    for (const rows of byUser(dataset.transactions)) {
      const months = new Set(rows.map((t) => t.date.slice(0, 7)));
      assert.equal(months.size, 12);
      for (const { date } of rows) {
        assert.ok(date >= earliest && date <= REFERENCE_DATE, date);
      }
    }
  });

  it('produces exactly the same data on every run', function () {
    assert.deepEqual(buildDataset({ referenceDate: REFERENCE_DATE }), dataset);
  });

  it('changes the data when the seed changes', function () {
    const other = buildDataset({ seed: 1, referenceDate: REFERENCE_DATE });
    assert.notDeepEqual(other.transactions, dataset.transactions);
  });

  it('only produces values that the database schema accepts', function () {
    const money = /^\d{1,10}\.\d{2}$/;
    const categoryOwner = new Map(
      dataset.categories.map((c) => [c.id, c.userId]),
    );
    for (const t of dataset.transactions) {
      assert.match(t.amount, money);
      assert.ok(Number(t.amount) > 0, t.amount);
      assert.ok(t.label.length > 0 && t.label.length <= 100, t.label);
      // the category exists and belongs to the same user (composite foreign key)
      assert.equal(categoryOwner.get(t.categoryId), t.userId);
    }
    for (const c of dataset.categories) {
      assert.ok(c.name.length <= 50);
      if (c.monthlyLimit) assert.match(c.monthlyLimit, money);
    }
    const ids = [
      ...dataset.users,
      ...dataset.categories,
      ...dataset.transactions,
    ].map((row) => row.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('refuses an invalid reference date', function () {
    assert.throws(() => buildDataset({ referenceDate: '31/10/2026' }));
    assert.throws(() => buildDataset({ referenceDate: '2026-02-30' }));
  });

  it('formats cents without float arithmetic', function () {
    assert.equal(formatCents(5), '0.05');
    assert.equal(formatCents(120), '1.20');
    assert.equal(formatCents(123456789), '1234567.89');
  });
});

describe('seed database', function () {
  // bcrypt and the 10,000-row insert take a few seconds
  this.timeout(30000);

  const dataset = buildDataset({ referenceDate: REFERENCE_DATE });
  let client;
  let passwordHash;

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    passwordHash = await hashSeedPassword();
  });

  after(async function () {
    if (client) await client.end();
  });

  // Each test runs in a transaction that is rolled back, so the developer's
  // local data, seeded or not, is left as it was
  beforeEach(() => client.query('BEGIN'));
  afterEach(() => client.query('ROLLBACK'));

  // One fingerprint of every seeded row, to compare two runs
  async function fingerprint() {
    const { rows } = await client.query(
      `SELECT
         (SELECT count(*) FROM users WHERE email = ANY($1)) AS users,
         (SELECT count(*) FROM transactions t JOIN users u ON u.id = t.user_id
            WHERE u.email = ANY($1)) AS transactions,
         (SELECT md5(string_agg(u::text, ',' ORDER BY u.id)) FROM users u
            WHERE u.email = ANY($1)) ||
         (SELECT md5(string_agg(c::text, ',' ORDER BY c.id)) FROM categories c
            JOIN users u ON u.id = c.user_id WHERE u.email = ANY($1)) ||
         (SELECT md5(string_agg(t::text, ',' ORDER BY t.id)) FROM transactions t
            JOIN users u ON u.id = t.user_id WHERE u.email = ANY($1)) AS hash`,
      [SEED_EMAILS],
    );
    return rows[0];
  }

  it('loads 10 users and 10,000 transactions', async function () {
    await seedDatabase(client, dataset, passwordHash);
    const { users, transactions } = await fingerprint();
    assert.equal(Number(users), USER_COUNT);
    assert.equal(Number(transactions), USER_COUNT * TRANSACTIONS_PER_USER);
  });

  it('gives identical data when run twice, without duplicates', async function () {
    await seedDatabase(client, dataset, passwordHash);
    const first = await fingerprint();
    await seedDatabase(client, dataset, passwordHash);
    assert.deepEqual(await fingerprint(), first);
  });

  it('creates users that can log in with the known password', async function () {
    await seedDatabase(client, dataset, passwordHash);
    const { rows } = await client.query(
      'SELECT password_hash FROM users WHERE email = $1',
      [SEED_EMAILS[0]],
    );
    // the same check as POST /auth/login
    assert.equal(
      await verifyPassword(SEED_PASSWORD, rows[0].password_hash),
      true,
    );
    assert.equal(
      await verifyPassword('wrong-password', rows[0].password_hash),
      false,
    );
  });

  it('leaves the other users and their data untouched', async function () {
    const { rows } = await client.query(
      "INSERT INTO users (email, password_hash) VALUES ('not-seeded@example.com', repeat('x', 60)) RETURNING id",
    );
    await seedDatabase(client, dataset, passwordHash);
    const result = await client.query('SELECT 1 FROM users WHERE id = $1', [
      rows[0].id,
    ]);
    assert.equal(result.rowCount, 1);
  });
});
