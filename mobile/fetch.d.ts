/**
 * What an injected `fetch` has to be: the call. Bun's own type also carries `preconnect`, which
 * nothing here uses and no stand-in in a test has.
 */
type FetchLike = (...args: Parameters<typeof fetch>) => Promise<Response>;
