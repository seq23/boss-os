import { it, expect } from 'vitest';
import { orphanVerdict, blockedStopSentence, fixedNothingCause } from '../src/shared/boss/searchReadiness/orphanPr.mjs';
// @ts-expect-error Node-only ops module has no declaration.
import { settlePrs } from '../scripts/ops/site-audit-lib.mjs';
import { OPEN_PR, CHECK_OK, CHECK_UNREAD, checkAsks, fakeRun } from './fixtures/settlePrs';
const row = { repo: 'approvalprep', disposition: 'in_flight', pr_url: 'https://github.com/seq23/approvalprep/pull/1' };
const sites = [{ repo: row.repo, domain: 'example.test' }];
const green = OPEN_PR;
it('recovers only green non-draft PRs of our lane and honours policy holds', () => {
  const verdict = (pr: any, extra: any = {}) => orphanVerdict(row, pr, { sites, ...extra });
  expect(verdict(green)).toBe('land');
  const blocked = { ...row, land: 'blocked', land_detail: 'draft_left_behind' };
  expect(blockedStopSentence([blocked, { disposition: 'none' }])).toContain('draft_left_behind');
  expect(blockedStopSentence([blocked, { disposition: 'surfaced' }])).toBe('');
  expect(blockedStopSentence([])).toBe('');
  expect(verdict({ ...green, state: 'MERGED' })).toBe('already_merged');
  expect(verdict({ ...green, isDraft: true })).toBe('draft_left_behind');
  expect(verdict({ ...green, headRefName: 'work/other' })).toBe('another_lane');
  expect(verdict({ ...green, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })).toBe('checks_red');
  expect(verdict({ ...green, statusCheckRollup: [] })).toBe('checks_red');
  expect(verdict(green, { sites: [{ ...sites[0], client_approval: true }] })).toBe('client_approval');
  expect(verdict(green, { sites: [{ ...sites[0], owner_approval: true }] })).toBe('owner_approval');
  expect(orphanVerdict({ ...row, pr_url: 'https://github.com/other/approvalprep/pull/1' }, green, { sites })).toBe('refused_policy');
});
it('asks land once per PR, read-only; blocked and merged PRs are never asked about', () => {
  for (const pr of [green, { ...green, isDraft: true }, { ...green, state: 'MERGED' }, { ...green, headRefName: 'work/other' }, { ...green, statusCheckRollup: [] }]) {
    const t = fakeRun({ pr });
    const payload: any = { findings: [{ ...row }, { ...row }] };
    settlePrs(payload, { sites, run: t.run, landBin: '/test/land' });
    expect(t.of('/test/land')).toHaveLength(pr === green ? 1 : 0);
    expect(payload.findings.map((f: any) => f.land)).toEqual(Array(2).fill(pr === green ? 'waiting_hand_read' : (pr as any).state === 'MERGED' ? 'already_merged' : 'blocked'));
  }
});

it('7 Nov 2026: a MERGED PR is already_merged whoever opened it, never another_lane or blocked', () => {
  expect(orphanVerdict(row, { ...green, state: 'MERGED', headRefName: 'fix/sr-heygetonmylevel-6nov' }, { sites })).toBe('already_merged');
  // NEGATIVE: an OPEN PR off another branch is still refused.
  expect(orphanVerdict(row, { ...green, headRefName: 'fix/sr-heygetonmylevel-6nov' }, { sites })).toBe('another_lane');
  // The pre-fetch probe (no PR yet) still asks for the PR to be read.
  expect(orphanVerdict(row, null, { sites })).toBe('another_lane');
  const payload: any = { findings: [{ ...row }] };
  settlePrs(payload, { sites, run: fakeRun({ pr: { ...green, state: 'MERGED', headRefName: 'work/other' } }).run, landBin: '/test/land' });
  expect(payload.findings[0].land).toBe('already_merged');
});
it('fixedNothingCause names an all-merged round, a blocked round, and nothing else', () => {
  const m = { ...row, land: 'already_merged' };
  expect(fixedNothingCause([m, { ...m, pr_url: 'https://github.com/seq23/approvalprep/pull/2' }]).code).toBe('SR_AWAITING_HOST_PUBLISH');
  expect(fixedNothingCause([m]).sentence).toContain('pull/1');
  expect(fixedNothingCause([{ ...row, land: 'blocked', land_detail: 'checks_red' }, m])).toMatchObject({ code: 'SR_BLOCKED_BY_OPEN_PRS', sentence: expect.stringContaining('checks_red') });
  expect(fixedNothingCause([]).code).toBe('');
  expect(fixedNothingCause([m, { disposition: 'surfaced' }]).code).toBe('');
  expect(fixedNothingCause([{ ...row }]).code).toBe('');
});

