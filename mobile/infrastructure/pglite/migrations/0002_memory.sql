-- Mobile 0002_memory (Part II §19–20, §25). ${EMBEDDING_DIM} is injected (I-10).
CREATE TABLE IF NOT EXISTS agent_memory (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  agent_id     uuid NOT NULL,
  scope        text NOT NULL,
  subject_type text,
  subject_id   text,
  memory_type  text NOT NULL DEFAULT 'fact',
  key          text NOT NULL,
  value        jsonb NOT NULL,
  confidence   numeric(5,4),
  source_type  text,
  source_id    text,
  valid_from   timestamptz,
  valid_until  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_memory_subject
  ON agent_memory(agent_id, subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_agent_memory_scope
  ON agent_memory(agent_id, scope);
CREATE UNIQUE INDEX IF NOT EXISTS uq_agent_memory_fact
  ON agent_memory(tenant_id, agent_id, scope, coalesce(subject_type, ''),
                  coalesce(subject_id, ''), key);

CREATE TABLE IF NOT EXISTS memory_embedding (
  memory_id  uuid PRIMARY KEY,
  embedding  vector(${EMBEDDING_DIM}) NOT NULL,
  model_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
