import { Module } from "@nestjs/common";
import { ModelSyncInterceptor } from "./model-sync.interceptor";
import { ModelSyncService } from "./model-sync.service";

@Module({
  providers: [ModelSyncService, ModelSyncInterceptor],
  exports: [ModelSyncService, ModelSyncInterceptor],
})
export class ModelSyncModule {}