/*
 * THE DEADLOCK (9 Nov 2026): seven danielle/site-audit-* PRs sat 4-6 days. Each guard below is
 * proved negatively next to its positive case, and each fails on zero items.
 */
import { NEEDS_WORKER, clientApprovalHold, mergedOnMain } from '../src/shared/boss/searchReadiness/orphanPr.mjs';
// @ts-expect-error Node-only ops module has no declaration.
import { ownOpenPrs, staleGridHandoff } from '../scripts/ops/site-audit-lib.mjs';

it('cause 1+2: a draft or a conflicting own-lane PR is work for the next pass, listed first; a green, complete one is left alone', () => {
  const v = (pr: any) => orphanVerdict(row, pr, { sites });
  expect(v({ ...green, isDraft: true })).toBe('draft_left_behind');
  expect(v({ ...green, mergeable: 'CONFLICTING' })).toBe('conflicting');
  expect(v({ ...green, mergeable: 'MERGEABLE' })).toBe('land');
  for (const x of ['draft_left_behind', 'conflicting', 'checks_red']) expect(NEEDS_WORKER).toContain(x);
  expect(NEEDS_WORKER).not.toContain('land');
  const prs = [
    { url: 'https://github.com/seq23/approvalprep/pull/1', headRefName: 'danielle/site-audit-1', state: 'OPEN', title: 't1' },
    { url: 'https://github.com/seq23/approvalprep/pull/2', headRefName: 'danielle/site-audit-2', state: 'OPEN', title: 't2' },
    { url: 'https://github.com/seq23/approvalprep/pull/3', headRefName: 'fix/someone-else', state: 'OPEN', title: 't3' },
    { url: 'https://github.com/seq23/approvalprep/pull/4', headRefName: 'danielle/site-audit-4', state: 'OPEN', title: 't4' },
  ];
  const live: Record<string, any> = { 1: { ...green, isDraft: true }, 2: { ...green, mergeable: 'CONFLICTING' }, 4: green };
  const list = (asked: any) => ownOpenPrs('approvalprep', prs, { sites, parked: () => false, landBin: '/test/land', run: fakeRun({ pr: (u: string) => live[u.split('/').pop()!], asked: [asked] }).run }).map((p: any) => [p.title, p.waiting, p.why]);
  expect(list(CHECK_OK)).toEqual([['t1', false, 'draft_left_behind'], ['t2', false, 'conflicting'], ['t4', true, 'waiting_hand_read']]);
  // NEGATIVE: a green one whose description lacks a line, or that GitHub would not answer for, is not called finished.
  expect(list(checkAsks('FORMS_UNDECLARED'))[2]).toEqual(['t4', false, expect.stringContaining('FORMS_UNDECLARED')]);
  expect(list(CHECK_UNREAD)[2]).toEqual(['t4', false, expect.stringContaining('land_unread')]);
  expect(ownOpenPrs('approvalprep', [], { run: () => { throw new Error('must not run'); } })).toEqual([]);
});

