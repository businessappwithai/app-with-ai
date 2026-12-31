/**
 * POST /api/hooks/<name> — a `%%trigger webhook:<name>` from outside.
 *
 * No session: the caller is another system. What lets it in is the signature,
 * `X-Hook-Signature: sha256=<hex>` (or GitHub's `X-Hub-Signature-256`), the
 * HMAC-SHA256 of the raw request body under the webhook's secret,
 * WEBHOOK_SECRET_<NAME> in the environment (the name upper-cased, hyphens as
 * underscores), else WEBHOOK_SECRET. A webhook with no secret accepts nothing
 * (503): an unsigned endpoint that starts workflows is a door anyone can open.
 *
 * GET /api/hooks/runs is the administrator's list of recent runs, schedules
 * included. POST /api/hooks/schedules/run runs the schedules due in one past
 * minute (`{ "at": "<ISO time>" }`, now when absent), for a firing missed while the
 * application was down; one that already ran is not run again.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../../common/errors/app-error";
import { Roles } from "../auth/decorators/roles.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { TriggersService } from "./triggers.service";

export function webhookSecretVariable(name: string): string {
  return `WEBHOOK_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

/** Whether `header` is `sha256=<hex>` of `body` under `secret`. */
export function signatureMatches(header: string | undefined, body: Buffer, secret: string): boolean {
  const match = /^sha256=([0-9a-f]{64})$/i.exec((header ?? "").trim());
  if (!match?.[1]) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

@Controller("hooks")
export class TriggersController {
  constructor(private readonly triggers: TriggersService) {}

  @Get("runs")
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles("admin", "administrator")
  async runs(@Query("limit") limit?: string) {
    return { data: await this.triggers.recentRuns(Number(limit) || 50) };
  }

  @Post("schedules/run")
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles("admin", "administrator")
  async runSchedules(@Body() body: { at?: string } | undefined) {
    const at = body?.at === undefined ? new Date() : new Date(String(body.at));
    // A minute still to come would be claimed here and then skipped by the scheduler.
    if (Number.isNaN(at.getTime()) || at.getTime() > Date.now()) {
      throw new AppError("VALIDATION_FAILED", { details: { field: "at" } });
    }
    return { data: await this.triggers.tick(at) };
  }

  @Post(":name")
  @HttpCode(200)
  async receive(@Param("name") name: string, @Req() req: any, @Body() body: unknown) {
    const trigger = this.triggers.webhook(name);
    if (!trigger) throw new AppError("WEBHOOK_NOT_FOUND", { details: { webhook: name } });

    const secret = process.env[webhookSecretVariable(name)] || process.env.WEBHOOK_SECRET;
    if (!secret) {
      throw new AppError("WEBHOOK_NOT_CONFIGURED", {
        details: { webhook: name, variable: webhookSecretVariable(name) },
      });
    }
    const raw: Buffer | undefined = req.rawBody;
    const header = req.headers?.["x-hook-signature"] ?? req.headers?.["x-hub-signature-256"];
    if (!raw || !signatureMatches(String(header ?? ""), raw, secret)) {
      throw new AppError("WEBHOOK_SIGNATURE_INVALID", { details: { webhook: name } });
    }

    const payload =
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : { body };
    const outcome = await this.triggers.run(trigger, new Date(), payload);
    if (outcome.status === "failed") {
      throw new AppError("WORKFLOW_FAILED", {
        message: `The ${trigger.handler} handler failed: ${outcome.error}`,
        details: { webhook: name, handler: trigger.handler, runId: outcome.runId },
      });
    }
    return { accepted: true, webhook: name, handler: trigger.handler, runId: outcome.runId };
  }
}
