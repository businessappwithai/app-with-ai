import type {
  DataRequest, LiveData, NetworkState, ServiceContext, ServiceOperation,
} from "../types/index.js";
import type { Result } from "../result.js";

export interface ServiceConnector {
  id(): string;
  operations(): readonly ServiceOperation[];
  execute(operation: string, input: unknown, context: ServiceContext): Promise<unknown>;
}

export interface ServiceRegistry {
  register(connector: ServiceConnector): void;
  get(id: string): ServiceConnector | undefined;
  /** Executes with timeout + typed error + provenance stamping (I-9, I-6). */
  call(req: DataRequest, context: ServiceContext): Promise<Result<LiveData>>;
}

/** Part II §123 — the platform's view of connectivity (I-13). */
export interface NetworkMonitor {
  state(): NetworkState;
  isOnline(): boolean;
  onChange(listener: (state: NetworkState) => void): () => void;
}

/** Part II §104–105 — structured observability without leaking payloads. */
export interface Tracer {
  startSpan(name: string, attrs?: Record<string, unknown>): Span;
}
export interface Span {
  setAttribute(key: string, value: unknown): void;
  recordError(e: unknown): void;
  end(): void;
}