const horse = { repo: 'horse-legal-guide-velocity', domain: 'horse.test', client_approval: 'new posts wait', client_approval_queue_files: ['data/site_changes/queue.json'], client_approval_new_post_paths: ['content/', 'questions/', 'dist/'], client_approval_draft_paths: ['content/drafts/'], client_approval_record_files: ['data/system/editorial_backlog.json'] };
const hrow = { repo: horse.repo, disposition: 'in_flight', pr_url: `https://github.com/seq23/${horse.repo}/pull/78` };
const q = (changes: any[]) => JSON.stringify({ changes });
const approvedOne = { id: 'a', status: 'approved', title: 'live' };
const staged = { id: 'b', status: 'pending', title: 'waits for the owners' };
/*
 * NEW POSTS WAIT FOR THE CLIENT; FIXES SHIP (owner, 9 Nov 2026), replacing the 3 Nov "every live change
 * waits" reading that held Horse fix PRs. Both land paths (an orphan in_flight PR, a fixed_pr row).
 */
it('cause 3: on a client_approval site a fix PR is ready; a new post, an approval change or an unread PR is held', () => {
  const QF = 'data/site_changes/queue.json';
  const mod = (path: string) => ({ path, status: 'modified' });
  const add = (path: string) => ({ path, status: 'added' });
  const hold = (files: any[] | null, contents: any = {}) => clientApprovalHold(horse, { files, contents });
  expect(hold([mod('scripts/lib/render_page.js'), mod('content/scenarios/a.md'), mod('dist/scenario/a/index.html')])).toBe('');
  expect(hold([add('content/drafts/generated/2027-03-04__new.md')])).toBe('');
  expect(hold([mod(QF)], { [QF]: { base: q([approvedOne]), head: q([approvedOne, staged]) } })).toBe('');
  // NEGATIVE: each of these waits, with its reason.
  expect(hold([mod('scripts/lib/render_page.js'), add('content/scenarios/new-post.md')])).toMatch(/^adds a new post \(content\/scenarios\/new-post\.md\)/);
  expect(hold([add('questions/new-q/index.html')])).toMatch(/^adds a new post/);
  expect(hold([{ path: 'content/hubs/x.md', status: 'renamed' }])).toMatch(/^adds a new post/);
  expect(hold([mod('data/system/editorial_backlog.json')])).toMatch(/approval record/);
  expect(hold([mod(QF)], { [QF]: { base: q([staged]), head: q([{ ...staged, status: 'approved' }]) } })).toMatch(/approved entry/);
  expect(hold([mod(QF)], { [QF]: { base: undefined, head: q([staged]) } })).toMatch(/approved entry/);
  expect(hold(null)).toMatch(/unclear/);
  expect(hold([])).toMatch(/unclear/);
  expect(clientApprovalHold({ ...horse, client_approval_new_post_paths: undefined }, { files: [mod('a.js')] })).toMatch(/unclear/);
  expect(orphanVerdict(hrow, green, { sites: [horse] })).toBe('client_approval');
  // Through settlePrs, both paths: the file list (and touched queue files) read from GitHub, then land --check.
  const run = (disposition: string, files: any[] | null) => {
    const calls: string[] = [];
    const payload: any = { findings: [{ ...hrow, disposition }] };
    settlePrs(payload, { sites: [horse], parked: () => false, landBin: '/test/land', run: (cmd: string, args: string[]) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return { status: 0, out: JSON.stringify({ ...green, baseRefName: 'main', headRefOid: 'h1' }) };
      if (cmd === 'gh' && args[0] === 'api' && String(args[1]).includes('/commits?')) return { status: 0, out: '[]' };
      if (cmd === 'gh' && args[0] === 'api' && String(args[1]).includes('/pulls/')) return files ? { status: 0, out: files.map(f => `${f.status}\t${f.path}`).join('\n') } : { status: 1, out: 'HTTP 502' };
      if (cmd === 'gh' && args[0] === 'api') return { status: 0, out: String(args[1]).endsWith('ref=main') ? q([approvedOne]) : q([approvedOne, staged]) };
      return { status: 0, out: 'ok' };
    } });
    return { land: payload.findings[0].land, lands: calls.filter(c => c.includes('/test/land')).length };
  };
  for (const d of ['in_flight', 'fixed_pr']) {
    expect(run(d, [mod('scripts/build/write_public_indexes.js'), mod('content/scenarios/a.md')])).toEqual({ land: 'waiting_hand_read', lands: 1 });
    expect(run(d, [mod(QF)])).toEqual({ land: 'waiting_hand_read', lands: 1 });
    expect(run(d, [add('content/scenarios/new-post.md')])).toEqual({ land: d === 'fixed_pr' ? 'held_client_approval' : 'blocked', lands: 0 });
    expect(run(d, null)).toEqual({ land: d === 'fixed_pr' ? 'held_client_approval' : 'blocked', lands: 0 });
  }
});

