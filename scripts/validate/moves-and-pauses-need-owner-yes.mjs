#!/usr/bin/env node
// Read-only change gate. Settled state is not re-approved; only proposed moves/pauses are.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { mapEntries } from '../../src/shared/boss/businessMap.mjs';

const MAP = 'src/shared/boss/business-map.json';
const SCHEDULE = 'src/shared/boss/schedule/manifest.json';
const LOOPS = 'docs/open-loops.md';
const stable = value => JSON.stringify(normalize(value));
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, normalize(value[k])]));
  return value;
}
const pick = (row, keys) => row ? Object.fromEntries(keys.map(k => [k, row[k] ?? null])) : null;
const placement = row => pick(row, ['business', 'system', 'slots', 'trigger', 'macWindow']);
const hold = entry => pick(entry, ['status', 'until', 'trigger', 'jobs']);
const identity = entry => `${entry.kind}:${entry.parent ? `${entry.parent}/` : ''}${entry.key}`;
function indexed(rows, key) {
  assert(Array.isArray(rows) && rows.length, 'Missing or empty guarded inventory');
  const index = new Map();
  for (const row of rows) {
    const id = key(row);
    assert(id && !id.includes('undefined') && !index.has(id), 'Missing or duplicate inventory id');
    index.set(id, row);
  }
  return index;
}

export function changes(beforeMap, afterMap, beforeSchedule, afterSchedule) {
  const before = indexed(mapEntries(beforeMap), identity);
  const after = indexed(mapEntries(afterMap), identity);
  const oldRows = indexed(beforeSchedule.rows, r => r.id);
  const newRows = indexed(afterSchedule.rows, r => r.id);
  const found = [];
  function add(action, target, oldValue, newValue, affected) {
    affected = [...new Set([target, ...affected])].sort();
    const digest = createHash('sha256').update(stable({ action, target, oldValue, newValue, affected })).digest('hex');
    found.push({ action, target, affected, digest });
  }
  for (const [id, old] of oldRows) {
    const next = newRows.get(id);
    if (stable(placement(old)) !== stable(placement(next))) {
      add(next ? 'move' : 'pause', `job:${id}`, placement(old), placement(next),
        [old.business, next?.business].filter(Boolean).map(b => `project:${b}`));
    }
  }
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id), next = after.get(id);
    // A removed entry also pauses its readers (unknown entries fail closed).
    if (next?.status === 'live' || stable(hold(old)) === stable(hold(next))) continue;
    const affected = [];
    for (const entry of [old, next].filter(Boolean)) {
      for (const [kind, values] of Object.entries(entry.jobs ?? {})) {
        if (Array.isArray(values)) affected.push(...values.map(v => `${kind}:${v}`));
        else if (values) affected.push(`${kind}:${values}`);
      }
      for (const row of [...oldRows.values(), ...newRows.values()]) {
        if (row.business === entry.key || row.business === entry.jobs?.schedule || entry.jobs?.rows?.includes(row.id)) {
          affected.push(`job:${row.id}`, `project:${row.business}`);
        }
      }
      for (const unit of entry.units ?? []) affected.push(`unit:${entry.key}/${unit.key}`);
    }
    add('pause', id, hold(old), hold(next), affected);
  }
  return found;
}

export function missingApprovals(found, text) {
  // Exact full lines only: prose, examples in fenced code, and quoted lines cannot grant consent.
  const lines = text.replace(/```[\s\S]*?```/g, '').split(/\r?\n/);
  return found.filter(c => !lines.some(line => {
    const match = /^Owner yes \| sequoia \| (move|pause) \| ([^|]+) \| ([a-f0-9]{64}) \| (olp_[a-zA-Z0-9]+)$/.exec(line);
    return match && match[1] === c.action && match[2].trim() === c.target && match[3] === c.digest;
  }));
}

