-- 0005_business_cache: server-side projection of device-cacheable business data
-- (Part II §127) plus the audit trail (Part II §104).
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

CREATE TABLE IF NOT EXISTS audit_event (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  agent_id    uuid,
  actor       text NOT NULL,
  action      text NOT NULL,
  resource    text,
  outcome     text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_event(tenant_id, created_at DESC);