it('cause 4: an open PR already on main is already_merged and the leftover PR is closed', () => {
  const commits = [{ sha: 'c8833d7aaaa', subject: 'fix: repair malformed mortgage underwriting citation at source (#80)' }, { sha: 'b0', subject: 'other (#79)' }];
  expect(mergedOnMain({ number: 80, headRefOid: 'zzz' }, commits)).toBe('c8833d7aaaa');
  expect(mergedOnMain({ number: 8, headRefOid: 'zzz' }, commits)).toBeNull();
  expect(mergedOnMain({ number: 81, headRefOid: 'b0' }, commits)).toBe('b0');
  expect(mergedOnMain({ number: 80 }, [])).toBeNull();
  const attempt = (onMain: boolean) => {
    const t = fakeRun({ pr: { ...green, number: 80, headRefOid: 'a74f' }, commits: onMain ? commits : commits.slice(1) });
    const payload: any = { findings: [{ ...row, disposition: 'fixed_pr', pr_url: 'https://github.com/seq23/approvalprep/pull/80' }] };
    settlePrs(payload, { sites, parked: () => false, landBin: '/test/land', run: t.run });
    return { land: payload.findings[0].land, closed: t.of('close').length, asked: t.of('/test/land').length };
  };
  expect(attempt(true)).toEqual({ land: 'already_merged', closed: 1, asked: 0 });
  // NEGATIVE: not on main waits for the hand read, and nothing is closed.
  expect(attempt(false)).toEqual({ land: 'waiting_hand_read', closed: 0, asked: 1 });
});

it('cause 5: a stale grid PR of our lane open >24h is acted on; fresh, foreign and closed ones are not', () => {
  const now = Date.parse('2026-11-09T14:00:00Z');
  const inbox = [
    'seq23/approvalprep\tpr_stale\thttps://github.com/seq23/approvalprep/pull/1\ttsk\tdraft, 3 days',
    'seq23/approvalprep\tpr_stale\thttps://github.com/seq23/approvalprep/pull/2\ttsk\tgreen, 3 days',
    'seq23/approvalprep\tpr_stale\thttps://github.com/seq23/approvalprep/pull/3\ttsk\tfresh',
    'seq23/approvalprep\tpr_stale\thttps://github.com/seq23/approvalprep/pull/4\ttsk\tanother lane',
    'seq23/approvalprep\tci_red\thttps://github.com/seq23/approvalprep/actions/runs/5\ttsk\tnot a PR',
  ].join('\n');
  const old = '2026-11-05T10:00:00Z', fresh = '2026-11-09T10:00:00Z';
  const prs: Record<string, any> = {
    1: { ...green, isDraft: true, createdAt: old }, 2: { ...green, createdAt: old },
    3: { ...green, isDraft: true, createdAt: fresh }, 4: { ...green, headRefName: 'fix/other', createdAt: old },
  };
  const pr = (url: string) => prs[/pull\/(\d+)/.exec(url)![1] ?? ''];
  const t = fakeRun({ pr });
  const { lines, rearm } = staleGridHandoff(inbox, { now, sites, parked: () => false, landBin: '/test/land', view: pr, run: t.run });
  expect(lines.length).toBe(2);
  expect(lines[0]).toMatch(/pull\/1: blocked \(draft_left_behind\) -> the next Search Readiness pass finishes it/);
  expect(lines[1]).toMatch(/pull\/2: waiting_hand_read \(green and complete\)$/);
  expect(rearm).toBe(true);
  expect(t.of('/test/land')).toHaveLength(1);
  // NEGATIVE: an inbox with only fresh, foreign or non-PR rows does nothing and says so.
  const none = staleGridHandoff(inbox.split('\n').slice(2).join('\n'), { now, sites, view: pr, run: () => { throw new Error('must not run'); } });
  expect(none.rearm).toBe(false);
  expect(none.lines).toEqual([expect.stringMatching(/^HANDOFF none:/)]);
});

