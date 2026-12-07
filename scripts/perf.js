import autocannon from 'autocannon';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { dirname, resolve } from 'node:path';

const BASE_URL = (
  process.env.PERF_BASE_URL || 'http://127.0.0.1:3000/api/v1'
).replace(/\/$/, '');
const EMAIL = process.env.PERF_EMAIL || 'seed-user-01@example.com';
const PASSWORD = process.env.PERF_PASSWORD || 'seed-password';
const SEED_REFERENCE_DATE = process.env.SEED_REFERENCE_DATE || '2026-10-31';
const MONTH = SEED_REFERENCE_DATE.slice(0, 7);
const CONNECTIONS = 20;
const DURATION = 30;
const WARMUP_DURATION = 5;
const RUNS = 5;
const EXPECTED_TRANSACTIONS = Number(
  process.env.PERF_EXPECTED_TRANSACTIONS || 1000,
);
const EXPECTED_EXPENSE_CATEGORIES = Number(
  process.env.PERF_EXPECTED_EXPENSE_CATEGORIES || 8,
);
const OUTPUT_PATH = 'docs/performance-results/latest.json';
const TARGETS = {
  p99: 200,
  requestsPerSecond: 200,
  serverErrorRate: 0,
};

async function getAccessToken() {
  const response = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!response.ok) {
    throw new Error(
      `Login failed with HTTP ${response.status}; check PERF_EMAIL, PERF_PASSWORD, and the seeded database.`,
    );
  }
  const body = await response.json();
  if (!body.accessToken) {
    throw new Error('Login response did not contain an access token.');
  }
  return body.accessToken;
}

function runBenchmark(path, accessToken, duration = DURATION) {
  return new Promise((resolve, reject) => {
    autocannon(
      {
        url: `${BASE_URL}${path}`,
        method: 'GET',
        headers: { authorization: `Bearer ${accessToken}` },
        connections: CONNECTIONS,
        duration,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );
  });
}

async function checkEndpoint(path, accessToken) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (response.status !== 200) {
    throw new Error(
      `Preflight for ${path} failed with HTTP ${response.status}; check the API and seed data.`,
    );
  }
  return response.json();
}

async function validateSeed(accessToken) {
  const transactions = await checkEndpoint(
    `/transactions?limit=1`,
    accessToken,
  );
  if (transactions.total !== EXPECTED_TRANSACTIONS) {
    throw new Error(
      `Seed check failed: expected ${EXPECTED_TRANSACTIONS} transactions for ${EMAIL}, found ${transactions.total}. Re-run the seed script or adjust PERF_EXPECTED_TRANSACTIONS.`,
    );
  }

  const categories = await checkEndpoint(
    `/stats/by-category?month=${encodeURIComponent(MONTH)}`,
    accessToken,
  );
  if (
    !Array.isArray(categories) ||
    categories.length !== EXPECTED_EXPENSE_CATEGORIES
  ) {
    const actualCount = Array.isArray(categories)
      ? categories.length
      : 'a non-array response';
    throw new Error(
      `Seed check failed: expected ${EXPECTED_EXPENSE_CATEGORIES} expense categories, found ${actualCount}. Re-run the seed script or adjust PERF_EXPECTED_EXPENSE_CATEGORIES.`,
    );
  }
}

function machineDescription() {
  const cpus = os.cpus();
  return {
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: cpus[0]?.model ?? 'unknown',
    logicalCores: cpus.length,
    memoryGiB: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    node: process.version,
  };
}

