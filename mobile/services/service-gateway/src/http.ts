import { AppError, type ServiceContext } from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

export interface UpstreamOptions {
  baseUrl: string;
  timeoutMs?: number;
  /** I-12: credentials are the gateway's, injected by the host environment. */
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch;
}

/** Builds the bounded HTTP surface handed to connectors. Connectors never see the credential. */
export function upstreamHttp(options: UpstreamOptions): ServiceContext["http"] {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = {
    "content-type": "application/json",
    ...(options.apiKey === undefined ? {} : { authorization: `Bearer ${options.apiKey}` }),
  };

  const send = async (path: string, init: RequestInit, label: string): Promise<unknown> => {
    const url = new URL(path.replace(/^\//, ""), ensureTrailingSlash(options.baseUrl));
    const res = await withTimeout(
      () => fetchImpl(url.toString(), { ...init, headers }),
      options.timeoutMs ?? 4000,
      label,
    );
    if (res.status === 404) throw AppError.of("not_found", `${label}: not found`);
    if (!res.ok) {
      throw AppError.of("unavailable", `${label}: upstream returned ${res.status}`, {
        invariant: "I-9",
      });
    }
    return res.json();
  };

  return {
    get: (path, query) => {
      const suffix = query === undefined ? "" : `?${new URLSearchParams(query).toString()}`;
      return send(`${path}${suffix}`, { method: "GET" }, `GET ${path}`);
    },
    post: (path, body) =>
      send(path, { method: "POST", body: JSON.stringify(body) }, `POST ${path}`),
  };
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}