/*
 * 17 NOV 2026: ~/bin/land refused detoxdenver.org's PR #18 (components/ClarityLoader.tsx) with NAMED
 * STOP [NOT_CLICKED_THROUGH] in all three rounds, and nothing in this lane ever wrote the line. The
 * real settlePrs clicks the PR's preview through (clickthrough.mjs) and asks land again; a dirty or
 * unreadable click-through is clickthrough_failed with why, and is never called ready.
 */
import { fixedNothingCause as cause } from '../src/shared/boss/searchReadiness/orphanPr.mjs';
it('a NOT_CLICKED_THROUGH line is clicked through and the PR is ready; a dirty or unread click-through never is', () => {
  const dpr = 'https://github.com/seq23/dianne-place-recovery-services/pull/18';
  const go = (click: { status: number; out: string }) => {
    const t = fakeRun({ asked: [checkAsks('FORMS_UNDECLARED', 'NOT_CLICKED_THROUGH'), CHECK_OK], click });
    const payload: any = { findings: [
      { repo: 'dianne-place-recovery-services', disposition: 'fixed_pr', pr_url: dpr, headline: 'e6: Clarity', because: 'renders the loader into the /contact/ HTML (never on /admin/)' },
      { repo: 'dianne-place-recovery-services', disposition: 'fixed_pr', pr_url: dpr, headline: 'i8: Clarity', because: '/about/ gets a question H2' },
    ] };
    settlePrs(payload, { sites: [{ repo: 'dianne-place-recovery-services', domain: 'detoxdenver.org' }], parked: () => false, landBin: '/test/land', run: t.run });
    return { rows: payload.findings, asked: t.of('/test/land').length, ctCalls: t.of('clickthrough.mjs').map(c => c.argv.join(' ')) };
  };
  const clean = go({ status: 0, out: 'CLICKED_THROUGH ok' });
  expect(clean.rows.map((r: any) => r.land)).toEqual(['waiting_hand_read', 'waiting_hand_read']);
  expect(clean.asked).toBe(2);
  expect(clean.ctCalls).toHaveLength(1);
  // The paths come from both briefs of the PR; /admin is never opened.
  expect(clean.ctCalls[0]).toContain(`${dpr} --paths /,/contact/,/about/`);
  expect(clean.ctCalls[0]).not.toContain('/admin');
  // NEGATIVE: a dirty console holds the PR with the error on the row; land is not asked again.
  const dirty = go({ status: 3, out: 'NAMED STOP [CLICKTHROUGH_DIRTY] /contact/: console: clarity is not defined' });
  expect(dirty.asked).toBe(1);
  expect(dirty.rows[0]).toMatchObject({ land: 'clickthrough_failed', land_detail: expect.stringContaining('console: clarity is not defined') });
  // NEGATIVE: no readable preview fails closed.
  const unread = go({ status: 2, out: 'NAMED STOP [PREVIEW_URL_UNREAD] no preview of the head' });
  expect(unread.rows[1]).toMatchObject({ land: 'clickthrough_failed', land_detail: expect.stringContaining('PREVIEW_URL_UNREAD') });
  // The round that holds it names the gate, never "fixed nothing".
  expect(cause(unread.rows)).toMatchObject({ code: 'SR_LAND_GATE_UNMET', sentence: `${dpr} refused by PREVIEW_URL_UNREAD` });
});

