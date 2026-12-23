import { Controller, Get, Param, Req, UseGuards } from "@nestjs/common";
import { EntityAccessPolicy } from "../auth/entity-access.policy";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { I18nCatalogueService } from "./i18n-catalogue.service";

/**
 * `GET /api/i18n/:locale/dictionary` — every label the caller's screens show, in
 * the language asked for, or the nearest there is a file for.
 */
@UseGuards(SessionAuthGuard)
@Controller("i18n")
export class I18nController {
  constructor(
    private readonly catalogue: I18nCatalogueService,
    private readonly access: EntityAccessPolicy
  ) {}

  @Get(":locale/dictionary")
  async dictionary(@Param("locale") locale: string, @Req() request: any) {
    return this.catalogue.serve(locale, await this.access.capabilitiesOf(request));
  }
}
