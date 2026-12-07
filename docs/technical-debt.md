# Technical debt

Known shortcuts and inconsistencies, with what it would take to fix them. This list is updated whenever a decision adds or removes debt, and checked before every release.

Last reviewed: 2026-11-22.

## Security simplifications

These are deliberate choices, described in spec §6.

| Item                                                                                                | Impact                                                                                                                           | Fix                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plain HTTP.** The API does not serve HTTPS.                                                       | Passwords and tokens travel unencrypted between client and server. The refresh cookie's `Secure` flag assumes HTTPS.             | Put a TLS-terminating reverse proxy in front of the API, and turn on Express's `trust proxy` so the rate limit counts the client's IP, not the proxy's. |
| **Refresh tokens cannot be revoked.** They are not stored; logout only clears the browser's cookie. | A stolen refresh token stays valid for up to 7 days, and an access token for up to 1 hour after logout.                          | Store refresh tokens (or their hash) in the database and check them on refresh; delete them on logout and on account deletion.                          |
| **Rate-limit counters live in memory.**                                                             | Counters reset when the server restarts and are not shared between instances, so running several instances multiplies the limit. | Keep the counters in a shared store, such as Redis or a PostgreSQL table.                                                                               |

## Known inconsistencies

| Inconsistency                                                                                                | Where               | Fix                                                                 |
| ------------------------------------------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------- |
| No 500 response is documented, although the error handler answers unexpected errors with the `Error` schema. | `openapi/spec.yaml` | Add a shared `InternalError` response under `components/responses`. |

## Tooling

| Item                                                                                                                     | Impact                                                                                                                 | Fix                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Mocha 11, not 12.** Stryker's Mocha runner (10.1.1) cannot load Mocha 12, whose CLI files end in `.cjs`.               | Mocha 11 pulls in a `serialize-javascript` with a high-severity advisory, so `package.json` overrides it to version 7. | Move back to Mocha 12 once a Stryker release supports it, and remove the override.                                                        |
| **Mutation tests run after the merge.** The `mutation` job is too slow for merge requests, so it runs on `develop` only. | A merge request can bring the mutation score under 60 %; only the `develop` pipeline after the merge shows it.         | Make the run faster, for example with one database per Stryker worker so that several workers run at once, then run it on merge requests. |
