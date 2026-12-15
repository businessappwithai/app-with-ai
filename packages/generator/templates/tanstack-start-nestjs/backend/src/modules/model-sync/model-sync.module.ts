import { Module } from "@nestjs/common";
import { ModelSyncService } from "./model-sync.service";

@Module({
  providers: [ModelSyncService],
  exports: [ModelSyncService],
})
export class ModelSyncModule {}
