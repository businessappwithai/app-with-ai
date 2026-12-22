/**
 * After an administrator's successful change to the dictionary — a column, a
 * field, a window, a tab, a role or a setting — write the model again, so the next
 * generation from definition/model.eml.mmd gives back what the administrator
 * set. Best-effort and after the response: the database is what the running
 * application reads, and a model that cannot be written never fails the change.
 */

import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";
import { tap } from "rxjs/operators";
import { ModelSyncService } from "./model-sync.service";

const DICTIONARY_WRITE = /\/sys\/(columns|fields|windows|tabs|roles|system-config)\b/;

@Injectable()
export class ModelSyncInterceptor implements NestInterceptor {
  constructor(private readonly modelSync: ModelSyncService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const method = String(req.method ?? "").toUpperCase();
    const path = String(req.url ?? "");
    if (method === "GET" || !DICTIONARY_WRITE.test(path)) return next.handle();
    return next.handle().pipe(
      tap(() => {
        this.modelSync.syncDictionary().catch(() => {});
      }),
    );
  }
}
