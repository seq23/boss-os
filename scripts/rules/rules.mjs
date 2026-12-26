#!/usr/bin/env node
// The working-rules registry (src/shared/boss/rules.json): check it against the code, render the
// bird's-eye page and the generated part of ~/.claude/CLAUDE.md. Her yes 6 Dec 2026 ("yes. i want u to do
// phase 1 2 and 3"): one list; every copy is generated from it.
//   node scripts/rules/rules.mjs check            every code marker found where it says; exit 1 on a miss,
//                                                 3 when nothing could be read (never a PASS on nothing)
//   node scripts/rules/rules.mjs page  <out.html> the bird's-eye page
//   node scripts/rules/rules.mjs claude <out.md>  the rules part of CLAUDE.md (also the committed public copy,
//                                                 docs/WORKING_RULES.md, through npm run rules:doc)
//   node scripts/rules/rules.mjs local  <out.md>  CLAUDE.md as sessions load it: each rule's `short` line
//   node scripts/rules/rules.mjs detail <SKILL.md> the full wording of every shortened rule, as a skill
//   node scripts/rules/rules.mjs proof <rule id> [phrase…] [--verify] [--post owner/repo#n]
//   node scripts/rules/rules.mjs --self-test
// ~/.claude/CLAUDE.md is this machine's copy and is never a live-check target.
// #820 and #837 read the repo's hand-written CLAUDE.md on 11 Dec 2026. #871 added the public rendered copy
// on 12 Dec. Read markers from that rendering and use the new words when proving a rewording.
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { commentOnPr } from '../lib/pr-comment.mjs';
import { isProofPr, verdictLine } from '../../src/shared/boss/openLoops/openLoops.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REGISTRY = join(ROOT, 'src', 'shared', 'boss', 'rules.json');
export const load = (p = REGISTRY) => JSON.parse(readFileSync(p, 'utf8'));
export const DOC_PATH = 'docs/WORKING_RULES.md';
export const RAW_MAIN = 'https://raw.githubusercontent.com/seq23/boss-os/main/';
const MAIN_COMMIT = 'https://api.github.com/repos/seq23/boss-os/commits/main';
const PROOF_USAGE = 'proof <rule id> [phrase…] [--verify] [--post owner/repo#n]';
const write = (out, text) => { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); };

// Where a rule's own line starts in the rendered copy. The generated check and the pinned read both count only there.
const ownLine = (id) => `- **${id}**: `;
const quoted = (s) => `"${s.replace(/[\\$`]/g, '\\$&')}"`;

