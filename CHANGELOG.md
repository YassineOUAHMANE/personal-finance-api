# Changelog

## [1.0.1](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/compare/v1.0.0...v1.0.1) (2026-11-27)


### Bug Fixes

* align rate limit error with OpenAPI ([80e9e87](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/80e9e878d1c3e6a54f1fdc50d8a2de2e380dcdc0))

# [1.0.0](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/compare/v0.2.0...v1.0.0) (2026-11-27)


### Bug Fixes

* clear SonarQube issues in npm run perf ([73f7661](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/73f76615fe68cfdf14e171aaaf5a9de9382b88ba))


### chore

* release 1.0.0 ([cfed882](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/cfed8827d9bcd5952f37a45b7302a4d7e8d08f2e))


### BREAKING CHANGES

* first stable version

# [0.2.0](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/compare/v0.1.0...v0.2.0) (2026-11-24)


### Bug Fixes

* clean up expired auth rate-limit entries ([adf5b05](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/adf5b05a55cdc7025deff5c0eca328d4d40a1bf0))
* npm audit failure on CI ([b012afe](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/b012afe969e72f3213cc6a00099ab4aaa542b6e1))
* remove backtracking regex from isPublic ([#16](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/issues/16)) ([c5c116b](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/c5c116bbda3ea26b17ee35d0807686dfffddf588))


### Features

* add categories ([5181fee](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/5181fee0c03093eaa3fa23ea8bd410311ffafc72))
* add profile, balance and account deletion ([38c211d](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/38c211dd64eaa46bd2aa806ddca79be5b3dee5a1))
* add seed dataset ([#9](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/issues/9)) ([780252b](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/780252b680ce205782827b63d5a611b6408b7131))
* add spending per category ([a2fcd8a](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/a2fcd8aabb8ece227179168a0e2ce538f2eeab2f))
* isolate rate limit state in integration tests ([7ff392a](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/7ff392a207978159dc0681b502526f3e9f4afdcc))
* Monthly statistics ([5d88ff8](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/5d88ff8d43e60dd34460189ec228e9f99befa449))
* rate limit login and register ([24ce698](https://im2ag-gitlab.univ-grenoble-alpes.fr/ngs/2026-2027/team_04/template/commit/24ce698e48e91b5b9ed3023960225dd2cb9a1575))

## After 0.1.0, written by hand before semantic-release

### Added

- A web page at http://localhost:8080, served by a new `web` service, to manage the account, transactions and categories and see the statistics. (#28)
- `docker compose up` loads the seed data, so you can log in as `seed-user-01@example.com` with the password `seed-password`. (#28)
- `GET /stats/monthly?months=6` returns the income, expenses and net savings (income minus expenses) of each of the last `months` months, the current one included, oldest first; `months` is between 1 and 60 and defaults to 6. A month without transactions is returned with zeros. Everything is computed in SQL. (#26)
- Mutation testing with Stryker on `src/`: `npm run mutation` writes the HTML report to `reports/mutation/` and fails below a 60 % mutation score. The `mutation` CI job runs it on every merge into `develop` and keeps the report as an artifact. (#21)
- Auth login and registration requests are now limited to 5 attempts per 15 minutes per client IP by default. The limit and window are configurable with `AUTH_RATE_LIMIT` and `AUTH_RATE_LIMIT_WINDOW_MS`; exceeded requests answer 429 with `Retry-After`.
- Security test suite, built from the routes of `openapi/spec.yaml` so new routes are covered automatically: every protected route answers 401 without a token or with an expired one, and another user gets 404 on every `{id}` route. (#22)
- `GET` and `POST /transactions`, `GET`, `PATCH` and `DELETE /transactions/{id}`: each user records, reads, updates and deletes their transactions (amount, date, label and category; the type is the kind of the category). The list is newest first, can be filtered by `from`, `to`, `type` and `categoryId`, and is paginated with `page` and `limit` (20 by default, 100 at most) with the `total`. An amount with more than two decimal places, or above 9999999999.99, answers 400, and so does a date that does not exist, such as 2026-02-30 (formats are now validated in `full` mode); a category that does not exist or belongs to another user answers 404. (#18)
- `POST /auth/refresh` renews the access and refresh tokens; `POST /auth/logout` clears the refresh cookie. (#8)
- `GET /stats/by-category?month=YYYY-MM` returns, for each expense category, the amount spent in the month and its share of the month's expenses, plus the remaining amount and the percentage used when the category has a monthly limit; everything is computed in SQL. (#15)
- `GET` and `POST /categories`, `PATCH` and `DELETE /categories/{id}`: each user lists, creates, renames and deletes their categories, and sets or removes the monthly limit of an expense category. The kind is fixed at creation; a monthly limit on an income category answers 422, a name already used 409, and deleting a category that transactions still use 409. (#14)
- `GET /me` returns the profile and the current balance (starting balance plus incomes minus expenses, summed in SQL); `PATCH /me` sets the starting balance; `DELETE /me` erases the account with all its categories and transactions. (#12)
- SonarQube analysis in every pipeline, with the c8 coverage report; a failed quality gate fails the pipeline and blocks the merge. (#10)
- `npm run seed` loads a fixed dataset for development and performance tests: 10 users with a known password, their categories and 1,000 transactions each over 12 months, identical on every run. (#9)

### Changed

- Releases are automated: merging into `main` runs semantic-release, which computes the version from the commit messages, adds the release notes to this file, tags `vX.Y.Z` and publishes the npm package. `npm run release` creates and pushes the `release/next` branch. commitlint checks the title and every commit of each merge request into `develop`. (#23)
- Mocha is back to version 11, because Stryker's Mocha runner cannot load Mocha 12 yet; its `serialize-javascript` dependency is raised to version 7 for a high-severity advisory. (#21)

### Removed

- A release now publishes only the npm package; the Docker image is built from the `Dockerfile` (`docker compose up --build`). (#13)

### Fixed

- `PATCH /me` (starting balance) and the monthly limit of a category now answer 400 for more than two decimal places or for a value the database cannot hold (below 0.01 for a limit, outside -9999999999.99 to 9999999999.99 for a balance). Before, extra decimals were silently rounded and a value that was too large answered 500. (#18)
- A URL made of thousands of slashes no longer slows the server down: the check for public routes no longer uses a regex with quadratic backtracking. (#16)

## [0.1.0] - 2026-11-09

### Added

- Release pipeline: a `vX.Y.Z` tag runs lint and tests, then publishes the npm package and the Docker image (`X.Y.Z` and `latest`) to the GitLab registry. `package.json` now has the project's name, repository URL and version `0.1.0`. (#13)
- `Dockerfile` (Node 24, production dependencies only, non-root user) and an `api` service in `docker-compose.yml`: `docker compose up` starts PostgreSQL and the API, and applies the migrations. (#7)
- Developer artifacts: this changelog, coding conventions in `CONTRIBUTING.md`, and the technical-debt list in `docs/technical-debt.md`. (#4)
- OpenAPI contract for every Must route in `openapi/spec.yaml`, including the 503 answer of `GET /health`.
- Project tooling: ESLint, Prettier, c8 coverage and Supertest, with the npm scripts `start`, `test`, `lint`, `format` and `coverage`.
- `createApp()` app factory in `src/server.js`; `index.js` only starts the server, on the port from `PORT`.
- `.env.example`, a merge request template, and the environment variables in `user-manual.md`.
- Registration and login (`POST /auth/register`, `POST /auth/login`) with bcrypt-hashed passwords and a 1-hour access token, and a middleware that answers 401 on every protected route without a valid token.
