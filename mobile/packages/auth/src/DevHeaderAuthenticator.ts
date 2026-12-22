import {
  AppError, err, isUuid, ok,
  type AuthContext, type AuthHeaders, type Authenticator, type Result,
} from "@lap/agent-domain";
import { type Clock, systemClock } from "@lap/shared-kernel";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

/**
 * Local development only: trusts a UUID in `x-tenant-id`. This is exactly the self-asserted
 * identity ADR-0010 replaces, kept so the fixtures, the e2e suite and `bun run dev:*` need no identity
 * provider. `createAuthenticator` refuses to build it when NODE_ENV=production.
 */
export class DevHeaderAuthenticator implements Authenticator {
  constructor(private readonly clock: Clock = systemClock) {}

  async authenticate(headers: AuthHeaders): Promise<Result<AuthContext>> {
    const raw = headers["x-tenant-id"];
    const tenant = typeof raw === "string" ? raw : undefined;
    if (!isUuid(tenant)) {
      return err(AppError.of("unauthorized", "x-tenant-id header must be a uuid", {
        invariant: "I-7",
      }));
    }
    const subject = headers["x-subject-id"];
    // ADR-0014: dev mode self-asserts the e-mail too, as it does the tenant.
    const email = headers["x-user-email"];
    return ok({
      tenantId: tenant,
      subjectId: typeof subject === "string" && subject !== "" ? subject : "dev",
      scopes: [],
      expiresAt: new Date(this.clock.now().getTime() + 3_600_000).toISOString(),
      ...(typeof email === "string" && EMAIL.test(email) ? { email: email.toLowerCase() } : {}),
    });
  }
}
