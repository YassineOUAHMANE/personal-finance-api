// Mutation testing with Stryker: `npm run mutation` writes reports/mutation/mutation.html
export default {
  testRunner: 'mocha',
  mutate: ['src/**/*.js'],
  // the tests share one database, so two test runs at the same time would clash
  concurrency: 1,
  // reads DATABASE_URL from .env, like .mocharc.json does for npm test
  testRunnerNodeArgs: ['--env-file-if-exists=.env'],
  // fails the run when the mutation score is below 60 %
  thresholds: { break: 60 },
};
