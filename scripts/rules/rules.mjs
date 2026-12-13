#!/usr/bin/env node
// The working-rules registry (src/shared/boss/rules.json): check it against the code, render the
// bird's-eye page and the generated part of ~/.claude/CLAUDE.md. Her yes 6 Dec 2026 ("yes. i want u to do
// phase 1 2 and 3"): one list; every copy is generated from it.
//   node scripts/rules/rules.mjs check            every code marker found where it says; exit 1 on a miss,
//                                                 3 when nothing could be read (never a PASS on nothing)
//   node scripts/rules/rules.mjs page  <out.html> the bird's-eye page
//   node scripts/rules/rules.mjs claude <out.md>  the rules part of CLAUDE.md (also the committed public copy,
//                                                 docs/WORKING_RULES.md, through npm run rules:doc)
//   node scripts/rules/rules.mjs proof <rule id> [--phrase "<words>"]  the live check for a landed rule
//   node scripts/rules/rules.mjs --self-test
// ~/.claude/CLAUDE.md is this machine's copy and is never a live-check target.
// #820 and #837 read the repo's hand-written CLAUDE.md on 11 Dec 2026. #871 added the public rendered copy
// on 12 Dec. Read markers from that rendering and use the new words when proving a rewording.
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REGISTRY = join(ROOT, 'src', 'shared', 'boss', 'rules.json');
export const load = (p = REGISTRY) => JSON.parse(readFileSync(p, 'utf8'));
export const DOC_PATH = 'docs/WORKING_RULES.md';
export const RAW_MAIN = 'https://raw.githubusercontent.com/seq23/boss-os/main/';
const write = (out, text) => { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); };

