# Performance benchmark results

- Run: 2026-11-26T15:16:27.842Z
- Commit: `f1609c07334c9502bd16195fa2c4a857fca4b44d`
- Environment: API on host, PostgreSQL in Docker (see docker-compose.yml), load generator on same host
- Machine: Linux 7.0.0-30-generic (x64); Intel(R) Core(TM) Ultra 7 265; 20 logical cores; 30.8 GiB RAM; Node v24.21.0
- Workload: 20 connections; 5 × 30s measured runs per endpoint; 5s warm-up; seed reference 2026-10-31

## Targets

| Metric        |      Target |
| ------------- | ----------: |
| p99 latency   |    < 200 ms |
| Throughput    | ≥ 200 req/s |
| HTTP 5xx rate |          0% |

## Results

| Endpoint                           |  p50 ms | p97.5 ms |  p99 ms |   max ms |          Throughput req/s |  5xx rate | Passes |
| ---------------------------------- | ------: | -------: | ------: | -------: | ------------------------: | --------: | -----: |
| `/transactions`                    | 3 [3–3] |  5 [5–5] | 5 [5–5] | 9 [9–11] | 6160.27 [6105.07–6200.67] | 0% [0–0%] |    5/5 |
| `/stats/by-category?month=2026-10` | 2 [2–2] |  4 [4–4] | 4 [4–4] | 8 [7–14] |     7572.54 [7550–7626.8] | 0% [0–0%] |    5/5 |

Each row reports median [min–max] across measured runs. The JSON file alongside this report contains per-run response counts, HTTP status counts, timeouts, connection errors, and raw latency percentiles.