it('fixedNothingCause: a named land gate on a fixed PR is SR_LAND_GATE_UNMET; no named gate is still a stall', () => {
  const pr = 'https://github.com/seq23/approvalprep/pull/9';
  const f = { repo: 'approvalprep', disposition: 'fixed_pr', pr_url: pr };
  expect(cause([{ ...f, land: 'land_refused', land_detail: 'STOPPED: NAMED STOP [NOT_CLICKED_THROUGH] PR #9' }])).toEqual({ code: 'SR_LAND_GATE_UNMET', sentence: `${pr} refused by NOT_CLICKED_THROUGH` });
  expect(cause([{ ...f, land: 'held_owner_approval', land_detail: 'hicks: waits' }]).code).toBe('SR_LAND_GATE_UNMET');
  expect(cause([{ ...f, land: 'held_owner_approval' }, { ...f, land: 'already_merged' }]).code).toBe('SR_LAND_GATE_UNMET');
  // NEGATIVE: no named stop, a red check, a fixed row with no PR, or a mixed surfaced row is a genuine stall.
  expect(cause([{ ...f, land: 'land_refused', land_detail: 'network error' }]).code).toBe('');
  expect(cause([{ ...f, land: 'checks_red', land_detail: 'NAMED STOP [X]' }]).code).toBe('');
  expect(cause([{ ...f, land: 'held_owner_approval' }, { ...f, land: 'checks_red' }]).code).toBe('');
  expect(cause([{ ...f, pr_url: undefined, land: 'held_owner_approval' }]).code).toBe('');
  expect(cause([{ ...f, land: 'held_owner_approval' }, { disposition: 'surfaced' }]).code).toBe('');
});

/*
 * 11 TO 13 DEC 2026: land asks for a person's reads, so all 56 lands this lane tried were refused (READS_MISSING)
 * and finished work was written down as a refusal. The lane now lands nothing: it asks land's read-only --check, and
 * green and complete is one state, waiting for the hand read.
 */
