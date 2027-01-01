-- The work queue (plan step 5): the columns the `tasks` table did not have. Additive only: no second work table,
-- no row is copied or changed, and an old row keeps every new column empty (read as "not known", never "on time").
-- The owner is the existing `employee_id`. PROVISIONAL NUMBER: renumber to the next free one before it lands.
ALTER TABLE tasks ADD COLUMN boss_id TEXT;        -- who takes it over when it is late
ALTER TABLE tasks ADD COLUMN validator TEXT;      -- who or what checks it is done (nothing writes it yet)
ALTER TABLE tasks ADD COLUMN due_at INTEGER;      -- epoch ms; set only from a date the ask itself names
ALTER TABLE tasks ADD COLUMN due_basis TEXT;      -- named | no_date | not_read; empty = never read
ALTER TABLE tasks ADD COLUMN ladder_step INTEGER; -- the late-ladder step already rung (nothing rings yet)
ALTER TABLE tasks ADD COLUMN outcome TEXT;        -- what came of it (nothing writes it yet)
ALTER TABLE tasks ADD COLUMN ask_key TEXT;        -- the same open ask from a person's door is one item

CREATE INDEX IF NOT EXISTS tasks_ask_key ON tasks (ask_key);

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0460_boss_work_queue_fields');
