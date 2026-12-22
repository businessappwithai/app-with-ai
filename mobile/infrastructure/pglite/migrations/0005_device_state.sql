-- Mobile 0005_device_state: business cache, sync bookkeeping, tasks, callers (Part II §25, §127).
CREATE TABLE IF NOT EXISTS local_business_cache (
  tenant_id    uuid NOT NULL,
  key          text NOT NULL,
  entity_type  text NOT NULL,
  payload      jsonb NOT NULL,
  source       text NOT NULL,
  retrieved_at timestamptz NOT NULL,
  expires_at   timestamptz,
  PRIMARY KEY (tenant_id, key)
);

-- Electric shape bookkeeping: where each subscription left off (Part II §32).
CREATE TABLE IF NOT EXISTS sync_state (
  shape       text PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  offset_token text,
  handle      text,
  rows_seen   integer NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Outbox for device-originated writes; the server remains authoritative (I-2, Part II §125).
CREATE TABLE IF NOT EXISTS sync_queue (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  entity     text NOT NULL,
  entity_id  uuid NOT NULL,
  operation  text NOT NULL,
  payload    jsonb NOT NULL,
  attempts   integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sync_queue_pending ON sync_queue(created_at);

CREATE TABLE IF NOT EXISTS task (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  agent_id   uuid NOT NULL,
  title      text NOT NULL,
  status     text NOT NULL,
  due_at     timestamptz,
  metadata   jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS caller (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  external_id  text,
  display_name text,
  phone        text,
  organization text,
  metadata     jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now()
);