function selfTest() {
  const map = { businesses: [{ key: 'example', status: 'live', jobs: { rows: ['one', 'two'] } }], agents: [], switches: [] };
  const schedule = { rows: ['one', 'two'].map(id => ({ id, business: 'example', system: 'mac', slots: ['daily 12:00'] })) };
  const paused = structuredClone(map); paused.businesses[0].status = 'paused';
  const moved = structuredClone(schedule); moved.rows[0].system = 'cloudflare';
  const check = (m = map, s = schedule) => changes(map, m, schedule, s);
  const approval = c => `Owner yes | sequoia | ${c.action} | ${c.target} | ${c.digest} | olp_example`;
  assert.equal(check().length, 0);
  assert.equal(changes(paused, paused, schedule, schedule).length, 0);
  const cosmetic = structuredClone(map); cosmetic.businesses[0].label = 'New label';
  assert.equal(check(cosmetic).length, 0);
  const both = check(paused, moved);
  assert.equal(both.length, 2);
  assert(both.find(c => c.action === 'pause').affected.includes('job:two'));
  assert.equal(missingApprovals(both, '').length, 2);
  const yes = both.map(approval).join('\n');
  assert.equal(missingApprovals(both, yes).length, 0);
  assert.equal(missingApprovals(both, approval(both[0])).length, 1);
  assert.equal(missingApprovals(both, yes.replaceAll('sequoia', 'agent')).length, 2);
  assert.equal(missingApprovals(both, '```\n' + yes + '\n```').length, 2);
  assert.equal(missingApprovals(both, yes.replaceAll('Owner yes', 'Owner no')).length, 2);
  assert.equal(missingApprovals(both, yes.replaceAll('olp_example', '')).length, 2);
  moved.rows[0].slots = ['daily 14:00'];
  assert.equal(missingApprovals(check(paused, moved), yes).length, 1);
  const expanded = structuredClone(paused); expanded.businesses[0].jobs.rows.push('three');
  assert.equal(changes(paused, expanded, schedule, schedule).length, 1);
  const resumed = structuredClone(paused); resumed.businesses[0].status = 'live';
  assert.equal(changes(paused, resumed, schedule, schedule).length, 0);
  const removed = structuredClone(schedule); removed.rows.pop();
  assert.equal(check(map, removed)[0].action, 'pause');
  assert.throws(() => check(map, { rows: [] }), /empty/);
  assert.equal(missingApprovals(both, yes.replace('job:one', 'job:other')).length, 1);
  const allKinds = structuredClone(map);
  allKinds.businesses[0].units = [{ key: 'feature', status: 'live' }];
  allKinds.agents = [{ name: 'Example', status: 'live' }];
  allKinds.switches = [{ key: 'switch', status: 'live' }];
  const allPaused = structuredClone(allKinds);
  allPaused.businesses[0].units[0].status = 'parked';
  allPaused.agents[0].status = 'off';
  allPaused.switches[0].status = 'paused';
  assert.deepEqual(changes(allKinds, allPaused, schedule, schedule).map(c => c.target).sort(),
    ['agent:example', 'switch:switch', 'unit:example/feature']);
  const missingUnit = structuredClone(allKinds); missingUnit.businesses[0].units = [];
  assert.equal(changes(allKinds, missingUnit, schedule, schedule)[0].target, 'unit:example/feature');
  console.log('PASS owner-yes self-test: 20 assertions');
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  // No network or working-tree writes. Missing base is a refusal, never a pass.
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  const base = event.pull_request?.base?.sha || (event.before && !/^0+$/.test(event.before) ? event.before : null)
    || git('merge-base', 'origin/main', 'HEAD');
  const prior = file => JSON.parse(git('show', `${base}:${file}`));
  const current = file => JSON.parse(readFileSync(file, 'utf8'));
  const found = changes(prior(MAP), current(MAP), prior(SCHEDULE), current(SCHEDULE));
  for (const c of found) console.log(`AFFECTED ${c.action} ${c.target}\n${c.affected.map(a => `  ${a}`).join('\n')}\nchange: ${c.digest}`);
  const missing = missingApprovals(found, readFileSync(LOOPS, 'utf8'));
  if (missing.length) {
    for (const c of missing) console.error(`OWNER_YES_REQUIRED: ${c.action} ${c.target} — record the owner's named yes and Open Loops row in ${LOOPS}`);
    process.exitCode = 1;
  } else console.log(`PASS owner-yes: ${found.length} move/pause changes; ${found.length} named approvals`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(`OWNER_YES_UNREADABLE: ${error.message}`); process.exitCode = 1; }
}