// The live check for a landed rule: public, no shell, no sign-in. null when the id is not in the registry.
export function proofFor(reg, id, phrase) {
  const r = reg.rules.find((x) => x.id === id);
  if (!r) return null;
  const marker = `**${id}**`;
  const lines = claudeRules(reg).split('\n');
  const ruleLine = lines.find((line) => line.startsWith(`- ${marker}: `));
  const onCodeLine = lines.some((line) => line.startsWith('- Checked by code at this point (') && line.includes(marker));
  if (!ruleLine && !onCodeLine) {
    throw new Error(`NAMED STOP [RULES_NOT_IN_PUBLIC_COPY] ${id} has no marker in ${DOC_PATH}`);
  }

  let pattern = ruleLine ? `${marker}:` : marker;
  if (phrase !== undefined) {
    if (/["`$\\\r\n]/.test(phrase)) {
      throw new Error('NAMED STOP [RULES_PHRASE_UNQUOTABLE] use words that fit in a double-quoted grep argument');
    }
    if (!phrase.trim() || !ruleLine?.includes(phrase) || !r.rule.includes(phrase)) {
      throw new Error(`NAMED STOP [RULES_PHRASE_NOT_IN_RULE] the phrase does not occur in the rendered text of ${id}`);
    }
    pattern = phrase;
  }

  const first = r.rule.split(/[:.;]/)[0].trim();
  return {
    outcome: phrase === undefined
      ? `The working rule ${id} ("${first}") is in the public rendered rules on main.`
      : `The working rule ${id} includes "${phrase}" in the public rendered rules on main.`,
    check: `curl -fsS ${RAW_MAIN}${DOC_PATH} | grep -Fc -- "${pattern}"`,
    expect: '>=1',
  };
}

const resolve = (where) => (where.startsWith('~/') ? join(homedir(), where.slice(2)) : join(ROOT, where));
const readAll = (p) => {
  const st = statSync(p);
  if (!st.isDirectory()) return readFileSync(p, 'utf8');
  return readdirSync(p).map((f) => { try { return readAll(join(p, f)); } catch { return ''; } }).join('\n');
};

// One result per code enforcement: ok | missing (file there, marker gone) | absent (file not there) | unread.
export function check(reg, { readFn = readAll, existsFn = existsSync } = {}) {
  const out = [];
  const ids = new Set();
  for (const r of reg.rules) {
    if (ids.has(r.id)) out.push({ id: r.id, state: 'missing', why: 'duplicate id' });
    ids.add(r.id);
    if (!reg.checkpoints.some((c) => c.key === r.checkpoint)) out.push({ id: r.id, state: 'missing', why: `unknown checkpoint ${r.checkpoint}` });
    if (!Array.isArray(r.enforce) || !r.enforce.length) out.push({ id: r.id, state: 'missing', why: 'no enforce entry (say model or none)' });
    for (const e of [...(r.enforce || []), ...(r.tests || [])].filter((x) => x.where)) {
      const p = resolve(e.where);
      if (!existsFn(p)) { out.push({ id: r.id, state: e.optional || e.where.startsWith('~/') ? 'absent' : 'missing', why: `${e.where} not found` }); continue; }
      let txt; try { txt = readFn(p); } catch (err) { out.push({ id: r.id, state: 'unread', why: `${e.where}: ${err.message}` }); continue; }
      out.push(txt.includes(e.marker) ? { id: r.id, state: 'ok', where: e.where } : { id: r.id, state: 'missing', why: `${e.where} no longer holds "${e.marker}"` });
    }
  }
  return out;
}

const kindOf = (r) => (r.enforce.some((e) => e.by === 'code') ? 'code' : r.enforce.some((e) => e.by === 'model') ? 'model' : 'none');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function page(reg, results = [], when = new Date().toISOString().slice(0, 10), harvest = null) {
  const byId = (id) => results.filter((x) => x.id === id);
  const counts = { code: 0, model: 0, none: 0 };
  reg.rules.forEach((r) => counts[kindOf(r)]++);
  const badge = { code: '✅ code', model: '🧠 a model judges', none: '⚠️ nothing yet' };
  const sections = reg.checkpoints.map((c) => {
    const rows = reg.rules.filter((r) => r.checkpoint === c.key);
    if (!rows.length) return '';
    return `<h2>${esc(c.label)}</h2><p class="gate">Gate: ${esc(c.gate)}</p><table><thead><tr><th>Rule</th><th>Enforced by</th><th>Where</th><th>Check</th></tr></thead><tbody>${rows.map((r) => {
      const res = byId(r.id); const bad = res.filter((x) => x.state === 'missing');
      const where = r.enforce.filter((e) => e.where).map((e) => `${esc(e.where)} <code>${esc(e.marker)}</code>`).join('<br>') || '—';
      const st = !res.length ? (kindOf(r) === 'code' ? 'not read' : '—') : bad.length ? `❌ ${esc(bad.map((b) => b.why).join('; '))}` : res.some((x) => x.state === 'ok') ? '✅ found' : 'not on this machine';
      return `<tr><td><b>${esc(r.id)}</b><br>${esc(r.rule)}${r.words ? `<br><i>“${esc(r.words)}”</i>` : ''}</td><td>${badge[kindOf(r)]}</td><td class="w">${where}</td><td>${st}</td></tr>`;
    }).join('')}</tbody></table>`;
  }).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Working rules: bird's-eye view</title>
<style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;margin:0;padding:24px;color:#1d1d1f;background:#fafaf8;max-width:1100px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 2px}.gate{color:#666;margin:0 0 8px;font-size:13px}table{border-collapse:collapse;width:100%;background:#fff}th,td{border-bottom:1px solid #e6e6e2;padding:8px;text-align:left;vertical-align:top}th{font-size:12px;color:#666;font-weight:600}td.w{font-size:12px;color:#555;word-break:break-word}code{font-size:11px;background:#f1f1ee;padding:1px 4px;border-radius:3px}.sum{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}.sum div{background:#fff;border:1px solid #e6e6e2;border-radius:8px;padding:10px 14px}.sum b{font-size:20px;display:block}@media(max-width:640px){body{padding:12px}td.w{display:none}th:nth-child(3){display:none}}</style></head><body>
<h1>Working rules: bird's-eye view</h1><p>One list (boss-os <code>src/shared/boss/rules.json</code>). CLAUDE.md is generated from it. Checked ${esc(when)}.</p>
<div class="sum"><div><b>${reg.rules.length}</b>rules</div><div><b>${counts.code}</b>checked by code</div><div><b>${counts.model}</b>judged by a model</div><div><b>${counts.none}</b>not enforced</div><div><b>${results.filter((x) => x.state === 'missing').length}</b>broken links to code</div></div>
${sections}${homesHtml(reg, harvest)}</body></html>`;
}

function homesHtml(reg, harvest) {
  if (!reg.homes) return '';
  const rows = [['Skills (craft rules)', reg.homes.skills, 'skill'], ['Repos (their own rules)', reg.homes.repos, 'repo'], ['Why each rule exists', reg.homes.history, 'rules-history']];
  const n = (k, f) => (harvest ? harvest.filter((x) => x.kind === k && f(x)).length : '—');
  return `<h2>Where the other rules live</h2><p class="gate">${esc(reg.homes.about)}</p><table><thead><tr><th>Home</th><th>Where</th><th>Rule lines</th><th>Copies of a working rule (should point here instead)</th></tr></thead><tbody>${rows.map(([a, b, k]) => `<tr><td><b>${esc(a)}</b></td><td class="w">${esc(b)}</td><td>${n(k, () => true)}</td><td>${n(k, (x) => x.covered)}</td></tr>`).join('')}</tbody></table>`;
}

export const HEAD = `# Working rules for this machine

GENERATED from boss-os \`src/shared/boss/rules.json\` by \`npm run rules:render\` (her yes 6 Dec 2026: one list of rules; never edit this file by hand, edit the registry). Facts live in the business map and the brains; why each rule exists is in \`~/.claude/rules-history.md\`; craft lives in the skills. **A rule here is a reminder; a check in code is the rule**: rules marked as checked by code are explained by their gate when it fires, and I never argue past a refusal.
`;

export function claudeRules(reg) {
  const lines = [HEAD];
  for (const c of reg.checkpoints) {
    const rows = reg.rules.filter((r) => r.checkpoint === c.key);
    if (!rows.length) continue;
    lines.push(`## ${c.label}`);
    const full = (x) => kindOf(x) !== 'code' || x.enforce.some((e) => e.by === 'model');
    for (const r of rows.filter(full)) lines.push(`- **${r.id}**: ${r.rule}${kindOf(r) === 'code' ? ' (code)' : ''}`);
    const coded = rows.filter((x) => !full(x));
    if (coded.length) lines.push(`- Checked by code at this point (${c.gate}): ${coded.map((r) => `**${r.id}**`).join(', ')}.`);
    lines.push('');
  }
  return lines.join('\n');
}

function selfTest() {
  let fail = 0; const ok = (c, n) => { if (!c) { fail++; console.log('FAIL ' + n); } };
  const reg = { checkpoints: [{ key: 'brief', label: 'Brief', gate: 'g' }], rules: [
    { id: 'a', checkpoint: 'brief', rule: 'x', enforce: [{ by: 'code', where: 'f.mjs', marker: 'MARK' }] },
    { id: 'b', checkpoint: 'brief', rule: 'y', enforce: [{ by: 'model' }] }] };
  const fsOk = { existsFn: () => true, readFn: () => 'has MARK here' };
  ok(check(reg, fsOk).every((x) => x.state === 'ok'), 'a marker present is ok');
  ok(check(reg, { existsFn: () => true, readFn: () => 'gone' }).some((x) => x.state === 'missing'), 'a marker removed from the code is caught');
  ok(check(reg, { existsFn: () => false, readFn: () => '' }).some((x) => x.state === 'missing'), 'a repo file gone is caught');
  ok(check({ ...reg, rules: [...reg.rules, { ...reg.rules[1] }] }, fsOk).some((x) => x.why === 'duplicate id'), 'a duplicate id is caught');
  ok(check({ ...reg, rules: [{ id: 'c', checkpoint: 'nope', rule: 'z', enforce: [{ by: 'none' }] }] }, fsOk).some((x) => /unknown checkpoint/.test(x.why || '')), 'an unknown checkpoint is caught');
  ok(check({ ...reg, rules: [{ id: 'd', checkpoint: 'brief', rule: 'z', enforce: [] }] }, fsOk).some((x) => /no enforce/.test(x.why || '')), 'a rule with no enforce entry is caught');
  ok(/Checked by code[^\n]*\*\*a\*\*/.test(claudeRules(reg)) && /\*\*b\*\*: y/.test(claudeRules(reg)), 'CLAUDE.md names code rules in one line and writes judged rules in full');
  ok(page(reg, check(reg, fsOk)).includes('✅ found'), 'the page shows a found marker');
  const real = load();
  ok(real.rules.length >= 30, 'the real registry holds the rules');
  const pf = proofFor(real, real.rules[0].id);
  ok(pf && pf.check.includes(DOC_PATH), 'a known rule\'s live check reads the public rendered copy');
  ok(pf && !/CLAUDE\.md/.test(pf.check), 'a live check never reads a CLAUDE.md');
  ok(proofFor(real, 'no-such-rule-id') === null, 'an unknown rule id has no check');
  const rendered = claudeRules(real);
  for (const rule of real.rules) {
    const pattern = proofFor(real, rule.id).check.match(/grep -Fc -- "(.+)"$/)?.[1];
    ok(pattern && rendered.includes(pattern), `${rule.id}: generated check matches the public copy`);
  }
  ok(proofFor(reg, 'b', 'y').check.endsWith('"y"'), 'a phrase check counts the new words');
  for (const [phrase, stop] of [['x', 'RULES_PHRASE_NOT_IN_RULE'], ['"y"', 'RULES_PHRASE_UNQUOTABLE']]) {
    let error;
    try { proofFor(reg, 'b', phrase); } catch (err) { error = err.message; }
    ok(error?.includes(stop), `a rejected phrase reports ${stop}`);
  }
  let missingCopy;
  try { proofFor({ checkpoints: [], rules: [reg.rules[1]] }, 'b'); } catch (err) { missingCopy = err.message; }
  ok(missingCopy?.includes('RULES_NOT_IN_PUBLIC_COPY'), 'a rule omitted from the rendered copy reports RULES_NOT_IN_PUBLIC_COPY');
  console.log(fail ? `SELF-TEST FAILED (${fail})` : 'SELF-TEST OK'); process.exit(fail ? 1 : 0);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
const [cmd, out] = isMain ? process.argv.slice(2) : [];
if (!isMain) { /* imported */ }
else if (cmd === '--self-test') selfTest();
else if (cmd === 'check' || cmd === 'page') {
  const reg = load(); const res = check(reg);
  const miss = res.filter((x) => x.state === 'missing'); const okN = res.filter((x) => x.state === 'ok').length;
  if (cmd === 'page') { let hv = null; try { hv = JSON.parse(readFileSync(join(homedir(), '.boss-os', 'rules', 'harvest.json'), 'utf8')); } catch { hv = null; } write(out, page(reg, res, undefined, hv)); console.log(`page: ${out}`); }
  for (const m of miss) console.log(`MISSING ${m.id}: ${m.why}`);
  const absent = res.filter((x) => x.state === 'absent').length;
  console.log(`rules: ${reg.rules.length} · code links ok ${okN} · missing ${miss.length} · not on this machine ${absent}`);
  if (!okN) { console.log('NAMED STOP [RULES_NOTHING_CHECKED] no code link could be read'); process.exit(3); }
  if (cmd === 'check') process.exit(miss.length ? 1 : 0);
} else if (cmd === 'claude') { write(out, claudeRules(load())); console.log(`claude rules: ${out}`); }
else if (cmd === 'proof') {
  const [flag, phrase, ...extra] = process.argv.slice(4);
  if (flag !== undefined && (flag !== '--phrase' || phrase === undefined || extra.length)) {
    console.error('usage: rules.mjs proof <rule id> [--phrase "<words>"]');
    process.exit(1);
  }
  const reg = load();
  let pf;
  try {
    pf = proofFor(reg, out, phrase);
  } catch (err) {
    if (!err.message.startsWith('NAMED STOP ')) throw err;
    console.error(err.message);
    process.exit(1);
  }
  if (!pf) { console.log(`NAMED STOP [RULES_NO_SUCH_RULE] ${out ?? '(no id)'} is not in src/shared/boss/rules.json`); process.exit(1); }
  console.log(`Outcome: ${pf.outcome}`);
  console.log(`Check: ${pf.check} (expect ${pf.expect})`);
  console.log(`Note: reads ${DOC_PATH} on main, written by npm run rules:doc; never ~/.claude/CLAUDE.md, which is not on GitHub.`);
} else { console.error('usage: rules.mjs check | page <out.html> | claude <out.md> | proof <rule id> [--phrase "<words>"] | --self-test'); process.exit(64); }
