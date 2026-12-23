import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { WorkflowDefinitionsService } from "./workflow-definitions.service";
import type { WorkflowDefinitionDto } from "./workflow-definitions.service";
import { I18nInterceptor } from "../i18n/i18n.interceptor";
import { ModelSyncService } from "../model-sync/model-sync.service";

/**
 * Workflow definitions decide what runs on every write, so they are guarded the
 * same way business rules are. This controller shipped with no guards at all:
 * `GET /api/workflow-definitions` returned every definition to anyone who
 * asked, and PUT/POST/DELETE let them be rewritten without signing in.
 *
 * Reading stays open to any signed-in user (the record form lists a flow's
 * buttons from it); every write is the administrator's, as on `/rules`. The
 * guards alone let a signed-in nurse create an automation that writes to any
 * table, or redraw a status flow — found by the hospital logic E2E suite.
 */
@UseGuards(SessionAuthGuard, RolesGuard)
// A status flow names its buttons, so a changed one changes the labels file.
@UseInterceptors(I18nInterceptor)
@Controller("workflow-definitions")
export class WorkflowDefinitionsController {
  constructor(
    private readonly service: WorkflowDefinitionsService,
    private readonly modelSync: ModelSyncService,
  ) {}

  /**
   * A page of definitions. Defaults to 200, which is also the ceiling — a list
   * endpoint that can be asked for everything eventually is, and then times out.
   */
  @Get()
  findAll(
    @Query('entityName') entityName?: string,
    @Query('operation') operation?: string,
    @Query('isActive') isActive?: string,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ) {
    return this.service.findAll({
      entityName,
      operation,
      isActive: isActive !== undefined ? isActive === "true" : undefined,
      kind,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('by-entity/:entityName/state')
  findStateFlowForEntity(@Param('entityName') entityName: string) {
    return this.service.findStateFlowForEntity(entityName);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  @Roles('admin')
  async create(@Body() dto: WorkflowDefinitionDto) {
    const result = await this.service.create(dto);
    this.modelSync.sync().catch(() => {});
    return result;
  }

  @Put(":id")
  @Roles('admin')
  async update(@Param('id') id: string, @Body() dto: Partial<WorkflowDefinitionDto>) {
    const result = await this.service.update(id, dto);
    this.modelSync.sync().catch(() => {});
    return result;
  }

  @Delete(':id')
  @Roles('admin')
  @HttpCode(HttpStatus.OK)
  async remove(@Param('id') id: string) {
    // Read before deleting: afterwards the database no longer says which
    // section of the model the row was.
    const before = (await this.service.findOne(id)) as { name?: string; entity_name?: string };
    const result = await this.service.remove(id);
    this.modelSync
      .sync({
        removed: before?.name
          ? [{ kind: "workflow", name: before.name, entityName: before.entity_name }]
          : [],
      })
      .catch(() => {});
    return result;
  }

  @Get(':id/grants')
  getGrants(@Param('id') id: string) {
    return this.service.getFlowGrants(id);
  }

  @Put(':id/grants')
  @Roles('admin')
  setGrants(
    @Param('id') id: string,
    @Body() body: { grants: Array<{ from: string; to: string; roles: string[] }> },
  ) {
    return this.service.setFlowGrants(id, body.grants);
  }
}
