-- 0006_conversation_task: persist the task context (intent + entities) with the conversation.
--
-- Part II §42's TASK layer has to survive the turn: a follow-up like "what is its ETA?" only
-- resolves if the entity in play is still known, and on mobile the process can be killed between
-- turns. Keeping it only in the in-memory state machine loses it (Playbook P-4).
ALTER TABLE conversation ADD COLUMN IF NOT EXISTS task jsonb NOT NULL DEFAULT '{}';
