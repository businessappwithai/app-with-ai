import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import { from, type Observable } from "rxjs";
import { concatMap } from "rxjs/operators";
import { I18nCatalogueService } from "./i18n-catalogue.service";

/** Writes on /sys that name nothing on a screen: people, access and settings. */
const NOT_LABELS =
  /\/sys\/(users|roles|access-controls|access-grants|system-config|report-designs|purge-business-data)\b/;

/**
 * Any change to the dictionary changes the default labels file too, before the
 * change is answered. Put on every controller that writes the dictionary, so a
 * route added to one later needs nothing said. A file that cannot be written
 * refuses the change before it is made.
 */
@Injectable()
export class I18nInterceptor implements NestInterceptor {
  constructor(private readonly catalogue: I18nCatalogueService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest();
    const method = String(request.method ?? "").toUpperCase();
    if (method === "GET" || NOT_LABELS.test(String(request.url ?? ""))) return next.handle();
    // A row's key is never the caller's to set: translations are filed under it.
    if (request.body && typeof request.body === "object") delete request.body.i18n_key;
    await this.catalogue.assertWritable();
    return next.handle().pipe(
      concatMap((answer) => from(this.catalogue.refresh().then(() => answer)))
    );
  }
}
