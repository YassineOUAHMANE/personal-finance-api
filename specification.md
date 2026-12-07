# Specification

## 1. Overview

Personal finance API is a RESTful Node.js API where each user tracks their own income and expenses, sorted into categories, with one currency and one balance. A monthly limit on an expense category works as a budget.

**Conventions.** Each requirement has an id (FR-… functional, NFR-… non-functional) and a priority: Must (minimum viable API) or Should (only once every Must item works). Any item not delivered is listed as technical debt in the developer artifacts.

## 2. Actors

There is one actor: the **user**, a person identified by an email and a password. Before logging in, they can only register, log in and read the API documentation. Once authenticated, they manage their own data only.

## 3. Domain concepts

A user owns categories and transactions; each transaction has exactly one category. Amounts are decimal numbers with two decimal places (20.35).

| Concept     | What it is                                                                     | Key attributes                                                                                                |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| User        | A person identified by email and password; holds the currency and the balance  | email, password hash, currency (ISO 4217, e.g. EUR), starting balance, current balance (computed), created at |
| Category    | Groups transactions (Food, Rent, Salary) and sets their type                   | name, kind (income or expense), optional monthly limit (expense categories only)                              |
| Transaction | An income or an expense the user records; its type is the kind of its category | amount, date, label, category                                                                                 |

## 4. Functional requirements

Four modules hold 11 requirements, 10 of them Must.

### 4.1 Account

| ID        | Requirement                                                                                                                                              | Priority |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FR-ACC-01 | A visitor creates an account with an email, a password and a currency (EUR by default); the email must be unique. The currency cannot change afterwards. | Must     |
| FR-ACC-02 | A user logs in with email and password and receives an access token, required on every other route.                                                      | Must     |
| FR-ACC-03 | A user reads their profile, including the current balance (starting balance plus incomes minus expenses), and sets or corrects their starting balance.   | Must     |
| FR-ACC-04 | A user deletes their account; all their data is erased.                                                                                                  | Must     |
| FR-ACC-05 | When the access token expires, a user gets a new one from the refresh token received at login, without sending their password again.                     | Must     |
| FR-ACC-06 | A user logs out: the refresh token is removed from their browser, so they must log in again to get a new access token.                                   | Must     |

### 4.2 Categories

| ID        | Requirement                                                                                                                                                                                                | Priority |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FR-CAT-01 | A user creates, lists, renames and deletes their categories. The kind (income or expense) is fixed at creation; an expense category may carry a monthly limit, and a limit on an income category gets 422. | Must     |
| FR-CAT-02 | A category still used by transactions cannot be deleted (409 Conflict).                                                                                                                                    | Must     |

### 4.3 Transactions

| ID        | Requirement                                                                                                                                                      | Priority |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FR-TRX-01 | A user creates, reads, updates and deletes transactions: amount, date, label and exactly one category, whose kind makes the transaction an income or an expense. | Must     |
| FR-TRX-02 | A user lists transactions filtered by date range, type and category, newest first, paginated.                                                                    | Must     |

### 4.4 Statistics

| ID        | Requirement                                                                                                                                                                                     | Priority |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| FR-STA-01 | For a given month, the API returns spending per expense category: amount, share of the month's expenses and, for categories with a monthly limit, the remaining amount and the percentage used. | Must     |
| FR-STA-02 | The API returns income, expenses and net savings per month over the last N months (6 by default).                                                                                               | Should   |

## 5. Resources and endpoints

All routes live under `/api/v1`; every route needs an access token except registration, login, token refresh, logout, health and documentation. This table is the starting point for the OpenAPI file, where the exact schemas belong.

