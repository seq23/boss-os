## Boss OS add-on: rule-zero-shapes

These are the Boss OS specifics for this method: the example files in Boss OS and her other repos, and the incident behind the row floor.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- Spread on origin/main: boss-os ~930 `NAMED STOP|Rule 0` hits, how-we-know ~370, the site repos ~255, p-n-p ~215, west-peek-os ~190.
- **Python**: how-we-know `auth/youtube_auth.py named_stop()`.
- Example: boss-os `scripts/validate/brains.mjs:134-159`.
- Example: boss-os `scripts/ops/mailbox-sweep.sh:85-115`, `scripts/ops/mailbox-sweep-prompt.md:146`.
- Example: boss-os `brain.mjs cohesionCheckLine` (~529), `src/worker/boss/brains/store.ts` `currentCohesion` / `macCohesionThisWeek` (~191-210), `scripts/brains/cohesion-check.mjs` (zero repos or skills examined → `unchecked`).
- WHY: dailystory #137 — a CI DB reapply diff used `rg` (absent on runners) and compared two empty outputs from #130 until found; fix = `grep` + "refuses fewer than 10 rows" + a guard pinning both.
