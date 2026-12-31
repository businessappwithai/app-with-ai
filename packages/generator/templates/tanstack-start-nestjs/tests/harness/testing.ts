/**
 * The test vocabulary these suites are written in: `bun:test`, and nothing else.
 *
 * One file names the runner so that the browser edition, which has no Bun, can swap this
 * file for one that runs on Node and leave every suite as it is.
 */

import { setDefaultTimeout } from "bun:test";
import { config } from "./config.ts";

export { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout, test } from "bun:test";
export { sleep } from "./sleep.ts";

// So that `bun test suites/<file>` by hand has the same limit the runner gives it.
setDefaultTimeout(config.suiteTimeoutMs);
