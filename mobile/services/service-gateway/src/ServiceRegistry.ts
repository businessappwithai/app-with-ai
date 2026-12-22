import {
  AppError, err, isTransient, ok,
  type DataRequest, type LiveData, type Result, type ServiceConnector, type ServiceContext,
  type ServiceRegistry,
} from "@lap/agent-domain";
import { CircuitBreaker, type Logger, nullLogger, withTimeout } from "@lap/shared-kernel";

export interface ServiceRegistryOptions {
  logger?: Logger;
  timeoutMs?: number;
  /** Part II §103 — a repeatedly failing upstream is skipped rather than retried every turn. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
}

/** Part II §38–39 — the gateway. One place where permissions, timeouts and provenance are
 *  applied to every enterprise call (I-6, I-9). */
export class DefaultServiceRegistry implements ServiceRegistry {
  private readonly connectors = new Map<string, ServiceConnector>();
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly log: Logger;

  constructor(private readonly options: ServiceRegistryOptions = {}) {
    this.log = options.logger ?? nullLogger;
  }

  register(connector: ServiceConnector): void {
    this.connectors.set(connector.id(), connector);
  }

  get(id: string): ServiceConnector | undefined {
    return this.connectors.get(id);
  }

  async call(req: DataRequest, context: ServiceContext): Promise<Result<LiveData>> {
    const connector = this.connectors.get(req.service);
    if (connector === undefined) {
      // The person reads this (the runtime says "<system> could not answer that: …"), so it is a
      // sentence for them, not for whoever configures the deployment; the log keeps the id.
      this.log.warn("no connector registered", { service: req.service });
      return err(AppError.of("not_found", "it is not connected on this deployment"));
    }

    const operation = connector.operations().find((o) => o.id === req.operation);
    if (operation === undefined) {
      return err(AppError.of("not_found", `${req.service} has no operation ${req.operation}`));
    }

    // ADR-0017: an edit runs only when the caller asked to save one, and the save path runs nothing
    // else. A model's tool call reaches the read path only, so it can never write (I-4).
    if ((operation.writes === true) !== (context.writes === true)) {
      return err(AppError.of("policy_denied", operation.writes === true
        ? `${req.service}.${req.operation} changes a record and is saved only from an edit`
        : `${req.service}.${req.operation} only reads`, { invariant: "I-4" }));
    }

    const breaker = this.breakerFor(req.service);
    if (!breaker.canAttempt()) {
      return err(AppError.of("unavailable", `${req.service} circuit is open`, { invariant: "I-9" }));
    }

    try {
      const data = await withTimeout(
        () => connector.execute(req.operation, req.arguments, context),
        // I-9: an operation may carry its own bound (ADR-0014); otherwise the registry's.
        operation.timeoutMs ?? this.options.timeoutMs ?? 4000,
        `${req.service}.${req.operation}`,
      );
      breaker.onSuccess();

      const now = new Date();
      // Part II §132 — the service result contract, stamped here so every caller gets provenance.
      return ok({
        source: `${req.service}-service`,
        retrievedAt: now.toISOString(),
        expiresAt: operation.maxAgeMs > 0
          ? new Date(now.getTime() + operation.maxAgeMs).toISOString()
          : undefined,
        authority: "live_service",
        data: (data ?? {}) as Record<string, unknown>,
      });
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      // I-9: the breaker tracks the upstream's health. A caller's bad input (validation), a
      // missing record (not_found) or a policy refusal says nothing about it, and counting
      // them let three malformed requests open the circuit for every legitimate caller.
      if (isTransient(error)) breaker.onFailure();
      this.log.warn("service call failed", {
        service: req.service, operation: req.operation, kind: error.kind,
      });
      return err(error);
    }
  }

  private breakerFor(service: string): CircuitBreaker {
    const existing = this.breakers.get(service);
    if (existing !== undefined) return existing;
    const breaker = new CircuitBreaker(
      this.options.breakerThreshold ?? 3,
      this.options.breakerCooldownMs ?? 30_000,
    );
    this.breakers.set(service, breaker);
    return breaker;
  }
}
