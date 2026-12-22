-- 0001_core: extensions, agent type/instance registry (Part II §18).
-- Append-only. Never edit an applied migration (I-11, Playbook P-4).
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS agent_type (
  id            uuid PRIMARY KEY,
  code          text NOT NULL UNIQUE,
  name          text NOT NULL,
  version       text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent (
  id            uuid PRIMARY KEY,
  agent_type_id uuid NOT NULL REFERENCES agent_type(id),
  tenant_id     uuid NOT NULL,
  name          text NOT NULL,
  status        text NOT NULL,
  configuration jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- I-7: every tenant-scoped read is served by a tenant-leading index.
CREATE INDEX IF NOT EXISTS idx_agent_tenant ON agent(tenant_id, status);

CREATE TABLE IF NOT EXISTS agent_version (
  id            uuid PRIMARY KEY,
  agent_id      uuid NOT NULL REFERENCES agent(id),
  version       text NOT NULL,
  manifest      jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version)
);
