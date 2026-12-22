/**
 * Kysely Database Configuration
 * Config database: PostgreSQL only (via DATABASE_URL or POSTGRES_* env vars)
 */

import { type Generated, Kysely, PostgresDialect, sql } from "kysely";
import type { DatabaseClientType, DsEntityPermissionLevel, DsEntityType } from "@/types/database";
import { Pool as PostgresPool } from "pg";
import { bootstrapSchema } from "./bootstrap";
import { setSinkWriter } from "@/lib/logging/db-sink";
import { startLevelSync } from "@/lib/logging/level-store";
import { getLogger } from "@/lib/logging/logger";

export interface Database {
  users: UsersTable;
  agent_keys: AgentKeysTable;
  mcp_state_nonces: McpStateNoncesTable;
  agent_idempotency: AgentIdempotencyTable;
  agent_definitions: AgentDefinitionsTable;
  agent_runs: AgentRunsTable;
  notifications: NotificationsTable;
  agent_run_items: AgentRunItemsTable;
  roles: RolesTable;
  user_roles: UserRolesTable;
  data_sources: DataSourcesTable;
  saved_queries: SavedQueriesTable;
  report_definitions: ReportDefinitionsTable;
  chart_definitions: ChartDefinitionsTable;
  dashboard_layouts: DashboardLayoutsTable;
  dashboard_widgets: DashboardWidgetsTable;
  job_definitions: JobDefinitionsTable;
  job_executions: JobExecutionsTable;
  audit_log: AuditLogTable;
  logs: LogsTable;
  log_level_overrides: LogLevelOverridesTable;
  email_templates: EmailTemplatesTable;
  resource_permissions: ResourcePermissionsTable;
  datasets: DatasetsTable;
  filter_definitions: FilterDefinitionsTable;
  report_filters: ReportFiltersTable;
  chart_filters: ChartFiltersTable;
  ds_roles: DsRolesTable;
  ds_user_roles: DsUserRolesTable;
  ds_entity_permissions: DsEntityPermissionsTable;
  schema_field_instructions: SchemaFieldInstructionsTable;
  metadata_entity_header: MetadataEntityHeaderTable;
  metadata_entity_field: MetadataEntityFieldTable;
  error_messages: ErrorMessagesTable;
  warning_configs: WarningConfigsTable;
  error_occurrences: ErrorOccurrencesTable;
  app_settings: AppSettingsTable;
  schema_table_instructions: SchemaTableInstructionsTable;
  nl_query_context: NLQueryContextTable;
  nl_query_role_stats: NLQueryRoleStatsTable;
  nl_query_feedback: NLQueryFeedbackTable;
  nl_query_history: NlQueryHistoryTable;
  help_articles: HelpArticleRow;
  // Better Auth — see src/lib/auth/better-auth.ts. The `user` model is mapped
  // onto the existing `users` table above rather than getting one of its own.
  auth_sessions: AuthSessionsTable;
  auth_accounts: AuthAccountsTable;
  auth_verifications: AuthVerificationsTable;
  monitoring_rules: MonitoringRulesTable;
  monitoring_executions: MonitoringExecutionsTable;
  adk_intents: AdkIntentsTable;
  nl_report_definitions: NlReportDefinitionsTable;
  generated_report_artifacts: GeneratedReportArtifactsTable;
  ds_schema_cache: DsSchemaCacheTable;
}