import { rowStop, waitingPrs } from '../src/shared/boss/searchReadiness/orphanPr.mjs';
// @ts-expect-error Node-only ops module has no declaration.
import { landCheck, prLines, runVerdict } from '../scripts/ops/site-audit-lib.mjs';
const WPR = 'https://github.com/seq23/whisperalmanac-site/pull/10';
function settle(opts: Parameters<typeof fakeRun>[0] = {}) {
  const t = fakeRun(opts);
  const crawl = { pages_crawled: 3 };
  const payload: any = { findings: ['a9', 'b2'].map(headline => ({ repo: 'whisperalmanac-site', disposition: 'fixed_pr', pr_url: WPR, headline, suggested_action: 'the fix', crawl })) };
  settlePrs(payload, { sites: [{ repo: 'whisperalmanac-site', domain: 'whisperalmanac.com' }], parked: () => false, approvedSites: [], landBin: '/test/land', run: t.run });
  return { rows: payload.findings, payload, ...t };
}
it('13 Dec: a green, complete PR waits for the hand read: on every row, in the verdict, on its line, and it is no stall', () => {
  const r = settle();
  for (const x of r.rows) {
    expect(x).toMatchObject({ land: 'waiting_hand_read', land_detail: 'green and complete', suggested_action: expect.stringContaining('waits for the hand read') });
    expect(rowStop(x)).toEqual({ kind: 'waiting' });
  }
  const v = runVerdict(r.payload);
  expect({ red: v.red, reasons: v.reasons, waiting: v.waiting }).toEqual({ red: false, reasons: [], waiting: [WPR] });
  expect(prLines(r.payload)).toEqual([`PR whisperalmanac-site ${WPR}: waiting for the hand read`]);
  expect(cause(r.rows)).toEqual({ code: 'SR_WAITING_HAND_READ', sentence: WPR });
  // The only thing ever asked of land is --check: without it land wants a person's reads and refuses.
  expect(r.of('/test/land').map(c => c.argv)).toEqual([['timeout', '300', '/test/land', '--check', '10']]);
});
it("13 Dec: a sign-off only a person gives is the hand read's; a line a worker can fill goes back to the worker, named", () => {
  const signed = settle({ asked: [checkAsks('REVIEW_PASS_MISSING')] });
  expect(signed.rows[0]).toMatchObject({ land: 'waiting_hand_read', land_detail: expect.stringContaining('REVIEW_PASS_MISSING') });
  const lacks = settle({ asked: [checkAsks('REVIEW_CLASS_UNDECLARED', 'REVIEW_PASS_MISSING', 'FORMS_UNDECLARED')] });
  expect(lacks.of('/test/land')).toHaveLength(1);
  expect(lacks.of('clickthrough.mjs')).toHaveLength(0);
  for (const x of lacks.rows) {
    expect(x).toMatchObject({ land: 'land_refused', land_detail: expect.stringMatching(/^NAMED STOP \[REVIEW_CLASS_UNDECLARED\] .*And 2 more/) });
    expect(x.suggested_action).toContain('lacks REVIEW_CLASS_UNDECLARED, FORMS_UNDECLARED.');
    expect(rowStop(x)).toEqual({ kind: 'gate', code: 'REVIEW_CLASS_UNDECLARED' });
  }
  expect(cause(lacks.rows)).toEqual({ code: 'SR_LAND_GATE_UNMET', sentence: `${WPR} refused by REVIEW_CLASS_UNDECLARED` });
  expect(runVerdict(lacks.payload).reasons[0]).toMatch(/^NOT_READY: /);
});
it('NEGATIVE: nothing unread, red, draft, conflicting or closed is ever "waiting", and none of it is a named gate', () => {
  const cases: [string, Parameters<typeof fakeRun>[0], string, RegExp][] = [
    ['land --check did not answer', { asked: [CHECK_UNREAD] }, 'land_unread', /could not verify \(network\)/],
    ['land --check ran out of time', { asked: [{ status: 124, out: '' }] }, 'land_unread', /did not answer/],
    ['land is not there', { asked: [{ status: 127, out: 'timeout: /test/land: No such file or directory' }] }, 'land_unread', /No such file/],
    ['the PR is unread', { pr: null }, 'land_unread', /did not answer/],
    ['mergeability never computed', { pr: { ...OPEN_PR, mergeable: 'UNKNOWN' } }, 'land_unread', /merges cleanly/],
    ['no checkout to read it in', { checks: { status: 127, out: 'no checkout at /x to run timeout in' } }, 'land_unread', /no checkout/],
    ['red checks', { checks: { status: 1, out: 'validate\tfail' } }, 'checks_red', /validate/],
    ['a draft', { pr: { ...OPEN_PR, isDraft: true } }, 'land_refused', /draft/],
    ['a conflict', { pr: { ...OPEN_PR, mergeable: 'CONFLICTING' } }, 'land_refused', /conflicts with main/],
    ['closed', { pr: { ...OPEN_PR, state: 'CLOSED' } }, 'land_refused', /closed/],
    ['a stop land did not name', { asked: [{ status: 1, out: 'STOPPED: no such repo directory: /x' }] }, 'land_refused', /no such repo/],
  ];
  for (const [name, opts, land, why] of cases) {
    const r = settle(opts);
    expect(r.rows.map((x: any) => x.land), name).toEqual([land, land]);
    expect(r.rows[0].land_detail, name).toMatch(why);
    expect(r.rows[0].suggested_action, name).toBe('the fix');
    expect(cause(r.rows).code, name).toBe('');
    expect(runVerdict(r.payload).red, name).toBe(true);
    expect(waitingPrs(r.rows), name).toEqual([]);
  }
  expect(settle({ pr: { ...OPEN_PR, state: 'MERGED' }, checks: { status: 1, out: '' } }).rows[0].land).toBe('already_merged');
  expect(landCheck({ status: 0, out: 'PR #10 is already MERGED: its description gates were read when it landed' }).verdict).toBe('merged');
});
it('a waiting PR beside other rows: a gate, an open PR or an unexplained row still names itself', () => {
  const w = settle().rows[0];
  const pr = 'https://github.com/seq23/approvalprep/pull/9';
  expect(cause([w, { ...w, pr_url: pr, land: 'land_refused', land_detail: 'NAMED STOP [FORMS_UNDECLARED] x' }]).code).toBe('SR_LAND_GATE_UNMET');
  expect(cause([w, { ...row, land: 'blocked', land_detail: 'draft_left_behind' }]).code).toBe('SR_BLOCKED_BY_OPEN_PRS');
  expect(cause([w, { ...w, pr_url: pr, land: 'checks_red' }]).code).toBe('');
  expect(cause([w, { ...w, pr_url: pr, land: 'already_merged' }]).code).toBe('SR_WAITING_HAND_READ');
  expect(cause([{ ...w, disposition: 'in_flight' }]).code).toBe('SR_WAITING_HAND_READ');
});
it('the rebuilt reduction: a policy row with no PR is not evidence; an unexplained row keeps the stall', () => {
  const pr = 'https://github.com/seq23/approvalprep/pull/9';
  const gate = { repo: 'approvalprep', disposition: 'fixed_pr', pr_url: pr, land: 'land_refused', land_detail: 'NAMED STOP [REVIEW_CLASS_UNDECLARED] x' };
  const policy = { repo: 'dailystory', disposition: 'in_flight', land: 'blocked', land_detail: 'refused_policy' };
  expect(rowStop(policy)).toEqual({ kind: 'skip' });
  expect(cause([gate, policy, policy]).code).toBe('SR_LAND_GATE_UNMET');
  // NEGATIVE: only policy rows is no cause; an in-flight row with no PR blocked for another reason is unexplained.
  expect(cause([policy]).code).toBe('');
  expect(cause([gate, { ...policy, land_detail: 'checks_red' }]).code).toBe('');
  // A fixed PR that landed with nothing gated is not a stop this names.
  expect(cause([{ ...gate, land: 'already_merged' }]).code).toBe('');
  expect(cause([{ ...gate, land: 'already_merged' }, { ...gate, disposition: 'in_flight', land: 'blocked', land_detail: 'draft_left_behind' }]).code).toBe('');
});

