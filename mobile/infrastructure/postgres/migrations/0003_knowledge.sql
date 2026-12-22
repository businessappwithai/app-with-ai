-- 0003_knowledge: knowledge sources, documents, chunks, embeddings (Part II §21–22).
CREATE TABLE IF NOT EXISTS knowledge_source (
  id            uuid PRIMARY KEY,
  tenant_id     uuid NOT NULL,
  agent_type_id uuid NOT NULL REFERENCES agent_type(id),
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
  knowledge_source_id uuid NOT NULL REFERENCES knowledge_source(id),
  title               text NOT NULL,
  document_type       text,
  language            text,
  external_uri        text,
  checksum            text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Part II §73: checksums let ingestion skip unchanged documents.
CREATE INDEX IF NOT EXISTS idx_document_checksum ON document(checksum);

CREATE TABLE IF NOT EXISTS document_chunk (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES document(id),
  sequence_no integer NOT NULL,
  content     text NOT NULL,
  section     text,
  page_no     integer,
  title       text NOT NULL DEFAULT '',
  source_code text NOT NULL DEFAULT '',
  version     text NOT NULL DEFAULT '1',
  metadata    jsonb NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_document_chunk_tenant ON document_chunk(tenant_id, document_id);

CREATE TABLE IF NOT EXISTS document_embedding (
  chunk_id   uuid PRIMARY KEY REFERENCES document_chunk(id) ON DELETE CASCADE,
  embedding  vector(${EMBEDDING_DIM}) NOT NULL,
  model_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS document_embedding_hnsw
  ON document_embedding USING hnsw (embedding vector_cosine_ops);
