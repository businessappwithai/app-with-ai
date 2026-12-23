import { Global, Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { WorkflowDefinitionsModule } from "../workflow-definitions/workflow-definitions.module";
import { I18nCatalogueService } from "./i18n-catalogue.service";
import { I18nController } from "./i18n.controller";
import { I18nInterceptor } from "./i18n.interceptor";

/** Global: every controller that writes the dictionary carries I18nInterceptor. */
@Global()
@Module({
  imports: [DatabaseModule, WorkflowDefinitionsModule],
  controllers: [I18nController],
  providers: [I18nCatalogueService, I18nInterceptor],
  exports: [I18nCatalogueService, I18nInterceptor],
})
export class I18nModule {}
