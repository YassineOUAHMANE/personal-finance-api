import pg from 'pg';
import {
  DEFAULT_REFERENCE_DATE,
  SEED_EMAILS,
  SEED_PASSWORD,
  buildDataset,
} from './dataset.js';
import { hashSeedPassword, seedDatabase } from './database.js';

async function main() {
  // The seed accounts share a published password: never create them there
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed: NODE_ENV is "production".');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (see user-manual.md).');
  }

  const referenceDate =
    process.env.SEED_REFERENCE_DATE || DEFAULT_REFERENCE_DATE;
  const dataset = buildDataset({ referenceDate });
  const passwordHash = await hashSeedPassword();

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    await seedDatabase(client, dataset, passwordHash);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }

  console.log(
    `Seeded ${dataset.users.length} users, ${dataset.categories.length} categories and ` +
      `${dataset.transactions.length} transactions up to ${referenceDate}.`,
  );
  console.log(
    `Log in as ${SEED_EMAILS[0]} … ${SEED_EMAILS.at(-1)} with the password "${SEED_PASSWORD}".`,
  );
}

main().catch((err) => {
  console.error(`Seed failed: ${err.message}`);
  process.exitCode = 1;
});
