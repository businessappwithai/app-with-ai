/**
 * What the MCP surface needs from the environment, read once per call so a test can set it.
 *
 * The feature is off unless `REPORTING_MCP_ENABLED=1`. When it is on, `MCP_STATE_SECRET` must be
 * at least 32 characters and there is no default: a published fallback would let anyone mint a
 * `requestState` that verifies. The route answers 503 until it is set, and `assertMcpConfigured`
 * lets the server refuse to start instead.
 */

export const MIN_SECRET_LENGTH = 32;

export interface McpConfig {
  enabled: boolean;
  /** Present only when the secret is long enough. */
  secret: string | undefined;
}

export function readMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const enabled = env.REPORTING_MCP_ENABLED === "1";
  const secret = env.MCP_STATE_SECRET;
  return {
    enabled,
    secret: secret !== undefined && secret.length >= MIN_SECRET_LENGTH ? secret : undefined,
  };
}

/** Throws when the feature is on and its secret is missing or short. A no-op when it is off. */
export function assertMcpConfigured(env: NodeJS.ProcessEnv = process.env): void {
  const config = readMcpConfig(env);
  if (config.enabled && config.secret === undefined) {
    throw new Error(
      `REPORTING_MCP_ENABLED=1 needs MCP_STATE_SECRET of at least ${MIN_SECRET_LENGTH} characters`
    );
  }
}
