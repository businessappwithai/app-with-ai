/** Wait. In a file of its own so that `run.ts`, which is not a test, need not load the test runner. */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