// The live check for a landed rule: public, no shell, no sign-in. null when the id is not in the registry.
function proofPatterns(reg, id, phrases) {
  const r = reg.rules.find((x) => x.id === id);
  if (!r) return null;
  const marker = `**${id}**`;
  const lines = claudeRules(reg).split('\n');
  const ruleLine = lines.find((line) => line.startsWith(ownLine(id)));
  if (!ruleLine) {
    throw new Error(`NAMED STOP [RULES_NOT_IN_PUBLIC_COPY] ${id} has no marker in ${DOC_PATH}`);
  }
  for (const phrase of phrases) {
    if (!phrase.trim() || /["\r\n\0]/.test(phrase) || !r.rule.includes(phrase) || !ruleLine.includes(phrase)) {
      throw new Error(`NAMED STOP [RULES_PHRASE_NOT_IN_RULE] use a nonempty, single-line phrase without double quotes from the rendered text of ${id}`);
    }
  }
  return phrases.length ? phrases : [`${marker}:`];
}

export function proofFor(reg, id, phrases = []) {
  const patterns = proofPatterns(reg, id, phrases);
  if (!patterns) return null;
  const subject = phrases.length ? `The working rule ${id} includes ${phrases.map((p) => JSON.stringify(p)).join(' and ')}` : `The working rule ${id} appears`;
  return {
    outcome: `${subject} in the public rendered rules on main.`,
    checks: patterns.map((pattern) => ({
      check: `curl -fsS ${RAW_MAIN}${DOC_PATH} | grep -F -- ${quoted(ownLine(id))} | grep -Fc -- ${quoted(pattern)}`,
      expect: '>=1',
    })),
  };
}

// Resolve main first, then read the document once at that immutable SHA.
export async function verifyProof(reg, id, phrases = [], fetchImpl = fetch) {
  const patterns = proofPatterns(reg, id, phrases);
  if (!patterns) throw new Error(`NAMED STOP [RULES_NO_SUCH_RULE] ${id} is not in the registry`);
  const read = async (url) => {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status} reading ${url}`);
    return response;
  };
  let sha;
  try {
    const commit = await (await read(MAIN_COMMIT)).json();
    if (!/^[a-f0-9]{40}$/.test(commit.sha)) throw new Error('GitHub did not return a valid main SHA');
    sha = commit.sha;
    const lines = (await (await read(RAW_MAIN.replace('/main/', `/${sha}/`) + DOC_PATH)).text()).split('\n');
    // Only the selected rule's own line counts: the same words under another rule prove nothing.
    const own = lines.filter((line) => line.startsWith(ownLine(id)));
    const counts = patterns.map((pattern) => own.filter((line) => line.includes(pattern)).length);
    const seen = counts.map((count, i) => `${JSON.stringify(patterns[i])} = ${count}`).join(', ');
    const passed = counts.every((count) => count >= 1);
    return { code: passed ? 0 : 1, line: verdictLine(passed ? 'PASS' : 'FAIL', `${seen} on main at ${sha}`) };
  } catch (err) {
    return { code: 2, line: verdictLine('COULDNT-CHECK', `${err.message} (main SHA ${sha ?? 'unavailable'})`) };
  }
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

// A code link marked `warns` is real code that only warns (land --owner turns most PR-body stops into warnings), so it
// never makes a rule "checked by code" (17 Dec 2026: four merge rules were shown as checked while they only warned).
const hardCode = (r) => r.enforce.some((e) => e.by === 'code' && !e.warns);
const softCode = (r) => r.enforce.some((e) => e.by === 'code' && e.warns);
const kindOf = (r) => (hardCode(r) ? 'code' : softCode(r) ? 'warn' : r.enforce.some((e) => e.by === 'model') ? 'model' : 'none');
// The tag a rendered rule carries: (code) only when code alone holds the whole rule.
export function tagOf(r) {
  if (hardCode(r)) return r.enforce.some((e) => e.by === 'model') || softCode(r) ? ' (code in part)' : ' (code)';
  return softCode(r) ? ' (code warns only)' : '';
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function page(reg, results = [], when = new Date().toISOString().slice(0, 10), harvest = null) {
  const byId = (id) => results.filter((x) => x.id === id);
  const counts = { code: 0, warn: 0, model: 0, none: 0 };
  reg.rules.forEach((r) => counts[kindOf(r)]++);
  const badge = { code: '✅ code', warn: '🟡 code warns only', model: '🧠 a model judges', none: '⚠️ nothing yet' };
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
<div class="sum"><div><b>${reg.rules.length}</b>rules</div><div><b>${counts.code}</b>checked by code</div><div><b>${counts.warn}</b>code that only warns</div><div><b>${counts.model}</b>judged by a model</div><div><b>${counts.none}</b>not enforced</div><div><b>${results.filter((x) => x.state === 'missing').length}</b>broken links to code</div></div>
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

export const BRIEF_HEAD = `# Working rules

GENERATED from boss-os \`src/shared/boss/rules.json\` (\`npm run rules:render\`); edit the registry, never this file. Facts: business map and brains; craft: skills. A rule here is a reminder, a check in code is the rule: never argue past a gate's refusal. These are short lines: where one leaves room for doubt, read the full rule in the rules-detail skill first.
`;

export function detailSkill(reg) {
  const rows = reg.rules.filter((r) => r.short);
  return [
    '---', 'name: rules-detail',
    'description: Full wording and how-to of the working rules that CLAUDE.md lists in short form. Read the entry for a rule before acting on a case its short line does not settle.',
    '---', '', '# Working rules in full', '',
    'GENERATED from boss-os `src/shared/boss/rules.json` by `npm run rules:render`; edit the registry, never this file.', '',
    ...rows.flatMap((r) => [`## ${r.id}`, r.rule, '']),
  ].join('\n');
}

export function claudeRules(reg, { brief = false } = {}) {
  const lines = [brief ? BRIEF_HEAD : HEAD];
  for (const c of reg.checkpoints) {
    const rows = reg.rules.filter((r) => r.checkpoint === c.key);
    if (!rows.length) continue;
    lines.push(`## ${c.label}`);
    // Every rule is written out, code-only ones included (17 Dec 2026: 15 code-only rules were a bare name here and
    // in no file a session loads, "Never move anything from Boss OS into West Peek OS" among them).
    if (!brief && rows.some((x) => kindOf(x) === 'code')) lines.push(`Gate here: ${c.gate}.`, '');
    for (const r of rows) lines.push(`- **${r.id}**: ${(brief && r.short) || r.rule}${tagOf(r)}`);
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
  ok(/\*\*a\*\*: x \(code\)/.test(claudeRules(reg)) && /\*\*b\*\*: y$/m.test(claudeRules(reg)), 'CLAUDE.md writes every rule in full, code rules tagged (code)');
  const warnOnly = { ...reg, rules: [{ id: 'w', checkpoint: 'brief', rule: 'v', enforce: [{ by: 'code', where: 'f.mjs', marker: 'MARK', warns: 'land --owner' }] }] };
  ok(/\*\*w\*\*: v \(code warns only\)/.test(claudeRules(warnOnly)) && page(warnOnly).includes('code warns only'), 'a code link that only warns is never shown as checked by code');
  ok(page(reg, check(reg, fsOk)).includes('✅ found'), 'the page shows a found marker');
  const real = load();
  ok(real.rules.length >= 30, 'the real registry holds the rules');
  const pf = proofFor(real, real.rules[0].id);
  ok(pf && pf.checks[0].check.includes(DOC_PATH), 'a known rule\'s live check reads the public rendered copy');
  ok(pf && !/CLAUDE\.md/.test(pf.checks[0].check), 'a live check never reads a CLAUDE.md');
  ok(proofFor(real, 'no-such-rule-id') === null, 'an unknown rule id has no check');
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
else if (cmd === 'local') { write(out, claudeRules(load(), { brief: true })); console.log(`claude rules (short): ${out}`); }
else if (cmd === 'detail') { write(out, detailSkill(load())); console.log(`rules detail skill: ${out}`); }
else if (cmd === 'proof') {
  try {
    const args = process.argv.slice(4);
    // Keep the explicit --phrase form compatible with literals that begin with a dash.
    for (let i = 0; i < args.length && args[i] !== '--'; i++) {
      if (args[i] === '--phrase' && i + 1 < args.length) args.splice(i, 2, `--phrase=${args[i + 1]}`);
    }
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { verify: { type: 'boolean' }, post: { type: 'string' }, phrase: { type: 'string', multiple: true } },
    });
    const { verify, post, phrase = [] } = values;
    if (post !== undefined && (!verify || !isProofPr(post))) throw new Error('--post requires --verify and an owner/repo#n target');
    const phrases = [...positionals, ...phrase];
    const reg = load();
    const proof = proofFor(reg, out, phrases);
    if (!proof) throw new Error(`NAMED STOP [RULES_NO_SUCH_RULE] ${out ?? '(no id)'} is not in src/shared/boss/rules.json`);
    if (verify) {
      const { code, line } = await verifyProof(reg, out, phrases);
      console.log(line);
      process.exitCode = code;
      if (post) {
        const auth = spawnSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8' });
        const owner = post.split('/')[0];
        if (auth.status !== 0 || auth.stdout.trim() !== owner) {
          throw new Error(`NAMED STOP [RULES_VERDICT_NOT_POSTED] GitHub CLI must be authenticated as ${owner}`);
        }
        const error = commentOnPr(post, line, undefined, (url) => console.log(url));
        if (error) throw new Error(`NAMED STOP [RULES_VERDICT_NOT_POSTED] ${error}`);
      }
    } else {
      console.log(`Outcome: ${proof.outcome}`);
      for (const { check, expect } of proof.checks) console.log(`Check: ${check} (expect ${expect})`);
      console.log(`Note: reads ${DOC_PATH} on main, written by npm run rules:doc.`);
    }
  } catch (err) {
    console.error(err.message.startsWith('NAMED STOP ') ? err.message : `usage: rules.mjs ${PROOF_USAGE}\n${err.message}`);
    process.exitCode = err.message.startsWith('NAMED STOP [RULES_VERDICT_NOT_POSTED]') ? 2 : 1;
  }
} else { console.error(`usage: rules.mjs check | page <out.html> | claude <out.md> | local <out.md> | detail <SKILL.md> | ${PROOF_USAGE} | --self-test`); process.exit(64); }
