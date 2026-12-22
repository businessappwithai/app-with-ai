-- Mobile 0006_conversation_task — mirrors the server migration (Playbook P-3 step 1).
ALTER TABLE conversation ADD COLUMN IF NOT EXISTS task jsonb NOT NULL DEFAULT '{}';
