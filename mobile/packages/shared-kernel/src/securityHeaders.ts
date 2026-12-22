/**
 * Response headers every server in this repository sends. These are JSON APIs, never pages:
 * nothing here may be framed, sniffed, cached by a shared cache, or rendered as a document.
 * `strict-transport-security` is meaningless over plain HTTP (browsers ignore it) and correct
 * behind the TLS terminator, so it is always sent.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-resource-policy": "same-site",
  "cache-control": "no-store",
};
