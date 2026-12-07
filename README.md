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

## How we worked

Four developers, **24 tracked issues**, **33 reviewed merge requests** and **4 automated releases** (v0.1.0 → v1.0.1). Every change started as an issue, went through its own branch and a merge request, and reached users only through an automated release.

### Branching model (Gitflow)

```mermaid
gitGraph
  commit id: "spec, OpenAPI, auth" tag: "v0.1.0"
  branch develop
  checkout develop
  branch feat-ISSUE-14-categories
  checkout feat-ISSUE-14-categories
  commit id: "feat: add categories"
  checkout develop
  merge feat-ISSUE-14-categories id: "merge #14"
  branch fix-ISSUE-16-regex
  checkout fix-ISSUE-16-regex
  commit id: "fix: isPublic regex"
  checkout develop
  merge fix-ISSUE-16-regex id: "merge #16"
  branch feat-ISSUE-18-transactions
  checkout feat-ISSUE-18-transactions
  commit id: "feat: transactions"
  checkout develop
  merge feat-ISSUE-18-transactions id: "merge #18"
  branch release-next
  checkout release-next
  commit id: "release MR"
  checkout main
  merge release-next tag: "v0.2.0"
  checkout develop
  merge main id: "back-merge"
```

- `main` only holds released versions; `develop` collects finished work.
- Each task gets a branch named `<category>/ISSUE-<n>-<description>` (`feat/`, `fix/`, `ui/`, `refactor/`, `chore/`).
- Commits follow Conventional Commits (`feat: add categories (#14)`), so the history links every change to its issue.

### From issue to release

```mermaid
flowchart LR
  A[Issue on the board] --> B[Branch from develop]
  B --> C[Commits<br/>feat: / fix: / chore:]
  C --> D["Merge request<br/>description + Closes #n"]

  subgraph CI[Merge request pipeline]
    direction TB
    L[ESLint + Prettier] --> AU[npm audit]
    AU --> CL[commitlint]
    CL --> T[Tests on PostgreSQL<br/>+ coverage]
    T --> S[SonarQube<br/>quality gate]
  end

  D --> CI
  CI --> R{Green pipeline<br/>+ 1 approval}
  R -- changes requested --> C
  R -- approved --> M[Merge into develop]
  M --> MU[Mutation tests<br/>Stryker ≥ 60 %]
  MU --> RN[release/next → main]

  subgraph REL[Release pipeline on main]
    direction TB
    SR[semantic-release<br/>version from commits] --> CH[CHANGELOG + tag vX.Y.Z]
    CH --> P[npm package + Docker image]
  end

  RN --> REL
  REL --> BM[Back-merge main → develop]
```

- **Nothing merges without review:** a merge request needs a green pipeline and an approval from another team member. Reviews checked behavior against the spec, not only the code (for example rounding of amounts, rate-limit memory use, error formats).
- **Quality gates are automatic:** lint, security audit, commit format, tests and the SonarQube gate run on every merge request; mutation tests run after each merge into `develop`.
- **Releases are hands-off:** semantic-release reads the commit types (`feat:` → minor, `fix:` → patch), writes the changelog, tags the version and publishes the npm package and Docker image.
- **Decisions are written down:** the [specification](specification.md) with requirement ids, the [OpenAPI contract](openapi/spec.yaml), the [changelog](CHANGELOG.md), the [contribution guide](CONTRIBUTING.md) and the [technical debt](docs/technical-debt.md) list.

## Tech stack

Node.js 24, Express 5, PostgreSQL 17, node-pg-migrate, express-openapi-validator, Swagger UI, JWT, bcrypt, Docker Compose, nginx, Mocha, Supertest, c8, Stryker, ESLint, Prettier, SonarQube, semantic-release.

## Team

Yassine Ouahmane, Rabii Abouaissa, Fatima Zahra Boujrad and Chaima Ait Ali.

This repository is a snapshot of the final version; development happened on the university's GitLab.
