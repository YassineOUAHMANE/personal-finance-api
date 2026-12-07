# User manual

## Environment variables

Copy `.env.example` to `.env` before starting anything: `cp .env.example .env` (on Windows: `copy .env.example .env`).

| Variable                    | Default      | Description                                                                                                                                                                                                                               |
| --------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                      | `3000`       | Port the API listens on when run directly with Node.js. Docker Compose currently publishes API port `3000` and does not pass this variable into the API container.                                                                        |
| `POSTGRES_USER`             | none         | User of the PostgreSQL container; required by Docker Compose.                                                                                                                                                                             |
| `POSTGRES_PASSWORD`         | none         | Password of the PostgreSQL container; required by Docker Compose.                                                                                                                                                                         |
| `DATABASE_URL`              | none         | PostgreSQL connection string, e.g. `postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:5433/finance`. Required by the server, `npm run migrate` and database tests; Compose builds the API's URL using the database service name. |
| `JWT_ACCESS_SECRET`         | none         | Secret signing access tokens (HS256); required by the server and Compose. Generate a strong value with `openssl rand -hex 32`; never use the example value for a public deployment.                                                       |
| `JWT_REFRESH_SECRET`        | none         | Separate secret signing refresh tokens (HS256); required by the server and Compose. Generate a strong value with `openssl rand -hex 32`; never use the example value for a public deployment.                                             |
| `AUTH_RATE_LIMIT`           | `5`          | Maximum login and registration requests per client IP within the rate-limit window. Applies when run directly; Compose currently uses the default.                                                                                        |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000`     | Auth rate-limit window in milliseconds (15 minutes by default). Applies when run directly; Compose currently uses the default.                                                                                                            |
| `SEED_REFERENCE_DATE`       | `2026-10-31` | Last day covered by `npm run seed` (`YYYY-MM-DD`). Applies when running the seed script directly; Compose currently uses the default.                                                                                                     |

## Running with Docker

Create your `.env` first (see above), then start the services:

```bash
docker compose up --build
```

The API waits for PostgreSQL, applies pending migrations, loads the [seed data](#seed-data), and listens on http://localhost:3000. Keep Compose running while using the web interface at http://localhost:8080. The local seed account is `seed-user-01@example.com` / `seed-password`. See [Using the web app](#using-the-web-app) below for sign-in, balances, transactions, and categories.

When you're done, press Ctrl+C in the terminal running Compose, then stop the containers:

```bash
docker compose down
```

### Released image

Each release keeps its Docker image as an artifact of the `docker-image` job in the `main` pipeline (Build > Pipelines, then download the job's artifacts; see [Releasing a version](#releasing-a-version)). Load and run it:

```bash
docker load -i personal-finance-api.tar.gz
docker run --env-file .env -e DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/finance -p 3000:3000 personal-finance-api:X.Y.Z
```

`DATABASE_URL` must point to a PostgreSQL the container can reach: inside the container, `localhost` is the container itself.

## Database

To run the server on your machine instead (for development and tests), start only PostgreSQL in Docker:

```bash
docker compose up -d db   # start PostgreSQL (data is kept in a Docker volume)
npm run migrate
docker compose down
```

PostgreSQL applies `POSTGRES_USER` and `POSTGRES_PASSWORD` only when it first creates its data volume. If you change them afterwards, run `docker compose down -v` and start again (this erases the local data).

Migrations are SQL files in `migrations/`, applied in filename order and recorded in the `pgmigrations` table. `npm run migrate` applies the ones not yet applied.

## Seed data

`npm run seed` loads a fixed dataset for local development and the performance tests (NFR-DEV-02), after `npm run migrate`:

- 10 users, `seed-user-01@example.com` to `seed-user-10@example.com`, all with the password `seed-password`
- for each user, 2 income and 8 expense categories, 4 of them with a monthly limit
- 1,000 transactions per user over the 12 months up to `SEED_REFERENCE_DATE` (2026-10-31 by default), with a monthly salary and rent

Every run produces exactly the same data, ids included. Running it again replaces the seed users and their data; other accounts are left untouched. `docker compose up` runs it every time the API container starts, so changes made to the seed users do not survive a restart. It refuses to run when `NODE_ENV` is `production`, because the seed password is public.

## Scripts

| Command            | What it does                                                                        |
| ------------------ | ----------------------------------------------------------------------------------- |
| `npm start`        | Starts the server (reads `.env` if present)                                         |
| `npm run migrate`  | Applies the database migrations (reads `.env` if present)                           |
| `npm run seed`     | Loads the seed dataset (reads `.env` if present)                                    |
| `npm test`         | Runs the Mocha test suite (reads `.env` if present)                                 |
| `npm run lint`     | Runs ESLint                                                                         |
| `npm run perf`     | Validates seeded data, warms up, then benchmarks both endpoints five times          |
| `npm run format`   | Formats the code with Prettier                                                      |
| `npm run coverage` | Runs the tests with c8 coverage                                                     |
| `npm run report`   | Runs the tests with c8 and writes the HTML and lcov coverage reports to `coverage/` |
| `npm run mutation` | Runs Stryker mutation testing on `src/` and writes `reports/mutation/mutation.html` |
| `npm run release`  | Creates `release/next` from the latest `develop` and pushes it (see below)          |

`npm run perf` needs a running API and a migrated, seeded development database. It performs a 5-second warm-up plus five 30-second runs per endpoint with 20 connections, then writes `docs/performance-results/latest.json` and `docs/performance-results/latest.md`. See [the performance protocol](docs/performance.md) for setup and pass criteria.

## Releasing a version

semantic-release picks the version from the commit messages since the last tag: a `feat:` commit gives a minor version (0.1.0 → 0.2.0), only `fix:` commits give a patch (0.1.0 → 0.1.1). You never edit the version, the changelog or the tag yourself.

### Every release

1. Check that everything you want to release is merged into `develop`, and commit or stash your own work.
2. Run `npm run release`. It creates `release/next` from the latest `develop` and pushes it.
3. Open the merge request with the link the push prints (or Merge requests > New: source `release/next`, target `main`). Title it `chore: release`.
4. When the pipeline is green, merge it **without squashing** (untick "Squash commits"): semantic-release reads every commit since the last tag.
5. Watch the `main` pipeline (Build > Pipelines). The `release` job log shows the new version, then you find the tag `vX.Y.Z` in Code > Tags, the package in Deploy > Package registry, the Docker image in the artifacts of the `docker-image` job (see [Released image](#released-image)) and the release notes at the top of `CHANGELOG.md`. If the log says there are no relevant changes, no `feat:` or `fix:` commit was merged since the last tag, and nothing is published.
6. Open a merge request from `main` into `develop`, titled `chore: merge main back into develop`, and merge it without squashing, so that `develop` gets the new version and changelog. Do not delete the source branch.
7. Update your local copy: `git switch develop && git pull`.

### Releasing 1.0.0

Commits alone never take a 0.x version to 1.0.0. Between steps 2 and 3, while you are on `release/next`, add an empty commit with a `BREAKING CHANGE:` footer and push it:

```bash
git commit --allow-empty -m "chore: release 1.0.0" -m "BREAKING CHANGE: first stable version"
git push
```

Then continue from step 3: the `release` job publishes 1.0.0, and the changelog lists "first stable version" under **BREAKING CHANGES**.

`npm run perf` uses the first seeded account by default and runs each endpoint for 30 seconds with 20 connections. Set `PERF_BASE_URL`, `PERF_EMAIL`, `PERF_PASSWORD` or `PERF_MONTH` to override its defaults. See [the performance report](docs/performance.md) for the targets and results.

## API documentation

For all API requests, including authentication and error details, follow the [interactive API documentation](http://localhost:3000/api/v1/docs). The [OpenAPI specification](openapi/spec.yaml) is the complete reference.

## Using the web app

If the Docker services are not already running, start them with `docker compose up --build -d` (see [Running with Docker](#running-with-docker)). Then open http://localhost:8080. You can sign in with an existing account or select **Create account**. The screenshots show the local seed account and sample data; its credentials are listed in [Running with Docker](#running-with-docker).

![Web app sign-in screen](docs/images/web-login.png)

After signing in, the **Overview** tab shows your current balance, monthly totals, category statistics, and transactions. Update the starting balance using the field at the top. Use the month controls to change the statistics shown.

To record a transaction, enter its date, label, category, and amount in the form above the transactions list. The category determines whether it is income or an expense. Use **Edit** or **Delete** beside a transaction to change or remove it; **See more** loads the next page.

![Web app overview](docs/images/web-overview.png)

A new account has no categories, so add categories before recording transactions. In the **Categories** tab, enter a name and choose **Expense** or **Income**. Monthly limits are available for expense categories. Use the fields and **Save** buttons in the list to update categories, or **Delete** to remove one. A category that is still used by transactions cannot be deleted.

![Category management tab](docs/images/web-categories.png)

Select **Log out** to end your session. **Delete account** permanently deletes your account and its data.
