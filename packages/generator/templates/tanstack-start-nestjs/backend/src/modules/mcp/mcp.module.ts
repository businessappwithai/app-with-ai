/**
 * MCP 2026-07-28 Module
 *
 * Registers the MCP controller and service. Imports BusModule for entity
 * metadata and CRUD, and DatabaseModule for the session guard and Kysely.
 *
 * Generated only when --with-headless is passed to the generator.
 */

import { Module } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { DatabaseModule } from "../../database/database.module";
import { BusModule } from "../bus/bus.module";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";

@Module({
  imports: [DatabaseModule, BusModule],
  providers: [Reflector, McpService],
  controllers: [McpController],
  exports: [McpService],
})
export class McpModule {}
