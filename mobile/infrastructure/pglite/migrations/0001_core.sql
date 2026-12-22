-- Mobile 0001_core (Part II §25). Sync-compatible subset of the server schema.
--
-- Two deliberate deviations from the server DDL, both required by the sync model:
--  1. No FOREIGN KEY constraints. Electric delivers shape rows in arbitrary order, so a
--     child row can legitimately land before its parent (I-2: the phone holds a subset,
--     not a referentially complete copy).
--  2. No HNSW indexes. The device subset is small and RAM is the binding constraint
--     (Part II §96–97); exact search over a few thousand rows beats an ANN index build.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS agent_type (
  id            uuid PRIMARY KEY,
  code          text NOT NULL,
  name          text NOT NULL,
  version       text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent (
  id            uuid PRIMARY KEY,
  agent_type_id uuid NOT NULL,
  tenant_id     uuid NOT NULL,
  name          text NOT NULL,
  status        text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_tenant ON agent(tenant_id, status);

CREATE TABLE IF NOT EXISTS agent_version (
  id         uuid PRIMARY KEY,
  agent_id   uuid NOT NULL,
  version    text NOT NULL,
  manifest   jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