/*
 * THE REAL COMMAND, REAL PROCESSES (13 Dec 2026). On live PRs the first version called every open one unread: gh prints
 * a hint on stderr beside its JSON and the runner parsed both. `gh` and land are stubs on disk here; the rest is real.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GH_HINT } from './fixtures/settlePrs';
it('site-audit-lib.mjs prs: a green, complete PR is written down and printed as waiting; land is asked only --check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prs-'));
  const bin = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, `#!/bin/bash\n${body}\n`); chmodSync(p, 0o755); return p; };
  writeFileSync(join(dir, 'hint'), GH_HINT);
  bin('gh', `case "$1 $2" in "pr checks") exit 0;; "pr view") cat "${dir}/hint" >&2; echo '${JSON.stringify({ ...OPEN_PR, number: 42 })}';; api*) echo '[]';; *) exit 9;; esac`);
  const land = bin('land', `echo "$@" >> "${dir}/asked"; [ "$1" = --check ] || { echo "STOPPED: NAMED STOP [READS_MISSING] no --reads"; exit 1; }; echo "land --check: PR #42's description has everything land asks"`);
  const file = join(dir, 'findings.json');
  const url = 'https://github.com/seq23/WPP-llm/pull/42';
  writeFileSync(file, JSON.stringify({ findings: [{ disposition: 'fixed_pr', repo: 'WPP-llm', project: 'p', headline: 'h', pr_url: url, worktree: dir, crawl: { pages_crawled: 1 } }] }));
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, AUDIT_LAND_BIN: land, AUDIT_GITHUB_ROOT: dir };
  const r = spawnSync('node', ['scripts/ops/site-audit-lib.mjs', 'prs', file], { encoding: 'utf8', env });
  expect(r.stdout, r.stderr).toContain(`PR WPP-llm ${url}: waiting for the hand read`);
  expect(JSON.parse(readFileSync(file, 'utf8')).findings[0].land).toBe('waiting_hand_read');
  expect(readFileSync(join(dir, 'asked'), 'utf8')).toBe('--check 42\n');
  const v = spawnSync('node', ['scripts/ops/site-audit-lib.mjs', 'verdict', file], { encoding: 'utf8', env });
  expect(v.status).toBe(0);
  expect(v.stdout).toContain('AUDIT-VERDICT: GREEN fixed=1 fixed_pr=1 waiting_hand_read=1');
  expect(v.stdout).toContain(`WAITING for the hand read: ${url}`);
});