function summarize(path, result, runNumber) {
  const statusCounts = Object.entries(result.statusCodeStats || {}).map(
    ([status, stats]) => [Number(status), Number(stats.count)],
  );
  const responseCount = statusCounts.reduce((sum, [, count]) => sum + count, 0);
  const serverErrors = statusCounts.reduce(
    (total, [status, count]) => (status >= 500 ? total + count : total),
    0,
  );
  const errorRate =
    responseCount === 0 ? 0 : (serverErrors / responseCount) * 100;
  const nonOkResponses = statusCounts.reduce(
    (total, [status, count]) => (status !== 200 ? total + count : total),
    0,
  );
  const measurements = {
    p50: result.latency.p50,
    p97_5: result.latency.p97_5,
    p99: result.latency.p99,
    max: result.latency.max,
    requestsPerSecond: result.requests.average,
    serverErrorRate: errorRate,
    timeouts: result.timeouts ?? 0,
    connectionErrors: result.errors,
    nonOkResponses,
    responses: responseCount,
    durationSeconds: result.duration,
    statusCodeStats: result.statusCodeStats || {},
  };
  const passed =
    measurements.p99 < TARGETS.p99 &&
    measurements.requestsPerSecond >= TARGETS.requestsPerSecond &&
    measurements.serverErrorRate === TARGETS.serverErrorRate &&
    measurements.timeouts === 0 &&
    result.errors === 0 &&
    nonOkResponses === 0 &&
    responseCount > 0;

  console.log(`\n${path} — measured run ${runNumber}`);
  console.log(
    `  latency p50/p97.5/p99/max: ${measurements.p50}/${measurements.p97_5}/${measurements.p99}/${measurements.max} ms`,
  );
  console.log(
    `  p99 latency: ${measurements.p99} ms (target < ${TARGETS.p99} ms)`,
  );
  console.log(
    `  throughput: ${measurements.requestsPerSecond} req/s (target >= ${TARGETS.requestsPerSecond} req/s)`,
  );
  console.log(
    `  5xx rate: ${measurements.serverErrorRate.toFixed(3)}% (target ${TARGETS.serverErrorRate}%)`,
  );
  console.log(
    `  non-200 responses: ${nonOkResponses}; connection errors: ${result.errors}; timeouts: ${measurements.timeouts}`,
  );
  console.log(`  result: ${passed ? 'PASS' : 'FAIL'}`);

  return { ...measurements, passed };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarizeRuns(runs) {
  const summarizeMetric = (key) => {
    const values = runs.map((run) => run[key]);
    return {
      median: median(values),
      min: Math.min(...values),
      max: Math.max(...values),
    };
  };
  return {
    p50Ms: summarizeMetric('p50'),
    p97_5Ms: summarizeMetric('p97_5'),
    p99Ms: summarizeMetric('p99'),
    maxLatencyMs: summarizeMetric('max'),
    requestsPerSecond: summarizeMetric('requestsPerSecond'),
    serverErrorRatePercent: summarizeMetric('serverErrorRate'),
    passedEveryRun: runs.every((run) => run.passed),
  };
}

function gitCommit() {
  try {
    const args = ['rev-parse', 'HEAD'];
    return execFileSync('git', args, { encoding: 'utf8' }).trim(); // NOSONAR: dev-only script
  } catch {
    return 'unknown';
  }
}

function renderMarkdown(report) {
  const lines = [
    '# Performance benchmark results',
    '',
    `- Run: ${report.timestamp}`,
    `- Commit: \`${report.gitCommit}\``,
    `- Environment: ${report.environment.placement}`,
    `- Machine: ${report.machine.os}; ${report.machine.cpu}; ${report.machine.logicalCores} logical cores; ${report.machine.memoryGiB} GiB RAM; Node ${report.machine.node}`,
    `- Workload: ${report.workload.connections} connections; ${report.workload.measuredRunsPerEndpoint} × ${report.workload.measuredDurationSeconds}s measured runs per endpoint; ${report.workload.warmupDurationSeconds}s warm-up; seed reference ${report.workload.seedReferenceDate}`,
    '',
    '## Targets',
    '',
    '| Metric | Target |',
    '|---|---:|',
    `| p99 latency | < ${report.targets.p99} ms |`,
    `| Throughput | ≥ ${report.targets.requestsPerSecond} req/s |`,
    `| HTTP 5xx rate | ${report.targets.serverErrorRate}% |`,
    '',
    '## Results',
    '',
    '| Endpoint | p50 ms | p97.5 ms | p99 ms | max ms | Throughput req/s | 5xx rate | Passes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const endpoint of report.endpoints) {
    const { summary } = endpoint;
    const range = (metric, suffix = '') =>
      `${metric.median}${suffix} [${metric.min}–${metric.max}${suffix}]`;
    const passes = `${endpoint.runs.filter((run) => run.passed).length}/${endpoint.runs.length}`;
    lines.push(
      `| \`${endpoint.path}\` | ${range(summary.p50Ms)} | ${range(summary.p97_5Ms)} | ${range(summary.p99Ms)} | ${range(summary.maxLatencyMs)} | ${range(summary.requestsPerSecond)} | ${range(summary.serverErrorRatePercent, '%')} | ${passes} |`,
    );
  }

  lines.push(
    '',
    'Each row reports median [min–max] across measured runs. The JSON file alongside this report contains per-run response counts, HTTP status counts, timeouts, connection errors, and raw latency percentiles.',
    '',
  );
  return lines.join('\n');
}

async function writeResults(report) {
  const outputPath = resolve(OUTPUT_PATH);
  const markdownPath = outputPath.replace(/\.json$/, '.md');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Machine-readable results: ${outputPath}`);
  await writeFile(markdownPath, renderMarkdown(report));
  console.log(`Human-readable results: ${markdownPath}`);
}

async function main() {
  console.log(`Benchmarking ${BASE_URL}`);
  console.log(
    `Configuration: ${CONNECTIONS} connections, ${WARMUP_DURATION}s warm-up, ${RUNS} measured runs × ${DURATION}s per endpoint; month ${MONTH}`,
  );
  const machine = machineDescription();
  console.log(`Load-generator machine: ${JSON.stringify(machine)}`);
  console.log(`Git commit: ${gitCommit()}`);

  const accessToken = await getAccessToken();
  const paths = [
    '/transactions',
    `/stats/by-category?month=${encodeURIComponent(MONTH)}`,
  ];
  await validateSeed(accessToken);

  const endpointResults = [];
  for (const path of paths) {
    console.log(`\nWarming up ${path} for ${WARMUP_DURATION}s...`);
    const warmup = await runBenchmark(path, accessToken, WARMUP_DURATION); // NOSONAR: benchmarks run one at a time on purpose
    const warmupResponses = Object.values(warmup.statusCodeStats || {}).reduce(
      (total, stats) => total + stats.count,
      0,
    );
    const warmupNonOkResponses = Object.entries(
      warmup.statusCodeStats || {},
    ).reduce(
      (total, [status, stats]) =>
        Number(status) === 200 ? total : total + stats.count,
      0,
    );
    if (
      warmup.errors > 0 ||
      warmup.non2xx > 0 ||
      warmup.timeouts > 0 ||
      warmupResponses === 0
    ) {
      throw new Error(
        `Warm-up failed for ${path}: ${warmup.non2xx} non-2xx responses, ${warmup.errors} connection errors, ${warmup.timeouts} timeouts.`,
      );
    }

    const runs = [];
    for (let runNumber = 1; runNumber <= RUNS; runNumber++) {
      console.log(`\nRunning ${path}, measured run ${runNumber}/${RUNS}...`);
      runs.push(
        summarize(path, await runBenchmark(path, accessToken), runNumber), // NOSONAR: benchmarks run one at a time on purpose
      );
    }
    const summary = summarizeRuns(runs);
    console.log(`\n${path} aggregate (median [min–max]):`);
    console.log(
      `  p99: ${summary.p99Ms.median} ms [${summary.p99Ms.min}–${summary.p99Ms.max}]`,
    );
    console.log(
      `  throughput: ${summary.requestsPerSecond.median} req/s [${summary.requestsPerSecond.min}–${summary.requestsPerSecond.max}]`,
    );
    console.log(`  all measured runs pass: ${summary.passedEveryRun}`);
    endpointResults.push({
      path,
      warmup: {
        durationSeconds: warmup.duration,
        responses: warmupResponses,
        nonOkResponses: warmupNonOkResponses,
        non2xx: warmup.non2xx,
        connectionErrors: warmup.errors,
        timeouts: warmup.timeouts,
        statusCodeStats: warmup.statusCodeStats || {},
      },
      runs,
      summary,
    });
  }

  const report = {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    gitCommit: gitCommit(),
    baseUrl: BASE_URL,
    workload: {
      connections: CONNECTIONS,
      measuredDurationSeconds: DURATION,
      warmupDurationSeconds: WARMUP_DURATION,
      measuredRunsPerEndpoint: RUNS,
      seedReferenceDate: SEED_REFERENCE_DATE,
      benchmarkMonth: MONTH,
      user: EMAIL,
      expectedTransactionsForUser: EXPECTED_TRANSACTIONS,
      expectedExpenseCategories: EXPECTED_EXPENSE_CATEGORIES,
    },
    machine,
    environment: {
      placement:
        'API on host, PostgreSQL in Docker (see docker-compose.yml), load generator on same host',
    },
    targets: TARGETS,
    endpoints: endpointResults,
  };
  await writeResults(report);

  if (endpointResults.some(({ summary }) => !summary.passedEveryRun)) {
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : '';
  console.error(`Performance benchmark failed: ${error.message}${cause}`);
  process.exitCode = 1;
}
