import assert from 'node:assert';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { pool } from '../src/db.js';
import { authenticate } from '../src/middleware/auth.js';
import { resetAuthRateLimitState } from '../src/middleware/rate-limit.js';
import { createApp } from '../src/server.js';

process.env.JWT_ACCESS_SECRET ||= 'test-secret';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret';

const app = createApp();
const secret = () => process.env.JWT_ACCESS_SECRET;
const refreshSecret = () => process.env.JWT_REFRESH_SECRET;
const USER_ID = '11111111-1111-1111-1111-111111111111';

// 40 characters (accepted by the schema) but 80 bytes in UTF-8
const TOO_MANY_BYTES = 'é'.repeat(40);

function signed(options = {}, key = secret()) {
  return jwt.sign({}, key, {
    algorithm: 'HS256',
    expiresIn: '1h',
    subject: USER_ID,
    ...options,
  });
}

describe('auth middleware', function () {
  // /categories answers 200 to any valid token, even for a user who does not
  // exist (unlike /me), so a 401 here can only come from the token check
  const protectedRoute = () => request(app).get('/api/v1/categories');

  it('answers 401 when the token is missing', async function () {
    const res = await protectedRoute();
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, {
      status: 401,
      message: 'Missing, expired or invalid token',
    });
  });

  it('answers 401 when the token is expired', async function () {
    const token = signed({ expiresIn: -10 });
    const res = await protectedRoute().auth(token, { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 when the signature is wrong', async function () {
    const token = signed({}, 'another-secret');
    const res = await protectedRoute().auth(token, { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 when the token is not a JWT', async function () {
    const res = await protectedRoute().auth('garbage', { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 when the token uses another algorithm than HS256', async function () {
    const token = signed({ algorithm: 'HS512' });
    const res = await protectedRoute().auth(token, { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 for an unsigned token (alg none)', async function () {
    const token = jwt.sign({ sub: USER_ID }, '', { algorithm: 'none' });
    const res = await protectedRoute().auth(token, { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 when the token has no subject', async function () {
    // `subject` cannot be left out of the helper: jsonwebtoken refuses undefined
    const token = jwt.sign({}, secret(), {
      algorithm: 'HS256',
      expiresIn: '1h',
    });
    const res = await protectedRoute().auth(token, { type: 'bearer' });
    assert.equal(res.status, 401);
  });

  it('answers 401 when the scheme is not Bearer', async function () {
    const res = await protectedRoute().set(
      'Authorization',
      `Basic ${signed()}`,
    );
    assert.equal(res.status, 401);
  });

  it('answers 401 before validating the body of a protected route', async function () {
    const res = await request(app).patch('/api/v1/me').send({ nope: true });
    assert.equal(res.status, 401);
  });

  it('protects every route of the spec that is not public', async function () {
    const spec = (await request(app).get('/api/v1/openapi.json')).body;
    const checked = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of ['get', 'post', 'patch', 'put', 'delete']) {
        const operation = item[method];
        if (!operation) continue;
        // an operation with `security: []` is public, the others use the global rule
        const isPublic = (operation.security ?? spec.security).length === 0;
        if (isPublic) continue;
        const url = `/api/v1${path.replace('{id}', USER_ID)}`;
        const res = await request(app)[method](url);
        assert.equal(res.status, 401, `${method.toUpperCase()} ${path}`);
        checked.push(`${method} ${path}`);
      }
    }
    assert.ok(checked.length > 0);
  });

  it('lets a valid token through and exposes the user id', function () {
    const req = {
      path: '/me',
      get: (name) =>
        name === 'Authorization' ? `Bearer ${signed()}` : undefined,
    };
    let error = 'next not called';
    authenticate(req, {}, (err) => (error = err));
    assert.equal(error, undefined);
    assert.equal(req.userId, USER_ID);
  });

  // over HTTP the OpenAPI validator refuses another scheme as well, so only a
  // direct call shows that the middleware checks it
  it('rejects a valid token sent with another scheme than Bearer', function () {
    const req = { path: '/me', get: () => `Basic ${signed()}` };
    let error = 'next not called';
    authenticate(req, {}, (err) => (error = err));
    assert.equal(error.status, 401);
    assert.equal(req.userId, undefined);
  });

  it('does not ask for a token on the public routes', async function () {
    const res = await request(app).get('/api/v1/openapi.json');
    assert.equal(res.status, 200);
  });

  // Calls the middleware without a token and returns what it passed to next()
  function withoutToken(path) {
    let result = 'next not called';
    authenticate({ path, get: () => undefined }, {}, (err) => (result = err));
    return result;
  }

  it('treats a public path with trailing slashes as public', function () {
    assert.equal(withoutToken('/auth/login/'), undefined);
    assert.equal(withoutToken('/health///'), undefined);
  });

  it('still asks for a token on a protected path with trailing slashes', function () {
    assert.equal(withoutToken('/me/').status, 401);
    assert.equal(withoutToken('/').status, 401);
  });

  it('answers quickly for a path made of thousands of slashes', function () {
    // the former regex took about 500 ms on this path
    const start = performance.now();
    assert.equal(withoutToken(`${'/'.repeat(30000)}x`).status, 401);
    assert.ok(performance.now() - start < 50);
  });

  it('fails closed when the secret is not set', async function () {
    const saved = process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_ACCESS_SECRET;
    try {
      const res = await protectedRoute().auth('x.y.z', { type: 'bearer' });
      assert.equal(res.status, 500);
      // the cause stays in the server log, not in the answer
      assert.deepEqual(res.body, {
        status: 500,
        message: 'Internal server error',
      });
    } finally {
      process.env.JWT_ACCESS_SECRET = saved;
    }
  });
});

describe('password length in bytes', function () {
  // The database is never reached: the request is refused before hashing
  beforeEach(function () {
    pool.query = async () => {
      throw new Error('the database must not be reached');
    };
  });
  afterEach(function () {
    delete pool.query;
  });

  it('POST /auth/register answers 400 for a password over 72 bytes', async function () {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'ahmad@example.com', password: TOO_MANY_BYTES });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].field, 'password');
  });

  it('POST /auth/login answers 400 for a password over 72 bytes', async function () {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ahmad@example.com', password: TOO_MANY_BYTES });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].field, 'password');
  });
});

describe('rate limiting on auth routes', function () {
  const initialLimit = process.env.AUTH_RATE_LIMIT;
  const initialWindow = process.env.AUTH_RATE_LIMIT_WINDOW_MS;
  const originalDateNow = Date.now;
  let now;
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'rate-limit-%'");

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    try {
      await cleanUp();
    } catch (err) {
      if (
        err.code === 'ECONNREFUSED' ||
        err.errors?.some((cause) => cause.code === 'ECONNREFUSED')
      ) {
        this.skip();
      }
      throw err;
    }
  });

  beforeEach(function () {
    resetAuthRateLimitState();
    now = 1000;
    Date.now = () => now;
    process.env.AUTH_RATE_LIMIT = '2';
    process.env.AUTH_RATE_LIMIT_WINDOW_MS = '1000';
  });

  afterEach(async function () {
    Date.now = originalDateNow;
    resetAuthRateLimitState();
    await cleanUp();
    if (initialLimit === undefined) delete process.env.AUTH_RATE_LIMIT;
    else process.env.AUTH_RATE_LIMIT = initialLimit;
    if (initialWindow === undefined)
      delete process.env.AUTH_RATE_LIMIT_WINDOW_MS;
    else process.env.AUTH_RATE_LIMIT_WINDOW_MS = initialWindow;
  });

  it('returns 429 with Retry-After once the shared auth limit is exceeded', async function () {
    const password = 'correct horse battery';
    const first = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'rate-limit-1@example.com', password });
    const second = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'unknown@example.com', password: 'wrong password' });
    const third = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'rate-limit-2@example.com', password });

    assert.equal(first.status, 201);
    assert.equal(second.status, 401);
    assert.equal(third.status, 429);
    assert.deepEqual(third.body, {
      status: 429,
      message: 'Too many requests, try again later',
    });
    assert.equal(third.headers['retry-after'], '1');

    now += 1000;

    const fourth = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'rate-limit-4@example.com', password });
    assert.equal(fourth.status, 201);
  });
});