export interface AgentKeysTable {
  id: string;
  user_id: string;
  name: string;
  prefix: string;
  key_hash: string;
  created_by: string | null;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface McpStateNoncesTable {
  nonce: string;
  /** Epoch milliseconds. A BIGINT arrives from the driver as a string. */
  expires_at: string | number;
}

export interface NlQueryHistoryTable {
  id: string;
  data_source_id: string;
  user_id: string;
  natural_language_query: string;
  generated_sql: string;
  parsed_entities: string; // JSON
  access_check_result: "granted" | "denied" | "error";
  access_check_details: string; // JSON
  execution_result: string | null; // JSON
  execution_time_ms: number | null;
  error_message: string | null;
  created_at: Generated<string>;
}

export interface NotificationsTable {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  metadata: string | null;
  is_read: Generated<boolean>;
  created_at: Generated<string>;
  updated_at: Generated<string>;
}

export type AgentSourceKind = "imap" | "webhook";
export type AgentExtraction = "model" | "structured";
export type AgentItemDecision = "auto" | "review" | "rejected";
export type AgentItemStatus = "dispatched" | "pending_review" | "approved" | "rejected" | "failed";

export interface AgentDefinitionsTable {
  id: string;
  name: string;
  owner_id: string;
  agent_user_id: string;
  source_kind: AgentSourceKind;
  /** AES-256-GCM of a JSON object; never returned by any route. */
  source_config: string;
  extraction: Generated<AgentExtraction>;
  target_capability: string;
  /** JSON object of the values the source may never supply. */
  fixed_input: Generated<string>;
  /** JSON array of addresses or `@domain` entries (mailbox sources). */
  allowed_senders: Generated<string>;
  auto_threshold: Generated<string | number>;
  poll_cron: string | null;
  job_definition_id: string | null;
  is_active: Generated<boolean>;
  mailbox_uid_validity: string | null;
  last_uid: Generated<string | number>;
  last_run_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentRunsTable {
  id: string;
  definition_id: string;
  trigger: "schedule" | "webhook" | "manual";
  status: "running" | "completed" | "failed";
  started_at: string;
  finished_at: string | null;
  received: Generated<number>;
  dispatched: Generated<number>;
  queued: Generated<number>;
  rejected: Generated<number>;
  duplicates: Generated<number>;
  error: string | null;
}

export interface AgentRunItemsTable {
  id: string;
  run_id: string;
  definition_id: string;
  source_ref: string;
  payload_hash: string;
  sender: string | null;
  subject: string | null;
  source_text: Generated<string>;
  extracted_json: string | null;
  provenance_json: string | null;
  verdicts_json: string | null;
  confidence: string | number | null;
  decision: AgentItemDecision;
  status: AgentItemStatus;
  reason: string | null;
  idempotency_key: string;
  result_json: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface AgentIdempotencyTable {
  actor_id: string;
  idem_key: string;
  capability: string;
  payload_hash: string;
  result_json: string | null;
  created_at: string | number;
}

export interface UsersTable {
  id: string;
  email: string;
  /**
   * Legacy bcrypt credential. Better Auth keeps the live password in
   * `auth_accounts.password`; this column is only read by the one-time
   * migration in bootstrap that copies it across, and is null for any user
   * created since.
   */
  password_hash: string | null;
  display_name: string;
  avatar_url: string | null;
  /**
   * `Generated` because the column carries a DB default. Better Auth writes it;
   * everything else that inserts a user (seeds, the admin scripts, the users
   * admin screen) predates the column and must not have to know about it.
   */
  email_verified: Generated<boolean>;
  /** `person` or `agent`. An agent account signs in with a bearer key and is never an administrator. */
  kind: Generated<string>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuthSessionsTable {
  id: string;
  user_id: string;
  token: string;
  expires_at: Date;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface AuthAccountsTable {
  id: string;
  user_id: string;
  account_id: string;
  provider_id: string;
  access_token: string | null;
  refresh_token: string | null;
  id_token: string | null;
  access_token_expires_at: Date | null;
  refresh_token_expires_at: Date | null;
  scope: string | null;
  password: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface AuthVerificationsTable {
  id: string;
  identifier: string;
  value: string;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface RolesTable {
  id: string;
  name: string;
  description: string | null;
  permissions: string; // JSON array
  created_at: string;
}

export interface UserRolesTable {
  user_id: string;
  role_id: string;
  assigned_at: string;
}

/** What the platform may write into a data source's records. */
export type AgentWritesMode = "none" | "insert_update" | "all";

export interface DataSourcesTable {
  id: string;
  name: string;
  description: string | null;
  client_type: DatabaseClientType;
  connection_config: string; // Encrypted JSON
  is_active: boolean;
  is_editable: boolean | null;
  /** `none` (default), `insert_update` or `all`: which writes the platform will make here. */
  agent_writes: Generated<AgentWritesMode>;
  /** The database of a generated application: never written from here, whatever else is set. */
  is_generated_application: Generated<boolean>;
  is_inspected: boolean | null;
  last_inspected_at: string | null;
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SavedQueriesTable {
  id: string;
  name: string;
  description: string | null;
  data_source_id: string;
  sql_content: string;
  parameters_schema: string | null; // JSON Schema
  is_validated: Generated<boolean>;
  validation_result: string | null; // JSON
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportDefinitionsTable {
  id: string;
  name: string;
  description: string | null;
  saved_query_id: string | null;
  column_config: string; // JSON
  filter_config: string | null; // JSON
  sort_config: string | null; // JSON
  pagination_config: string | null; // JSON
  export_formats: Generated<string>; // JSON array
  filename_template: string | null;
  color_theme: string | null; // JSON
  /**
   * JSON `RecordLinkConfig` — the button that opens a row's record in another
   * application. Administrator-only to set; see src/lib/reporting/record-link.ts.
   */
  record_link_config: string | null;
  is_public: boolean | null;
  /** Shown in the phone app, and what the model said of it: src/lib/services/mobile.ts. */
  is_mobile: Generated<boolean>;
  is_mobile_declared: Generated<boolean>;
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChartDefinitionsTable {
  id: string;
  name: string;
  description: string | null;
  saved_query_id: string | null;
  chart_type: string;
  chart_config: string; // JSON
  data_mapping: string; // JSON
  refresh_interval: number | null;
  color_theme: string | null; // JSON
  is_public: boolean | null;
  /** Shown in the phone app, and what the model said of it: src/lib/services/mobile.ts. */
  is_mobile: Generated<boolean>;
  is_mobile_declared: Generated<boolean>;
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DashboardLayoutsTable {
  id: string;
  name: string;
  description: string | null;
  layout_config: string; // JSON
  theme_config: string | null; // JSON
  refresh_config: string | null; // JSON
  is_public: boolean;
  /** Shown in the phone app, and what the model said of it: src/lib/services/mobile.ts. */
  is_mobile: Generated<boolean>;
  is_mobile_declared: Generated<boolean>;
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DashboardWidgetsTable {
  id: string;
  dashboard_id: string;
  widget_type: string;
  report_id: string | null;
  chart_id: string | null;
  position_config: string; // JSON
  widget_config: string | null; // JSON
  created_at: string;
  updated_at: string;
}

export interface JobDefinitionsTable {
  id: string;
  name: string;
  job_type: string;
  target_id: string;
  schedule_cron: string | null;
  parameters: string | null; // JSON
  notification_config: string | null; // JSON
  is_active: Generated<boolean>;
  is_deleted: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobsTable {
  id: string;
  name: string;
  description: string | null;
  query_id: string | null;
  report_id: string | null;
  schedule: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobExecutionsTable {
  id: string;
  job_definition_id: string;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  result_location: string | null;
  error_message: string | null;
  execution_metadata: string | null; // JSON
  /** UTC minute (ISO) a scheduled run was claimed for; null for a manual run. */
  scheduled_for: string | null;
  created_at: string;
}

export interface AuditLogTable {
  id: string;
  user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: string | null; // JSON
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface LogLevelOverridesTable {
  channel: string;
  level: string;
  updated_by: string | null;
  updated_at?: string;
}

export interface LogsTable {
  id?: string;
  timestamp: string;
  level: string;
  message: string;
  component: string;
  user_id: string | null;
  session_id: string | null;
  metadata: string | null; // JSON
  error_stack: string | null;
  request_id: string | null;
  message_vector: string | null;
  /** Error category (`validation`, `integration`, …) when the line is about a failure. */
  category?: string | null;
  /** Catalogue code (`QUERY_FAILED`, …) when the line is about a failure. */
  code?: string | null;
}

export interface EmailTemplatesTable {
  id: string;
  name: string;
  subject: string;
  body: string;
  html_body: string | null;
  column_mappings: string | null;
  query_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DatasetsTable {
  id: string;
  name: string;
  description: string | null;
  saved_query_id: string;
  row_count: number | string; // BIGINT: pg returns it as a string
  byte_size: number | string;
  columns: string | null; // JSON: [{ name, type, nullable }] from the last download
  last_built_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResourcePermissionsTable {
  id: string;
  resource_type: string;
  resource_id: string;
  role_id: string;
  permission_level: string;
  created_at: string;
}

export interface FilterDefinitionsTable {
  id: string;
  name: string;
  description: string | null;
  data_source_id: string;
  filter_query: string;
  display_field: string;
  value_field: string;
  field_type: string | null;
  operator: string | null;
  date_validation_config: string | null; // JSON
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportFiltersTable {
  id: string;
  report_id: string;
  filter_id: string;
  target_column: string;
  filter_order: number;
  created_at: string;
}

export interface ChartFiltersTable {
  id: string;
  chart_id: string;
  filter_id: string;
  target_column: string;
  filter_order: number;
  created_at: string;
}

export interface DsRolesTable {
  id: string;
  data_source_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DsUserRolesTable {
  data_source_id: string;
  user_id: string;
  ds_role_id: string;
  assigned_at: string;
}

export interface DsEntityPermissionsTable {
  id: string;
  data_source_id: string;
  ds_role_id: string;
  entity_name: string;
  entity_type: DsEntityType;
  entity_schema: string | null;
  permission_level: DsEntityPermissionLevel;
  column_restrictions: string | null; // JSON
  row_filter: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Mirrors error_messages in scripts/init-postgres.ts. */
export interface ErrorMessagesTable {
  id: string;
  error_code: string;
  severity: "error" | "warning" | "info" | null;
  title: string;
  message: string;
  user_message: string | null;
  suggestions: string | null;
  documentation_url: string | null;
  is_active: boolean | null;
  category: string | null;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

/** Mirrors warning_configs in scripts/init-postgres.ts. */
export interface WarningConfigsTable {
  id: string;
  warning_code: string;
  name: string;
  description: string | null;
  trigger_type: string;
  trigger_config: string | null;
  severity: "info" | "warning" | "critical" | null;
  message_template: string;
  suggestions_template: string | null;
  is_active: boolean | null;
  display_duration: number | null;
  require_dismissal: boolean | null;
  enable_auto_resolve: boolean | null;
  auto_resolve_after: number | null;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

/** Mirrors error_occurrences in scripts/init-postgres.ts. */
export interface ErrorOccurrencesTable {
  id: string;
  error_message_id: string | null;
  user_id: string | null;
  session_id: string | null;
  error_code: string | null;
  error_message: string | null;
  stack_trace: string | null;
  component_stack: string | null;
  url: string | null;
  user_agent: string | null;
  context_data: string | null;
  is_reported: boolean | null;
  is_resolved: boolean | null;
  resolved_at: string | null;
  created_at: string;
}

/** Mirrors app_settings in scripts/init-postgres.ts. */
export interface AppSettingsTable {
  key: string;
  value: string;
  created_at: string;
  updated_at: string;
}

/** Mirrors metadata_entity_header in bootstrapSchema()/rebuild-db.ts. */
export interface MetadataEntityHeaderTable {
  id: string;
  data_source_id: string;
  entity_name: string;
  entity_schema: string | null;
  entity_type: string;
  schema_metadata: string;
  last_introspected_at: string | null;
  description: string | null;
  is_active: boolean | null;
  is_hidden: boolean | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Mirrors metadata_entity_field in bootstrapSchema()/rebuild-db.ts. */
export interface MetadataEntityFieldTable {
  id: string;
  entity_header_id: string;
  field_name: string;
  data_type: string;
  is_nullable: boolean | null;
  is_primary_key: boolean | null;
  is_foreign_key: boolean | null;
  foreign_key_table: string | null;
  foreign_key_column: string | null;
  default_value: string | null;
  description: string | null;
  is_display_field: boolean | null;
  is_searchable: boolean | null;
  display_order: number | null;
  section_name: string | null;
  relationship_ui_type: "dropdown" | "popup" | "tab" | null;
  /** JSON array of the values the column is restricted to; null when it takes any value. */
  enum_values: string | null;
  /** One unique index covers this column alone. */
  is_unique: boolean | null;
  created_at: string;
  updated_at: string;
}

export interface SchemaFieldInstructionsTable {
  id: string;
  data_source_id: string;
  table_name: string;
  field_name: string;
  field_type: string;
  is_nullable: boolean;
  is_primary_key: boolean;
  is_foreign_key: boolean;
  foreign_key_table: string | null;
  foreign_key_field: string | null;
  description: string | null;
  llm_instructions: string | null;
  example_values: string | null;
  constraints: string | null;
  business_meaning: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export interface SchemaTableInstructionsTable {
  id: string;
  data_source_id: string;
  table_name: string;
  description: string | null;
  llm_instructions: string | null;
  example_queries: string | null;
  business_domain: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export interface NLQueryContextTable {
  id: string;
  data_source_id: string;
  user_id: string;
  role_name: string;
  nl_question: string;
  generated_sql: string;
  nl_question_embedding: string | null;
  schema_context: string; // JSON
  rbac_context: string; // JSON
  field_instructions: string | null; // JSON
  execution_time_ms: number | null;
  row_count: number | null;
  was_successful: boolean;
  error_message: string | null;
  translation_confidence: number | null;
  llm_confidence: number | null;
  query_type: string | null;
  table_count: number | null;
  join_count: number | null;
  has_aggregation: boolean | null;
  has_window_function: boolean | null;
  created_by: string | null;
  created_at: string;
}

export interface NLQueryRoleStatsTable {
  id: string;
  role_name: string;
  data_source_id: string;
  total_queries: number | null;
  successful_queries: number | null;
  failed_queries: number | null;
  success_rate: number | null;
  avg_execution_time_ms: number | null;
  avg_rows_returned: number | null;
  avg_confidence: number | null;
  common_query_types: string | null; // JSON
  common_tables: string | null; // JSON
  common_joins: string | null; // JSON
  updated_at: string;
}

export interface NLQueryFeedbackTable {
  id: string;
  nl_query_context_id: string;
  feedback_type: string | null;
  user_feedback: string | null;
  corrected_sql: string | null;
  feedback_by: string | null;
  created_at: string;
}

export interface HelpArticleRow {
  id: string;
  category: string;
  icon: string;
  color: string;
  title: string;
  summary: string;
  content: string;
  keywords: string;
  sort_order: number;
  is_published: number;
  created_at: string;
  updated_at: string;
}

/** Mirrors monitoring_rules in bootstrapSchema(). JSON columns are stored as text. */
export interface MonitoringRulesTable {
  id: string;
  name: string;
  description: string | null;
  report_definition_id: string;
  job_definition_id: string | null;
  data_source_id: string;
  created_by: string;
  metric_column: string;
  threshold_operator: string;
  threshold_value: string | number;
  threshold_upper_bound: string | number | null;
  escalation_threshold_pct: string | number;
  cron_expression: string;
  timezone: string;
  trigger_schedule_id: string | null;
  alert_channels: string; // JSON
  alert_recipients: string; // JSON
  webhook_url: string | null;
  notify_on_pass: number | boolean;
  notify_on_no_data: number | boolean;
  rbac_snapshot: string; // JSON
  rbac_snapshot_version: number;
  is_active: number | boolean;
  is_paused: number | boolean;
  pause_reason: string | null;
  original_nl_request: string | null;
  adk_intent_id: string | null;
  last_executed_at: string | null;
  last_execution_status: string | null;
  last_metric_value: string | number | null;
  consecutive_breaches: number;
  total_executions: number;
  total_alerts_sent: number;
  created_at: string;
  updated_at: string;
}

/** Mirrors monitoring_executions in bootstrapSchema(). */
export interface MonitoringExecutionsTable {
  id: string;
  monitoring_rule_id: string;
  job_execution_id: string | null;
  executed_at: string;
  execution_ms: number | null;
  rows_returned: number | null;
  sql_executed: string | null;
  metric_value: string | number | null;
  previous_metric_value: string | number | null;
  delta_pct: string | number | null;
  evaluation_status: string;
  evaluation_detail: string | null;
  alert_dispatched: number | boolean;
  alert_channels_used: string | null; // JSON
  alert_recipients_sent: string | null; // JSON
  alert_sent_at: string | null;
  error_message: string | null;
  error_phase: string | null;
  created_at: string;
}

/** Mirrors adk_intents in bootstrapSchema(). */
export interface AdkIntentsTable {
  id: string;
  user_id: string;
  session_id: string | null;
  raw_nl_request: string;
  request_source: string;
  intent_type: string;
  confidence: string | number | null;
  adk_intent_json: string; // JSON
  pipeline_status: string;
  report_definition_id: string | null;
  monitoring_rule_id: string | null;
  error_message: string | null;
  classification_ms: number | null;
  total_pipeline_ms: number | null;
  created_at: string;
}

/** Mirrors nl_report_definitions in bootstrapSchema(). JSON columns are stored as text. */
export interface NlReportDefinitionsTable {
  id: string;
  title: string;
  created_by: string;
  data_source_id: string;
  nl_query: string;
  generated_sql: string;
  metric_columns: string;
  dimension_columns: string;
  filter_config: string | null;
  date_range_from: string | null;
  date_range_to: string | null;
  chart_type: Generated<string>;
  output_formats: string;
  recipient_config: string;
  schedule_cron: string | null;
  schedule_timezone: Generated<string>;
  schedule_enabled: Generated<boolean>;
  rbac_snapshot: string;
  rbac_snapshot_version: Generated<number>;
  last_run_at: string | null;
  last_run_status: string | null;
  created_at: Generated<string>;
  updated_at: Generated<string>;
}

/** Mirrors generated_report_artifacts in bootstrapSchema(). */
export interface GeneratedReportArtifactsTable {
  id: string;
  report_definition_id: string;
  execution_id: string;
  created_by: string;
  format: string;
  file_path: string;
  /** BIGINT: node-pg answers it as text. */
  file_size_bytes: string | number | null;
  row_count: number | null;
  chart_type: string | null;
  execution_ms: number | null;
  status: Generated<string>;
  error_message: string | null;
  triggered_by: Generated<string>;
  sql_executed: string | null;
  created_at: Generated<string>;
}

/** Mirrors ds_schema_cache in bootstrapSchema(). */
export interface DsSchemaCacheTable {
  id: string;
  data_source_id: string;
  schema_metadata: string;
  sample_data: string | null;
  embedding_data: string | null;
  last_introspected_at: Generated<string>;
  created_at: Generated<string>;
  updated_at: Generated<string>;
}

export type KyselyDB = Kysely<Database>;

let db: KyselyDB | null = null;

function buildConnectionString(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const host = process.env.POSTGRES_HOST || process.env.PGHOST || "localhost";
  const port = process.env.POSTGRES_PORT || process.env.PGPORT || "5432";
  const database = process.env.POSTGRES_DB || process.env.PGDATABASE || "enterprise_config";
  const user = process.env.POSTGRES_USER || process.env.PGUSER || "enterprise";
  const password = process.env.POSTGRES_PASSWORD || process.env.PGPASSWORD || "";

  return `postgresql://${user}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
}

function initializeDatabase(): KyselyDB {
  const connectionString = buildConnectionString();
  const safeUrl = connectionString.replace(/:([^@]+)@/, ":***@");
  getLogger("db").event("db.core.trace", { what: `Connecting to PostgreSQL: ${safeUrl}` });

  const pool = new PostgresPool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  // An idle client that the server drops (a restart, a failover, an idle timeout on a
  // pooler) is reported as an `error` event on the pool. With no listener, Node treats
  // that as unhandled and the whole process exits: stopping PostgreSQL for a moment took
  // the application down with it. The pool discards the broken client itself, and the
  // next query gets a fresh one, so logging is all there is to do here.
  pool.on("error", (err: Error) => {
    getLogger("db").event("db.pool.error", { pool: "config", err });
  });

  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

let bootstrapPromise: Promise<void> | null = null;

/** Arbitrary, stable: the key every process serialises its schema bootstrap on. */
const BOOTSTRAP_LOCK_KEY = 7316504221;

/**
 * Run the schema bootstrap with the whole database holding one lock.
 *
 * `bootstrapSchema` is idempotent, but not concurrently: the web server and the reporting-pack
 * seeder (a second process, started beside it by compose) both call `getDb()` at start, each
 * created tables the other was also creating, and one of them failed part-way — leaving a schema
 * with no `job_definitions` and no administrator ("relation does not exist", then "no users"). A
 * session advisory lock makes the second process wait for the first and then find nothing to do.
 */
async function bootstrapOnce(database: KyselyDB): Promise<void> {
  await database.connection().execute(async (lock) => {
    await sql`select pg_advisory_lock(${BOOTSTRAP_LOCK_KEY})`.execute(lock);
    try {
      await bootstrapSchema(database);
    } finally {
      await sql`select pg_advisory_unlock(${BOOTSTRAP_LOCK_KEY})`.execute(lock);
    }
  });
}

export function getDb(): KyselyDB {
  if (!db) {
    db = initializeDatabase();

    bootstrapPromise = bootstrapOnce(db)
      .then(() => {
        getLogger("db").event("db.core.trace", { what: "Database ready" });
        // Log levels an administrator kept across restarts, now and every half minute.
        startLevelSync(db as KyselyDB);
      })
      .catch((err) =>
        getLogger("db").event("db.core.failed", { what: "Bootstrap failed", err: err })
      );
  }
  return db;
}

export async function waitForDatabaseReady(): Promise<void> {
  getDb();
  if (bootstrapPromise) await bootstrapPromise;
}

export function getConfigDB(): KyselyDB {
  return getDb();
}

export async function closeDb(): Promise<void> {
  if (db) {
    try {
      await db.destroy();
    } catch (err) {
      getLogger("db").event("db.core.failed", { what: "Error closing database", err: err });
    }
    db = null;
  }
}

/** Always true — config DB is now exclusively PostgreSQL */
export function isPostgres(): boolean {
  return true;
}

/**
 * The System Logs table is written through this connection. Registered here, in the module that
 * owns the connection, so the logger never imports the database (it is also bundled for pages
 * that render in a browser).
 */
setSinkWriter(async (rows) => {
  await getDb()
    .insertInto("logs")
    .values(rows as never)
    .execute();
});
