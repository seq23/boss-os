## Boss OS add-on: launch-anything

These are the Boss OS specifics for this method.

- The scorecard row: Boss OS's scorecard is `src/shared/boss/scorecard/manifest.json`. `tests/scorecard.test.ts` fails a scheduled job that has no row and no written exemption.
- Search engines: the search checklist's source of truth is `src/shared/boss/searchReadiness/checklist.json`. A new search lesson goes into it first, then into the shared method.
