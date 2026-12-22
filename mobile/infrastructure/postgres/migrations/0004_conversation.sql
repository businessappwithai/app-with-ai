-- 0004_conversation: conversations, turns, per-turn context items (Part II §51, §116).
CREATE TABLE IF NOT EXISTS conversation (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  agent_id   uuid NOT NULL REFERENCES agent(id),
  channel    text NOT NULL,
  status     text NOT NULL,
  state      text NOT NULL DEFAULT 'START',
  summary    text,
  versions   jsonb NOT NULL DEFAULT '{}',
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz
);

CREATE INDEX IF NOT EXISTS idx_conversation_tenant ON conversation(tenant_id, agent_id, started_at DESC);

CREATE TABLE IF NOT EXISTS conversation_turn (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversation(id),
  sequence_no     integer NOT NULL,
  speaker         text NOT NULL,
  content         text NOT NULL,
  intent          text,
  channel         text,
  metadata        jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, sequence_no)
);

CREATE TABLE IF NOT EXISTS conversation_context (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversation(id),
  turn_id         uuid REFERENCES conversation_turn(id),
  kind            text NOT NULL,
  authority       text NOT NULL,
  content         text NOT NULL,
  provenance      jsonb NOT NULL DEFAULT '{}',
  tokens          integer NOT NULL DEFAULT 0,
  score           numeric(6,5),
  created_at      timestamptz NOT NULL DEFAULT now()
);
