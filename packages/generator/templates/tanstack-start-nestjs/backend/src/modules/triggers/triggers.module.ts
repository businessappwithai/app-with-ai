import { Module, forwardRef } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { DatabaseModule } from "../../database/database.module";
import { WorkflowModule } from "../workflow/workflow.module";
import { TriggersController } from "./triggers.controller";
import { TriggersService } from "./triggers.service";

/** The model's `%%trigger` schedules and webhooks. */
@Module({
  imports: [DatabaseModule, forwardRef(() => WorkflowModule)],
  providers: [Reflector, TriggersService],
  controllers: [TriggersController],
  exports: [TriggersService],
})
export class TriggersModule {}
