# Personal Finance API

A REST API in Node.js and PostgreSQL where each user tracks their income and expenses, sorts them into categories, sets monthly budgets and gets spending statistics. It comes with a small web client, and the whole stack starts with one `docker compose up`.

Built as a 4-person team project for the Next Generation Software course at Université Grenoble Alpes (2026–2027), following a spec-first, test-driven workflow with a full CI/CD pipeline.

![Web client: categories and monthly limits](docs/images/web-categories.png)

## Features

- **Accounts:** register, log in, refresh and log out with JWT access tokens (1 h) and an `HttpOnly` refresh-token cookie (7 days). Passwords are hashed with bcrypt.
- **Categories:** income and expense categories, with an optional monthly limit used as a budget.
- **Transactions:** record, filter (`from`, `to`, `type`, `categoryId`) and paginate incomes and expenses. Amounts are exact decimals (`NUMERIC(12,2)`), never floats.
- **Statistics:** spending per category for a month (with the remaining budget) and income, expenses and savings per month, all computed in SQL.
- **Profile:** current balance, starting balance, and account deletion that erases all the user's data.

## Quick start

```bash
cp .env.example .env
docker compose up --build
```

| Service    | URL                               |
| ---------- | --------------------------------- |
| API        | http://localhost:3000/api/v1      |
| API docs   | http://localhost:3000/api/v1/docs |
| Web client | http://localhost:8080             |

The API applies the database migrations on startup. `npm run seed` loads 10 demo users with 1,000 transactions each. See the [user manual](user-manual.md) for local development and a walkthrough of the main requests.

## API

All routes are under `/api/v1`. Everything except register, login, refresh, logout, health and docs needs a bearer token.

| Method                 | Route                | Description                                   |
| ---------------------- | -------------------- | --------------------------------------------- |
| `POST`                 | `/auth/register`     | Create an account                             |
| `POST`                 | `/auth/login`        | Log in                                        |
| `POST`                 | `/auth/refresh`      | Get a new access token                        |
| `POST`                 | `/auth/logout`       | Log out                                       |
| `GET` `PATCH` `DELETE` | `/me`                | Profile and balance, starting balance, delete |
| `GET` `POST`           | `/categories`        | List and create categories                    |
| `PATCH` `DELETE`       | `/categories/{id}`   | Rename, change the limit, delete              |
| `GET` `POST`           | `/transactions`      | List (filtered, paginated) and record         |
| `GET` `PATCH` `DELETE` | `/transactions/{id}` | Read, update, delete                          |
| `GET`                  | `/stats/by-category` | Spending per category for a month             |
| `GET`                  | `/stats/monthly`     | Income, expenses and savings per month        |
| `GET`                  | `/health`            | Server and database status                    |

The contract lives in [`openapi/spec.yaml`](openapi/spec.yaml), and every request and response is validated against it at runtime.

## Engineering

- **Spec first:** the [specification](specification.md) lists every functional and non-functional requirement, then the OpenAPI contract, then the code.
- **Security:** every query is scoped to the caller, so another user's resource answers 404. Login and register are rate-limited per IP (429 with `Retry-After`). A security test suite reads the routes from the OpenAPI spec and checks the 401 and 404 rules on every one of them.
- **Testing:** Mocha and Supertest against a real PostgreSQL database, c8 coverage, and Stryker mutation testing with a 60 % minimum score.
- **Performance:** on seeded data, the transaction list and the category stats answer in under 5 ms at p99 with about 6,000 req/s. See the [benchmark](docs/performance.md).
- **CI/CD** (GitLab CI): lint, `npm audit`, tests, a SonarQube quality gate and commitlint on every merge request; semantic-release computes the version, writes the [changelog](CHANGELOG.md) and publishes the npm package.
- **Gitflow** with Conventional Commits, documented in [CONTRIBUTING.md](CONTRIBUTING.md). Known shortcuts are tracked in the [technical debt](docs/technical-debt.md) list.

## Tech stack

Node.js 24, Express 5, PostgreSQL 17, node-pg-migrate, express-openapi-validator, Swagger UI, JWT, bcrypt, Docker Compose, nginx, Mocha, Supertest, c8, Stryker, ESLint, Prettier, SonarQube, semantic-release.

## Team

Yassine Ouahmane, Rabii Abouaissa, Fatima Zahra Boujrad and Chaima Ait Ali.

This repository is a snapshot of the final version; development happened on the university's GitLab.
