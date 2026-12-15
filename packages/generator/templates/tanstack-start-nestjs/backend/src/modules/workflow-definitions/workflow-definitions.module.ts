import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { ModelSyncModule } from "../model-sync/model-sync.module";
import { LifecycleStore } from "./lifecycle-store.service";
import { LifecyclesController } from "./lifecycles.controller";
import { WorkflowDefinitionsController } from "./workflow-definitions.controller";
import { WorkflowDefinitionsService } from "./workflow-definitions.service";

@Module({
  imports: [DatabaseModule, ModelSyncModule],
  controllers: [WorkflowDefinitionsController, LifecyclesController],
  providers: [WorkflowDefinitionsService, LifecycleStore],
  exports: [WorkflowDefinitionsService, LifecycleStore],
})
export class WorkflowDefinitionsModule {}
