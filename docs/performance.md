# Performance test

## Goal

Can the API serve its two main read endpoints to 20 concurrent clients within the latency, throughput, and error targets under steady-state load with warm caches?

## Workload

The benchmark runs `GET /api/v1/transactions` and `GET /api/v1/stats/by-category` with 20 concurrent connections. It authenticates as one seeded user with 1,000 transactions, matching the per-user workload in the deterministic seed dataset while keeping the scenario focused and repeatable.

## Targets

- **p99 latency < 200 ms.** This keeps API reads responsive for interactive UI use.
- **Throughput ≥ 200 requests/s.** This gives substantial headroom over expected interactive traffic for this personal-finance API.
- **HTTP 5xx rate = 0%.** A load test should not produce server failures at the target concurrency.

## Method

The harness validates the seeded user's transaction and expense-category counts, then runs a separate 5-second warm-up followed by five measured 30-second runs per endpoint. Each measured run must meet every target and have no non-200 responses, connection errors, or timeouts; an endpoint passes only if all five runs pass. The JSON artifact preserves each run and the Markdown artifact summarizes the results.

## How to run

1. Start PostgreSQL and the API using the project's local configuration.
2. Run `npm run migrate`.
3. Run `npm run seed` with a fixed `SEED_REFERENCE_DATE`.
4. Run `npm run perf`.

The benchmark writes `docs/performance-results/latest.json` and `docs/performance-results/latest.md`.

## Results

See the [latest generated performance results](performance-results/latest.md).
