import { readFileSync } from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import * as OpenApiValidator from 'express-openapi-validator';
import { load } from 'js-yaml';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { pool } from './db.js';
import { authenticate } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { statsRouter } from './routes/stats.js';
import { categoriesRouter } from './routes/categories.js';
import { meRouter } from './routes/me.js';
import { transactionsRouter } from './routes/transactions.js';

const spec = load(
  readFileSync(new URL('../openapi/spec.yaml', import.meta.url), 'utf8'),
);

export function createApp() {
  const app = express();

  app.use(morgan('dev'));
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/v1/openapi.json', (req, res) => {
    res.json(spec);
  });
  app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(spec));

  // every route below needs an access token, except the public ones
  app.use('/api/v1', authenticate);

  app.use(
    OpenApiValidator.middleware({
      apiSpec: spec,
      validateResponses: true,
      // the default 'fast' mode only checks the shape of a date (2026-13-01 passes)
      validateFormats: true,
      ajvFormats: { mode: 'full' },
    }),
  );

  app.get('/api/v1/health', async (req, res, next) => {
    try {
      await pool.query('SELECT 1');
    } catch (err) {
      return next({ status: 503, message: 'Database unavailable', cause: err });
    }
    res.json({ status: 'ok' });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/stats', statsRouter);
  app.use('/api/v1/categories', categoriesRouter);
  app.use('/api/v1/me', meRouter);
  app.use('/api/v1/transactions', transactionsRouter);

  app.use((req, res, next) => {
    next({ status: 404, message: 'Resource not found' });
  });

  // eslint-disable-next-line no-unused-vars -- Express needs 4 arguments to treat this as the error handler
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    let message = err.message;
    if (status === 500) message = 'Internal server error';
    if (err.type === 'entity.parse.failed') message = 'Malformed JSON body';
    const body = { status, message };
    if (status === 400 && err.errors) {
      body.errors = err.errors.map((e) => ({
        field: e.path.split('/').pop(),
        message: e.message,
      }));
    }
    if (status >= 500) console.error(err);
    delete req.openapi;
    res.status(status).json(body);
  });

  return app;
}

export function listen(port = 3000) {
  const app = createApp();

  return app.listen(port, () => {
    console.log(`App listening on port ${port}`);
  });
}
