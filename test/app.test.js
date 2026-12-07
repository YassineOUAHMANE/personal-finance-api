import assert from 'node:assert';
import { stripVTControlCharacters } from 'node:util';
import request from 'supertest';
import { pool } from '../src/db.js';
import { createApp, listen } from '../src/server.js';

const app = createApp();

describe('listen()', function () {
  it('starts a server that answers GET /api/v1/openapi.json', async function () {
    const server = listen(0);
    try {
      const { port } = server.address();
      const res = await request(`http://localhost:${port}`).get(
        '/api/v1/openapi.json',
      );
      assert.equal(res.status, 200);
    } finally {
      server.close();
    }
  });
});

describe('API skeleton', function () {
  it('GET /health answers 200 when the database is up', async function () {
    if (!process.env.DATABASE_URL) this.skip();
    const res = await request(app).get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('GET /health answers 503 when the database is down', async function () {
    // fake a database failure
    pool.query = async () => {
      throw new Error('connection refused');
    };
    try {
      const res = await request(app).get('/api/v1/health');
      assert.equal(res.status, 503);
      assert.deepEqual(res.body, {
        status: 503,
        message: 'Database unavailable',
      });
    } finally {
      delete pool.query;
    }
  });

  it('GET /openapi.json returns the OpenAPI document', async function () {
    const res = await request(app).get('/api/v1/openapi.json');
    assert.equal(res.status, 200);
    assert.equal(res.body.info.title, 'Personal Finance API');
  });

  it('GET /docs renders the documentation', async function () {
    const res = await request(app).get('/api/v1/docs/');
    assert.equal(res.status, 200);
    assert.match(res.text, /swagger-ui/);
  });

  it('rejects a body that does not match the schema', async function () {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'a@b.co' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors, [
      { field: 'password', message: "must have required property 'password'" },
    ]);
  });

  it('rejects unknown fields', async function () {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'a@b.co', password: 'password123', admin: true });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].field, 'admin');
  });

  it('answers malformed JSON with the error body', async function () {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Content-Type', 'application/json')
      .send('{bad');
    assert.deepEqual(res.body, { status: 400, message: 'Malformed JSON body' });
  });

  it('rejects unknown query parameters', async function () {
    const res = await request(app).get('/api/v1/health?foo=1');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors, [
      { field: 'foo', message: "Unknown query parameter 'foo'" },
    ]);
  });

  it('answers a method the route does not allow with the error body', async function () {
    const res = await request(app).delete('/api/v1/health');
    assert.equal(res.status, 405);
    assert.deepEqual(Object.keys(res.body), ['status', 'message']);
  });

  it('answers a status the route does not list with the error body', async function () {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Content-Type', 'text/plain')
      .send('hi');
    assert.equal(res.status, 415);
    assert.deepEqual(Object.keys(res.body), ['status', 'message']);
  });

  it('answers an unknown route with the error body', async function () {
    const res = await request(app).get('/nope');
    assert.deepEqual(res.body, { status: 404, message: 'Resource not found' });
  });

  it('logs each request with method, path, status and duration', async function () {
    const lines = [];
    const write = process.stdout.write;
    process.stdout.write = (chunk) => lines.push(String(chunk));
    try {
      await request(app).get('/api/v1/openapi.json');
    } finally {
      process.stdout.write = write;
    }
    const log = stripVTControlCharacters(lines.join(''));
    assert.match(log, /GET \/api\/v1\/openapi\.json 200 [\d.]+ ms/);
  });
});