describe('POST /auth/register and /auth/login', function () {
  const EMAIL = 'auth-test@example.com';
  const PASSWORD = 'correct horse battery';
  const register = (body) =>
    request(app).post('/api/v1/auth/register').send(body);
  const login = (body) => request(app).post('/api/v1/auth/login').send(body);
  const cleanUp = () =>
    pool.query("DELETE FROM users WHERE email LIKE 'auth-test%'");

  before(async function () {
    if (!process.env.DATABASE_URL) this.skip();
    await cleanUp();
  });
  beforeEach(() => resetAuthRateLimitState());
  afterEach(async function () {
    await cleanUp();
    resetAuthRateLimitState();
  });

  describe('register', function () {
    it('creates the account with EUR by default and answers 201 with Location', async function () {
      const res = await register({ email: EMAIL, password: PASSWORD });
      assert.equal(res.status, 201);
      assert.equal(res.headers.location, '/api/v1/me');
      assert.equal(res.body.email, EMAIL);
      assert.equal(res.body.currency, 'EUR');
      assert.equal(res.body.startingBalance, 0);
      assert.equal(res.body.currentBalance, 0);
      assert.ok(res.body.createdAt);
      assert.equal(res.body.password, undefined);
      assert.equal(res.body.passwordHash, undefined);
    });

    it('keeps the chosen currency', async function () {
      const res = await register({
        email: EMAIL,
        password: PASSWORD,
        currency: 'USD',
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.currency, 'USD');
    });

    it('stores the email in lowercase', async function () {
      const res = await register({
        email: 'Auth-Test@Example.COM',
        password: PASSWORD,
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.email, 'auth-test@example.com');
      const { rows } = await pool.query(
        "SELECT email FROM users WHERE email LIKE 'auth-test%'",
      );
      assert.deepEqual(rows, [{ email: 'auth-test@example.com' }]);
    });

    it('stores a bcrypt hash, never the password', async function () {
      await register({ email: EMAIL, password: PASSWORD });
      const { rows } = await pool.query(
        'SELECT password_hash FROM users WHERE email = $1',
        [EMAIL],
      );
      assert.match(rows[0].password_hash, /^\$2[abxy]\$\d{2}\$.{53}$/);
      assert.notEqual(rows[0].password_hash, PASSWORD);
    });

    it('answers 409 for an email already registered, whatever its case', async function () {
      await register({ email: EMAIL, password: PASSWORD });
      const res = await register({
        email: EMAIL.toUpperCase(),
        password: PASSWORD,
      });
      assert.equal(res.status, 409);
      assert.deepEqual(Object.keys(res.body), ['status', 'message']);
    });

    it('answers 400 for a password under 10 characters', async function () {
      const res = await register({ email: EMAIL, password: '123456789' });
      assert.equal(res.status, 400);
      assert.equal(res.body.errors[0].field, 'password');
    });

    it('accepts a password of exactly 72 bytes', async function () {
      const res = await register({ email: EMAIL, password: 'a'.repeat(72) });
      assert.equal(res.status, 201);
    });

    it('answers 400 for a currency that is not an ISO code', async function () {
      const res = await register({
        email: EMAIL,
        password: PASSWORD,
        currency: 'euro',
      });
      assert.equal(res.status, 400);
    });
  });

  describe('login', function () {
    beforeEach(() => register({ email: EMAIL, password: PASSWORD }));

    it('answers 200 with an HS256 token valid 1 hour that carries only the user id', async function () {
      const res = await login({ email: EMAIL, password: PASSWORD });
      assert.equal(res.status, 200);
      assert.deepEqual(Object.keys(res.body), ['accessToken']);

      const { header, payload } = jwt.verify(res.body.accessToken, secret(), {
        algorithms: ['HS256'],
        complete: true,
      });
      assert.equal(header.alg, 'HS256');
      assert.deepEqual(Object.keys(payload).sort(), ['exp', 'iat', 'sub']);
      assert.equal(payload.exp - payload.iat, 3600);

      const { rows } = await pool.query(
        'SELECT id FROM users WHERE email = $1',
        [EMAIL],
      );
      assert.equal(payload.sub, rows[0].id);
    });

    it('sets a secure refresh cookie with a seven-day JWT containing only the user id', async function () {
      const res = await login({ email: EMAIL, password: PASSWORD });
      const cookie = res.headers['set-cookie'][0];
      assert.match(cookie, /^refreshToken=/);
      assert.match(cookie, /; Path=\/api\/v1\/auth/);
      assert.match(cookie, /; HttpOnly/);
      assert.match(cookie, /; Secure/);
      assert.match(cookie, /; SameSite=Strict/);
      assert.match(cookie, /; Max-Age=604800/);

      const token = cookie.split(';')[0].slice('refreshToken='.length);
      const { header, payload } = jwt.verify(token, refreshSecret(), {
        algorithms: ['HS256'],
        complete: true,
      });
      assert.equal(header.alg, 'HS256');
      assert.deepEqual(Object.keys(payload).sort(), ['exp', 'iat', 'sub']);
      assert.equal(payload.exp - payload.iat, 7 * 24 * 60 * 60);
    });

    it('accepts the email in any case', async function () {
      const res = await login({
        email: 'AUTH-TEST@example.com',
        password: PASSWORD,
      });
      assert.equal(res.status, 200);
    });

    it('lets the token through the middleware', async function () {
      const { body } = await login({ email: EMAIL, password: PASSWORD });
      const res = await request(app)
        .get('/api/v1/me')
        .auth(body.accessToken, { type: 'bearer' });
      assert.notEqual(res.status, 401);
    });

    it('answers 401 for a wrong password', async function () {
      const res = await login({ email: EMAIL, password: 'wrong password' });
      assert.equal(res.status, 401);
    });

    it('answers 401 for an unknown email, like for a wrong password', async function () {
      const wrong = await login({ email: EMAIL, password: 'wrong password' });
      const unknown = await login({
        email: 'auth-test-unknown@example.com',
        password: PASSWORD,
      });
      assert.equal(unknown.status, 401);
      assert.deepEqual(unknown.body, wrong.body);
    });
  });

  describe('refresh', function () {
    beforeEach(() => register({ email: EMAIL, password: PASSWORD }));

    it('returns a new access token and renews the refresh cookie', async function () {
      const loggedIn = await login({ email: EMAIL, password: PASSWORD });
      const cookie = loggedIn.headers['set-cookie'][0].split(';')[0];
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie);

      assert.equal(res.status, 200);
      assert.ok(res.body.accessToken);
      assert.equal(res.headers['set-cookie'].length, 1);
      assert.match(res.headers['set-cookie'][0], /^refreshToken=/);
      assert.match(res.headers['set-cookie'][0], /; Path=\/api\/v1\/auth/);
      assert.match(res.headers['set-cookie'][0], /; HttpOnly/);
      assert.match(res.headers['set-cookie'][0], /; Secure/);
      assert.match(res.headers['set-cookie'][0], /; SameSite=Strict/);
      assert.match(res.headers['set-cookie'][0], /; Max-Age=604800/);

      const userId = jwt.verify(loggedIn.body.accessToken, secret()).sub;
      const refreshedUserId = jwt.verify(res.body.accessToken, secret()).sub;
      const refreshedCookie = res.headers['set-cookie'][0]
        .split(';')[0]
        .slice('refreshToken='.length);
      assert.equal(refreshedUserId, userId);
      assert.equal(jwt.verify(refreshedCookie, refreshSecret()).sub, userId);
    });

    it('answers 401 when the refresh cookie is missing', async function () {
      const res = await request(app).post('/api/v1/auth/refresh');
      assert.equal(res.status, 401);
    });

    it('answers 401 when the refresh token is invalid', async function () {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', 'refreshToken=invalid');
      assert.equal(res.status, 401);
    });

    it('answers 401 when the refresh token is expired', async function () {
      const token = jwt.sign({}, refreshSecret(), {
        algorithm: 'HS256',
        expiresIn: -10,
        subject: USER_ID,
      });
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `refreshToken=${token}`);
      assert.equal(res.status, 401);
    });

    it('answers 401 when the refresh token uses another algorithm than HS256', async function () {
      const { rows } = await pool.query(
        'SELECT id FROM users WHERE email = $1',
        [EMAIL],
      );
      const token = jwt.sign({}, refreshSecret(), {
        algorithm: 'HS512',
        expiresIn: '1h',
        subject: rows[0].id,
      });
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `refreshToken=${token}`);
      assert.equal(res.status, 401);
    });

    it('answers 401 when the refresh token belongs to a deleted user', async function () {
      const loggedIn = await login({ email: EMAIL, password: PASSWORD });
      const cookie = loggedIn.headers['set-cookie'][0].split(';')[0];
      await pool.query('DELETE FROM users WHERE email = $1', [EMAIL]);

      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie);
      assert.equal(res.status, 401);
    });
  });

  describe('logout', function () {
    it('clears the refresh cookie and answers 204 without an access token', async function () {
      const res = await request(app).post('/api/v1/auth/logout');
      assert.equal(res.status, 204);
      assert.match(res.headers['set-cookie'][0], /^refreshToken=;/);
      assert.match(res.headers['set-cookie'][0], /; Path=\/api\/v1\/auth/);
      assert.match(res.headers['set-cookie'][0], /; Expires=/);
      assert.match(res.headers['set-cookie'][0], /; HttpOnly/);
      assert.match(res.headers['set-cookie'][0], /; Secure/);
      assert.match(res.headers['set-cookie'][0], /; SameSite=Strict/);
    });

    it('answers 204 when no cookie was sent', async function () {
      const res = await request(app).post('/api/v1/auth/logout');
      assert.equal(res.status, 204);
    });
  });
});
