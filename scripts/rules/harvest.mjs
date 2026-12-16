#!/usr/bin/env node
// Pull every rule-shaped line out of every place rules are written, so the registry is complete.
// Sources: ~/.claude/CLAUDE.md, ~/.claude/rules-history.md headings, ~/.claude/skills/*/SKILL.md, memory notes,
// every ~/GitHub/*/CLAUDE.md and AGENTS.md. A rule-shaped line: an imperative bullet (never/always/must/only/no/
// every/each/do not) or one carrying her dated words. Writes ~/.boss-os/rules/harvest.json; prints counts.
// Coverage: a line counts as covered when it shares 3+ significant words with a registry rule.
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H = homedir();
const REG = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'shared', 'boss', 'rules.json'), 'utf8'));
const sources = [];
const add = (kind, p) => existsSync(p) && sources.push({ kind, p });
add('claude-md', join(H, '.claude', 'CLAUDE.md'));
add('rules-history', join(H, '.claude', 'rules-history.md'));
// the hand-written CLAUDE.md files the registry replaced: a rule that lived only there must not vanish
const RD = join(H, '.boss-os', 'rules');
if (existsSync(RD)) for (const f of readdirSync(RD)) if (f.startsWith('CLAUDE.md.before')) add('claude-md-before', join(RD, f));
for (const d of readdirSync(join(H, '.claude', 'skills'))) add('skill', join(H, '.claude', 'skills', d, 'SKILL.md'));
const mem = join(H, '.claude', 'projects', '-Users-sequoiataylor', 'memory');
for (const f of readdirSync(mem)) if (f.endsWith('.md') && f !== 'MEMORY.md') add('memory', join(mem, f));
for (const d of readdirSync(join(H, 'GitHub'))) for (const f of ['CLAUDE.md', 'AGENTS.md', 'docs/boss/FEATURE_RULES.md']) if (!d.startsWith('.') && !d.startsWith('_')) add('repo', join(H, 'GitHub', d, f));
const RULEY = /\b(never|always|must|only|do not|don't|no \w+ (?:is|are|goes)|every|each)\b/i;
const HERS = /\b(her (?:words|ruling|yes|ask)|owner,? \d{1,2} \w{3}|\d{1,2} (?:Oct|Nov|Dec) 2026)\b/;
const STOP = new Set('the a an and or of to in on for is are be it its this that with as at by from never always must only every each not no her she i we you our my your what when then than into any all one per'.split(' '));
const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)));
const regWords = REG.rules.map((r) => ({ id: r.id, w: words(r.rule + ' ' + (r.words || '')) }));
const out = [];
for (const s of sources) {
  const lines = readFileSync(s.p, 'utf8').split('\n');
  lines.forEach((raw, i) => {
    const l = raw.trim();
    const isHead = s.kind === 'rules-history' ? /^#{2,3} /.test(l) : /^([-*]|\d+\.)\s+/.test(l) && (RULEY.test(l) || HERS.test(l));
    if (!isHead || l.length < 25) return;
    const w = words(l);
    let best = null, bestN = 0;
    for (const r of regWords) { let n = 0; for (const x of w) if (r.w.has(x)) n++; if (n > bestN) { bestN = n; best = r.id; } }
    out.push({ kind: s.kind, file: s.p.replace(H, '~'), line: i + 1, text: l.slice(0, 220), covered: bestN >= 3 ? best : null });
  });
}
mkdirSync(join(H, '.boss-os', 'rules'), { recursive: true });
writeFileSync(join(H, '.boss-os', 'rules', 'harvest.json'), JSON.stringify(out, null, 1));
const by = {}; for (const o of out) { by[o.kind] ??= { lines: 0, covered: 0, files: new Set() }; by[o.kind].lines++; if (o.covered) by[o.kind].covered++; by[o.kind].files.add(o.file); }
console.log(`sources read: ${sources.length}`);
for (const [k, v] of Object.entries(by)) console.log(`${k}: ${v.files.size} files, ${v.lines} rule lines, ${v.covered} match a registry rule, ${v.lines - v.covered} do not`);
if (!out.length) { console.log('NAMED STOP [HARVEST_NOTHING_READ]'); process.exit(3); }
