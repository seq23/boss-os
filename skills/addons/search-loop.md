## Boss OS add-on: search-loop

These are the Boss OS specifics for this method: where the map, the vault and the AI-misses read live in Boss OS.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Which category a repo is in: `~/Brains/personal.md` → "Repo categories". This skill is only the how-to.
- **The whole map** (every site, what makes its pages, caps, who approves, the rules, what to read when it breaks): boss-os `docs/HOW_PAGES_GET_BUILT.md`.
- Values come from the Boss OS vault (`cd ~/GitHub/boss-os && npm run -s vault:run -- sh -c 'gh secret set NAME -R seq23/<repo> --body "$VAR"'`); never echoed, never on a command line, never a Keychain loop.
- **AI answer misses (v1.14.0, 22 Nov 2026, README "AI answer misses"):** each run reads Boss OS `GET /api/boss/growth/ai-misses?host=<bare host>` with `BOSS_OPEN_LOOPS_TOKEN` (already in the caller's `secrets:`; passed to the run step only).
- One action per miss id per Boss OS week (`ai-misses.json`).
- Week report `ai_misses` block; run line `ai_misses=could_not_tell` = token not passed, Boss OS down or the read was `not_read` (never "no misses").
- Free model lane 3, as written before: | 3 | Workers AI `@cf/google/gemma-4-26b-a4b-it` (thinking off) | engine's own 600 neurons/day; stops if the account passes 9,000 of its free 10,000 (studios hold 8,500); **fails closed** if usage can't be read |
