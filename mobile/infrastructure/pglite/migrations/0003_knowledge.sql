-- Mobile 0003_knowledge (Part II §21–22, §72). Local knowledge cache.
CREATE TABLE IF NOT EXISTS knowledge_source (
  id            uuid PRIMARY KEY,
  tenant_id     uuid NOT NULL,
  agent_type_id uuid NOT NULL,
  code          text NOT NULL,
  name          text NOT NULL,
  source_type   text NOT NULL,
  version       text NOT NULL,
  status        text NOT NULL,
  metadata      jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS document (
  id                  uuid PRIMARY KEY,
  knowledge_source_id uuid NOT NULL,
  title               text NOT NULL,
  document_type       text,
  language            text,
  external_uri        text,
  checksum            text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS document_chunk (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  document_id uuid NOT NULL,
  sequence_no integer NOT NULL,
  content     text NOT NULL,
  section     text,
  page_no     integer,
  title       text NOT NULL DEFAULT '',
  source_code text NOT NULL DEFAULT '',
  version     text NOT NULL DEFAULT '1',
  metadata    jsonb NOT NULL DEFAULT '{}',
  -- Part II §72: local cache eviction needs access recency.
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_document_chunk_tenant ON document_chunk(tenant_id, document_id);

CREATE TABLE IF NOT EXISTS document_embedding (
  chunk_id   uuid PRIMARY KEY,
  embedding  vector(${EMBEDDING_DIM}) NOT NULL,
  model_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
