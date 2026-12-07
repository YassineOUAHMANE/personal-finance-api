import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp } from '../src/server.js';
import { signAccessToken } from '../src/tokens.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';

const app = createApp();
const spec = load(
  readFileSync(new URL('../openapi/spec.yaml', import.meta.url), 'utf8'),
);

// Routes come from the spec, so a route added there is tested here too
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  ['get', 'post', 'put', 'patch', 'delete']
    .filter((method) => item[method])
    .map((method) => ({
      method,
      path,
      name: `${method.toUpperCase()} ${path}`,
      needsToken: (item[method].security ?? spec.security).some(
        (requirement) => 'bearerAuth' in requirement,
      ),
    })),
);
const protectedOperations = operations.filter((op) => op.needsToken);
const idOperations = protectedOperations.filter((op) => op.path.includes('{'));

const SOME_ID = '11111111-1111-4111-8111-111111111111';

function call(op, id = SOME_ID) {
  return request(app)[op.method](`/api/v1${op.path.replace(/{[^}]*}/g, id)}`);
}

describe('security: every protected route asks for a valid access token', function () {
  const expiredToken = () =>
    jwt.sign({}, process.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      expiresIn: -10,
      subject: SOME_ID,
    });

  const unauthorized = {
    status: 401,
    message: 'Missing, expired or invalid token',
  };

  it('finds protected routes in the spec', function () {
    assert.ok(protectedOperations.length > 0);
  });

  for (const op of protectedOperations) {
    it(`${op.name} answers 401 without a token`, async function () {
      const res = await call(op);
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, unauthorized);
    });

    it(`${op.name} answers 401 with an expired token`, async function () {
      const res = await call(op).auth(expiredToken(), { type: 'bearer' });
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, unauthorized);
    });
  }
});

describe('security: user B never reaches the data of user A', function () {
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'security-test%'");

  async function createUser(email) {
    const { rows } = await pool.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, repeat('x', 60)) RETURNING id",
      [email],
    );
    return rows[0].id;
  }

  // For each {id} route, a resource of user A and a valid body for a PATCH.
  // A new {id} route fails below until a resource is added here.
  const resources = {};
  let tokenB;

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
    const userA = await createUser('security-test-a@example.com');
    const userB = await createUser('security-test-b@example.com');
    tokenB = signAccessToken(userB);

    const category = await pool.query(
      "INSERT INTO categories (user_id, name, kind) VALUES ($1, 'Rent', 'expense') RETURNING id",
      [userA],
    );
    const transaction = await pool.query(
      "INSERT INTO transactions (user_id, category_id, amount, date, label) VALUES ($1, $2, '750.00', '2026-10-01', 'October rent') RETURNING id",
      [userA, category.rows[0].id],
    );
    resources['/categories/{id}'] = {
      id: category.rows[0].id,
      patch: { name: 'Changed by B' },
    };
    resources['/transactions/{id}'] = {
      id: transaction.rows[0].id,
      patch: { label: 'Changed by B' },
    };
  });

  after(async function () {
    if (process.env.DATABASE_URL) await cleanUp();
  });

  it('finds routes with an {id} in the spec', function () {
    assert.ok(idOperations.length > 0);
  });

  for (const op of idOperations) {
    it(`${op.name} answers 404 for a resource of another user`, async function () {
      const resource = resources[op.path];
      assert.ok(resource, `no resource of user A for ${op.path}`);
      let req = call(op, resource.id).auth(tokenB, { type: 'bearer' });
      if (op.method === 'patch' || op.method === 'put') {
        req = req.send(resource.patch);
      }
      const res = await req;
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.equal(res.body.status, 404);
    });
  }

  it('leaves the data of user A unchanged', async function () {
    const { rows } = await pool.query(
      `SELECT (SELECT name FROM categories WHERE id = $1) AS category,
              (SELECT label FROM transactions WHERE id = $2) AS transaction`,
      [resources['/categories/{id}'].id, resources['/transactions/{id}'].id],
    );
    assert.deepEqual(rows[0], {
      category: 'Rent',
      transaction: 'October rent',
    });
  });
});
