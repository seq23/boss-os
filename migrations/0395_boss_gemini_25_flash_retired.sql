-- GEMINI 2.5 FLASH IS RETIRED, AND THE MODEL PLAN NO LONGER NAMES IT (4 Dec 2026; model plan draft 3).
--
-- Google retired gemini-2.5-flash on 1 Dec 2026 (direct, and the same model through OpenRouter, mdl_or_gemini_flash). The free Gemini models now come from one list,
-- src/shared/models/chains.json `models.gemini_free`, which does not name it. This disables its row so
-- no router walk asks it again (experience.ts retireModel already does the same on a 404; this makes
-- it so before the first 404), and takes it off the grounded-search lists that still hold the 0364
-- default. A list she set on the Settings screen is hers and is left alone. Additive: no row is deleted
-- and no live business record changes; a person can re-enable the row.
UPDATE models SET enabled = 0, ladder_rung = NULL WHERE id IN ('mdl_gemini_25_flash_free', 'mdl_or_gemini_flash');

UPDATE model_job_policies
   SET allowed_model_ids = '["mdl_gemini_38_flash_free","mdl_gemini_36_flash_free","mdl_gemini_3_flash_preview_free","mdl_gemini_35_flash_lite_free","mdl_gemini_31_flash_lite_free"]'
 WHERE job_key IN ('research_grounded_search', 'meeting_prep_search')
   AND allowed_model_ids = '["mdl_gemini_25_flash_free","mdl_gemini_38_flash_free","mdl_gemini_36_flash_free","mdl_gemini_3_flash_preview_free","mdl_gemini_35_flash_lite_free","mdl_gemini_31_flash_lite_free"]';

INSERT OR IGNORE INTO schema_version (migration) VALUES ('0395_boss_gemini_25_flash_retired');