| Resource        | Main endpoints                                                                          | Requirements          |
| --------------- | --------------------------------------------------------------------------------------- | --------------------- |
| Auth (public)   | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` | FR-ACC-01, 02, 05, 06 |
| Me              | `GET /me` · `PATCH /me` (starting balance) · `DELETE /me`                               | FR-ACC-03, 04         |
| Categories      | `GET` `POST /categories` · `PATCH` `DELETE /categories/{id}`                            | FR-CAT                |
| Transactions    | `GET` `POST /transactions` · `GET` `PATCH` `DELETE /transactions/{id}`                  | FR-TRX                |
| Statistics      | `GET /stats/by-category?month=2026-10` · `GET /stats/monthly?months=6`                  | FR-STA                |
| System (public) | `GET /health` · `GET /docs` · `GET /openapi.json`                                       | NFR-OBS               |

## 6. Security and API protection

Users authenticate with email and password, then send a signed JWT as a bearer token on every request except registration, login, token refresh, logout, health and documentation. A refresh token, kept in a cookie, renews the JWT when it expires; logging out clears that cookie.

| ID         | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Priority |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-SEC-01 | Passwords are hashed with bcrypt and need at least 10 characters and at most 72 bytes in UTF-8, since bcrypt ignores everything after the 72nd byte. Registration and login answer 400 to a longer password, before any hashing. OpenAPI's `maxLength` counts characters, not bytes, so the code checks the byte length itself.                                                                                                                                                                                              | Must     |
| NFR-SEC-02 | Login returns a JWT signed with HS256 (secret from an environment variable), valid 1 hour and carrying only the user id. A missing, expired or invalid token gets 401.                                                                                                                                                                                                                                                                                                                                                       | Must     |
| NFR-SEC-03 | Every database query is scoped to the caller's user id. A resource belonging to someone else answers 404, so its existence does not leak.                                                                                                                                                                                                                                                                                                                                                                                    | Must     |
| NFR-SEC-04 | Every request is validated against the OpenAPI schema before reaching business code; unknown fields are rejected.                                                                                                                                                                                                                                                                                                                                                                                                            | Must     |
| NFR-SEC-05 | Secrets live only in environment variables or CI secrets; `npm audit` runs in the pipeline.                                                                                                                                                                                                                                                                                                                                                                                                                                  | Should   |
| NFR-SEC-06 | Login also sets a refresh token: a JWT signed with a second secret, valid 7 days, carrying only the user id, in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie limited to the path `/api/v1/auth`. `POST /auth/refresh` returns a new access token and renews the cookie; a missing, expired or invalid refresh token, or one whose user no longer exists, gets 401. `POST /auth/logout` needs no access token: it clears the cookie (same name and path, already expired) and answers 204, even when no cookie was sent. | Must     |
| NFR-SEC-07 | `POST /auth/login` and `POST /auth/register` accept at most 5 requests per 15 minutes per client IP address; further requests get 429 with a `Retry-After` header. The limit and the window come from environment variables, so tests can change them.                                                                                                                                                                                                                                                                       | Must     |

The API runs over plain HTTP: passwords and tokens travel unencrypted, which is listed as technical debt. A real deployment would put a TLS-terminating reverse proxy in front of the API, which the `Secure` flag on the refresh cookie assumes. Express's `trust proxy` setting would then have to be turned on, so the rate limit counts each client's IP and not the proxy's.

Two simplifications are also listed as technical debt: refresh tokens are not stored, so one cannot be revoked before it expires (logging out only deletes the browser's copy, and the access token stays valid until its hour runs out); rate-limit counters live in the server's memory, so they reset on restart and are not shared between instances.

The ownership rule of NFR-SEC-03 gets dedicated tests (section 9.2).

## 7. Performance and evaluation

Performance is judged on three metrics: p99 latency, throughput and server error rate, measured once, locally, before submission.

### 7.1 Implementation choices

| ID          | Requirement                                                                                                         | Priority |
| ----------- | ------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-PERF-01 | Transactions are indexed on (user, date) and on category; lists return 20 items by default and 100 at most.         | Must     |
| NFR-PERF-02 | Balances and statistics are computed by the database (`SUM`, `GROUP BY`), not by loading transactions into Node.js. | Must     |

### 7.2 Targets

| Metric                  | Target           | Scenario                                                                    |
| ----------------------- | ---------------- | --------------------------------------------------------------------------- |
| Latency p99             | < 200 ms         | 20 connections for 30 s on `GET /transactions` and `GET /stats/by-category` |
| Throughput              | ≥ 200 requests/s | Same                                                                        |
| Server error rate (5xx) | 0 %              | Same                                                                        |

Targets hold on a stated machine (a team member's laptop or a 2-vCPU container); every result is reported with the machine it ran on.

### 7.3 How it is measured

- **Tool.** autocannon (an npm package), run with `npm run perf`.
- **Dataset.** The seed script of NFR-DEV-02: 10 users with 1,000 transactions each, identical on every run.
- **Reporting.** Results go into a performance report in the repository.

## 8. API design and data integrity

The API follows REST conventions and handles money with care: exact decimal amounts, no floating-point arithmetic, consistent errors.

### 8.1 REST design rules

| ID         | Requirement                                                                                                                                                                                                                         | Priority |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-API-01 | Resource-oriented URIs with plural nouns, versioned under `/api/v1`. Correct methods and status codes: 200, 201 with `Location`, 204, 400 (invalid input), 401, 404, 409, 422 (business-rule violation), 429 (rate limit exceeded). | Must     |
| NFR-API-02 | Every error has the same JSON body: `status`, `message` and, for invalid input, the list of fields at fault.                                                                                                                        | Must     |
| NFR-API-03 | Amounts are decimal numbers with at most two decimal places ("amount": 20.35, in the user's currency); more decimals get 400. Dates use ISO 8601 (2026-10-05).                                                                      | Must     |
| NFR-API-04 | Lists are paginated with `page` and `limit` and return the total count.                                                                                                                                                             | Must     |

### 8.2 Data integrity

| ID         | Requirement                                                                                                                                                  | Priority |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| NFR-DAT-01 | Amounts are stored as NUMERIC(12,2) values in PostgreSQL (strictly positive for transactions) and summed in SQL, never as JavaScript floating-point numbers. | Must     |
| NFR-DAT-02 | Database constraints enforce the rules: foreign keys, unique email, unique category name per user; deleting a user cascades to all their data.               | Must     |

### 8.3 Database tables

Three PostgreSQL tables hold the data; the current balance and the statistics are computed by queries, never stored. Identifiers are UUIDs, so they cannot be guessed, and text lengths match the `maxLength` values in the OpenAPI file.

```mermaid
erDiagram
  users ||--o{ categories : owns
  users ||--o{ transactions : owns
  categories ||--o{ transactions : groups
```

**users**

| Column           | Type          | Constraints                           |
| ---------------- | ------------- | ------------------------------------- |
| id               | UUID          | Primary key, `gen_random_uuid()`      |
| email            | VARCHAR(254)  | Not null, unique, stored in lowercase |
| password_hash    | VARCHAR(60)   | Not null (bcrypt)                     |
| currency         | CHAR(3)       | Not null, default `'EUR'`             |
| starting_balance | NUMERIC(12,2) | Not null, default 0                   |
| created_at       | TIMESTAMPTZ   | Not null, default `now()`             |

**categories**

| Column        | Type          | Constraints                                                 |
| ------------- | ------------- | ----------------------------------------------------------- |
| id            | UUID          | Primary key, `gen_random_uuid()`                            |
| user_id       | UUID          | Not null, references `users` on delete cascade              |
| name          | VARCHAR(50)   | Not null, unique per user `(user_id, name)`                 |
| kind          | VARCHAR(7)    | Not null, `'income'` or `'expense'`                         |
| monthly_limit | NUMERIC(12,2) | Null, greater than 0, allowed only when kind is `'expense'` |

**transactions**

| Column      | Type          | Constraints                                                                                                                                                             |
| ----------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id          | UUID          | Primary key, `gen_random_uuid()`                                                                                                                                        |
| user_id     | UUID          | Not null, references `users` on delete cascade                                                                                                                          |
| category_id | UUID          | Not null; `(category_id, user_id)` references `categories (id, user_id)` on delete restrict, so a category in use cannot be deleted and always belongs to the same user |
| amount      | NUMERIC(12,2) | Not null, greater than 0                                                                                                                                                |
| date        | DATE          | Not null                                                                                                                                                                |
| label       | VARCHAR(100)  | Not null                                                                                                                                                                |

Indexes: `transactions (user_id, date)` for the filtered lists and monthly statistics, `transactions (category_id)` for the delete check and the per-category statistics. The composite foreign key needs a unique constraint on `categories (id, user_id)`.

## 9. Implementation, testing and delivery

The OpenAPI file is written first and drives everything else: request and response validation, and documentation. Nothing merges unless the pipeline is green.

### 9.1 Technical stack and local setup

The server is written by hand in JavaScript (ES modules) on Node.js (LTS) with Express, following the OpenAPI specification. Data is stored in PostgreSQL, and the whole application runs in Docker.

| ID         | Requirement                                                                                                                                                                                                                                                              | Priority |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| NFR-DEV-01 | `docker compose up` starts PostgreSQL and the API with no manual step: the database is created, migrations run, and the API starts once the database is ready.                                                                                                           | Must     |
| NFR-DEV-02 | `npm run seed` loads a fixed dataset for local development and performance tests: 10 users with known passwords, income and expense categories (some with a monthly limit) and 1,000 transactions each spread over the last 12 months. Every run produces the same data. | Must     |

### 9.2 Testing strategy

The top-down approach runs in three steps for each module:

1. Write the module's OpenAPI paths and schemas; the team reviews them in a merge request.
2. Write acceptance tests from the requirements; they fail at first.
3. Implement until they pass; response validation proves the responses still match the spec.

| Level       | What it checks                                                                               | Tool                                              | Gate                                                            |
| ----------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------- |
| Unit        | Pure domain logic: balance, budget status, statistics                                        | Mocha                                             | ≥ 90 % line coverage on domain code                             |
| Integration | Each endpoint against a real PostgreSQL; every response validated against its OpenAPI schema | Mocha, Supertest, PostgreSQL service in GitLab CI | Every Must and Should requirement has a test named after its id |
| Security    | Every protected route rejects missing or expired tokens; user B never reaches user A's data  | Mocha, routes enumerated from the spec            | 100 % of routes                                                 |
| Mutation    | How many injected bugs (mutants) the tests catch                                             | Stryker                                           | Mutation score ≥ 60 %                                           |
| Performance | The section 7 scenario, run locally                                                          | autocannon                                        | Section 7 targets met                                           |

Overall line coverage, measured with c8, stays at or above 80 %. The pipeline publishes the coverage and mutation reports, and SonarQube reads the coverage report.

### 9.3 CI/CD pipeline

The pipeline runs on GitLab CI/CD and follows Gitflow. A red pipeline or a failed quality gate sends the work back to its author; only a reviewed, green merge request reaches a release, which publishes the Node.js package.

| ID        | Requirement                                                                                                                                                                                                                                                                   | Priority |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-CI-01 | Every merge request runs static checks and all test suites; merging needs a green pipeline and one approval from another member.                                                                                                                                              | Must     |
| NFR-CI-02 | Every pipeline runs a SonarQube analysis; a failed quality gate blocks the merge.                                                                                                                                                                                             | Must     |
| NFR-CI-03 | Gitflow: work branches named `<category>/ISSUE-<number>-<description>` (`feat/`, `fix/`, `ui/`, `refactor/`, `chore/`, see `CONTRIBUTING.md`) merge into `develop` through merge requests; `release/*` branches merge into `main` and are tagged with the version (`v1.2.0`). | Must     |
| NFR-CI-04 | Each release publishes the server as a versioned Node.js package to the GitLab package registry and keeps the versioned Docker image as an artifact of the release pipeline.                                                                                                  | Must     |
| NFR-CI-05 | Commits follow Conventional Commits; semantic-release computes the version and changelog on `main`.                                                                                                                                                                           | Should   |
| NFR-CI-06 | The merge-request pipeline finishes in under 10 minutes.                                                                                                                                                                                                                      | Should   |

### 9.4 Observability

| ID         | Requirement                                                                                                     | Priority |
| ---------- | --------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-OBS-01 | `GET /health` answers 200 when the server and its database are reachable.                                       | Must     |
| NFR-OBS-02 | The server logs each request to the console: method, path, status code and duration.                            | Should   |
| NFR-OBS-03 | The OpenAPI document is served at `/openapi.json` and rendered at `/docs`, always matching the running version. | Must     |

### 9.5 Documentation and developer artifacts

| ID         | Requirement                                                                                                                        | Priority |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------- |
| NFR-DOC-01 | A user guide in the repository explains how to authenticate and walks through the main requests with examples.                     | Must     |
| NFR-DOC-02 | The repository holds the developer artifacts: changelog, coding conventions (lint rules, commit format) and a technical-debt list. | Must     |

## 10. Priorities

The minimum viable API is the 35 Must items.

| Requirements                     | Must | Should |
| -------------------------------- | ---- | ------ |
| Functional (section 4)           | 11   | 1      |
| Non-functional (sections 6 to 9) | 24   | 4      |
| Total                            | 35   | 5      |
