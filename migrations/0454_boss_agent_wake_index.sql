-- THE ONE-MINUTE WAKE CHECK (agents/wake.ts, 1 Jan 2027) asks "did a turn of hers finish lately?" every minute.
-- Without this index that reads every task she ever had, 1,440 times a day. Additive: one index, no data.
CREATE INDEX IF NOT EXISTS idx_tasks_done ON tasks (employee_id, status, finished_at);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0454_boss_agent_wake_index');
