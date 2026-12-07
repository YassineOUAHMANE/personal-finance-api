import bcrypt from 'bcrypt';
import { SEED_EMAILS, SEED_PASSWORD } from './dataset.js';

const SEED_SALT = '$2b$12$SeedDataLocalDevOnly0u';

export function hashSeedPassword() {
  return bcrypt.hash(SEED_PASSWORD, SEED_SALT);
}

async function insertRows(client, table, columns, rows) {
  const names = columns.map(([name]) => name).join(', ');
  const arrays = columns
    .map(([, type], i) => `$${i + 1}::${type}[]`)
    .join(', ');
  const values = columns.map(([, , value]) => rows.map(value));
  await client.query(
    `INSERT INTO ${table} (${names}) SELECT * FROM unnest(${arrays})`,
    values,
  );
}

export async function seedDatabase(client, dataset, passwordHash) {
  // ON DELETE CASCADE also removes their categories and transactions
  await client.query('DELETE FROM users WHERE email = ANY($1::text[])', [
    SEED_EMAILS,
  ]);

  await insertRows(
    client,
    'users',
    [
      ['id', 'uuid', (u) => u.id],
      ['email', 'text', (u) => u.email],
      ['password_hash', 'text', () => passwordHash],
      ['currency', 'text', (u) => u.currency],
      ['starting_balance', 'numeric', (u) => u.startingBalance],
      ['created_at', 'timestamptz', (u) => u.createdAt],
    ],
    dataset.users,
  );

  await insertRows(
    client,
    'categories',
    [
      ['id', 'uuid', (c) => c.id],
      ['user_id', 'uuid', (c) => c.userId],
      ['name', 'text', (c) => c.name],
      ['kind', 'text', (c) => c.kind],
      ['monthly_limit', 'numeric', (c) => c.monthlyLimit],
    ],
    dataset.categories,
  );

  await insertRows(
    client,
    'transactions',
    [
      ['id', 'uuid', (t) => t.id],
      ['user_id', 'uuid', (t) => t.userId],
      ['category_id', 'uuid', (t) => t.categoryId],
      ['amount', 'numeric', (t) => t.amount],
      ['date', 'date', (t) => t.date],
      ['label', 'text', (t) => t.label],
    ],
    dataset.transactions,
  );
}
