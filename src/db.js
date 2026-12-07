import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  // lets the tests exit without closing the pool
  allowExitOnIdle: true,
  connectionTimeoutMillis: 3000,
  query_timeout: 3000,
});

// Without a listener, a dropped idle connection (database restart) crashes the server
pool.on('error', (err) => console.error(err));
