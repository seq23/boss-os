/** The weekly audit pass says what it owed and did (the census lines duty-run.sh reads). */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { slotWork } from '../src/shared/boss/supervision/owed.mjs';

const row = (disposition: string, repo: string, extra: object = {}) => ({ disposition, repo, project: repo, headline: 'h', crawl: { pages_crawled: 1 }, ...extra });
function verdict(findings: object[]) {
  const file = join(mkdtempSync(join(tmpdir(), 'census-')), 'findings.json');
  writeFileSync(file, JSON.stringify({ findings }));
  return spawnSync('node', ['scripts/ops/site-audit-lib.mjs', 'verdict', file], { encoding: 'utf8' }).stdout;
}

it('owes what it may fix, counts only the fixes that are ready, and leaves off-limits and in-flight rows out', () => {
  const out = verdict([
    row('fixed_pr', 'WPP-llm', { land: 'waiting_hand_read' }),
    row('fixed_pr', 'keepmyproof', { land: 'blocked' }),
    row('surfaced', 'approvalprep'),
    row('surfaced', 'sheila-creator-dashboard'),
    row('in_flight', 'approvalprep', { in_flight: { kind: 'pr', pr_state: 'OPEN' } }),
  ]);
  expect(slotWork(out)).toMatchObject({ owed_count: 3, output_count: 1 });
  expect(out).toMatch(/^OUTPUT 1 audit fixes$/m);
});

it('a week with nothing to fix owes nothing and says why', () => {
  expect(slotWork(verdict([row('none', 'approvalprep')]))).toMatchObject({ owed_count: 0, output_count: 0, owed_why: 'the audit pass found no defect left for it to fix' });
});

it('a pass that wrote no rows is unfinished: it says no count at all', () => {
  expect(slotWork(verdict([]))).toMatchObject({ owed_count: null, output_count: null });
});
