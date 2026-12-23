import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import { appError } from "../../common/errors/app-error";
import { say } from "../../common/say";
import { EntityAccessPolicy } from "../auth/entity-access.policy";
import { AdminOnlyGuard } from "../auth/guards/admin-only.guard";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { I18nCatalogueService, type TranslationWrite, type TranslationsSaved } from "./i18n-catalogue.service";

/** The screen sends a longer sheet in parts. */
const MOST_AT_ONCE = 1000;

/**
 * `GET /api/i18n/:locale/dictionary` — every label the caller's screens show, in
 * the language asked for, or the nearest there is a file for.
 *
 * `GET /api/i18n/:locale/ui` — the words of the screens themselves. The one route
 * here with no session: the sign-in page is written with them.
 *
 * The rest is Admin → Translations, for an administrator.
 */
@Controller("i18n")
export class I18nController {
  constructor(
    private readonly catalogue: I18nCatalogueService,
    private readonly access: EntityAccessPolicy
  ) {}

  @Get(":locale/ui")
  async ui(@Param("locale") locale: string) {
    return this.catalogue.serveMessages(locale);
  }

  @UseGuards(SessionAuthGuard)
  @Get(":locale/dictionary")
  async dictionary(@Param("locale") locale: string, @Req() request: any) {
    return this.catalogue.serve(locale, await this.access.capabilitiesOf(request));
  }

  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Get(":locale/translations")
  async translations(@Param("locale") locale: string) {
    return this.catalogue.translations(locale);
  }

  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Put(":locale/translations")
  async translate(@Param("locale") locale: string, @Body() body: unknown) {
    return this.catalogue.translate(locale, writeOf(body));
  }

  /** Many at once, as a sheet holds them. */
  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Post(":locale/translations")
  @HttpCode(200)
  async translateAll(
    @Param("locale") locale: string,
    @Body() body: { entries?: unknown } | undefined
  ): Promise<TranslationsSaved> {
    const entries = body?.entries;
    if (!Array.isArray(entries) || entries.length > MOST_AT_ONCE) {
      throw appError("VALIDATION_FAILED", {
        message: say("i18n.badSheet", { limit: MOST_AT_ONCE }),
      });
    }
    return this.catalogue.translateAll(locale, entries.map(writeOf));
  }

  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Delete(":locale/translations")
  async clearTranslations(@Param("locale") locale: string) {
    return this.catalogue.clearTranslations(locale);
  }

  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Post()
  async addLanguage(@Body() body: { locale?: unknown } | undefined) {
    return this.catalogue.addLanguage(String(body?.locale ?? ""));
  }

  @UseGuards(SessionAuthGuard, AdminOnlyGuard)
  @Delete(":locale")
  @HttpCode(204)
  async removeLanguage(@Param("locale") locale: string): Promise<void> {
    await this.catalogue.removeLanguage(locale);
  }
}

function writeOf(body: unknown): TranslationWrite {
  const { file, key, text = null, plural = null, source = null } = (body ?? {}) as Record<string, unknown>;
  const words = (value: unknown): value is string | null =>
    value === null || typeof value === "string";
  if (
    (file !== "dictionary" && file !== "ui" && file !== "api") ||
    typeof key !== "string" ||
    !words(text) ||
    !words(plural) ||
    !words(source)
  ) {
    throw appError("VALIDATION_FAILED", { message: say("i18n.badWrite") });
  }
  return { file, key, text, plural, source };
}
