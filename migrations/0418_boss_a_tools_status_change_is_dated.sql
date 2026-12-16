-- 0418: a tool suggestion's status change is dated (16 Dec 2026; the operating map, build step 3).
--
-- Simone's weekly learn asks "adopted a week ago, did it help?". `updated_at` cannot answer when: the scout's
-- re-research (deliverToolSuggestions, ON CONFLICT(url)) moves it on every refresh while the status stays. So the
-- moment the status itself changes is recorded here, by a trigger, whoever changes it (her page or direct SQL).
-- Additive only: rows already adopted before this migration have no date and are never asked about.

ALTER TABLE tool_suggestions ADD COLUMN status_changed_at INTEGER;

CREATE TRIGGER IF NOT EXISTS tool_suggestions_status_change_is_dated
AFTER UPDATE OF status ON tool_suggestions
WHEN NEW.status IS NOT OLD.status
BEGIN
  UPDATE tool_suggestions
     SET status_changed_at = CAST(strftime('%s','now') AS INTEGER) * 1000
   WHERE id = NEW.id;
END;

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0418_boss_a_tools_status_change_is_dated');
