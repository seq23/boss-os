/**
 * HER ACCOUNTS (her yes 5 Dec 2026: "the goal is to consolidate accounts so we dont have to keep up with so
 * many"). accountsPlan.json is the one copy Boss OS renders (Team > Noelle, Her accounts); the ruling itself
 * is the dated line in the personal and spry brains (Settled decisions). This module holds the two together:
 * every row's `cites` must stand word for word in that line, and every @handle the line names must be on the
 * plan (her own handle aside, counted, never written: the repo is public).
 *
 * Rule 0: a brain that cannot be read, or that has no plan line, is UNREAD or DRIFT, never PASS.
 */
import PLAN from "./accountsPlan.json" with { type: "json" };

export const ACCOUNTS_PLAN = PLAN;

const norm = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const HANDLE_RE = /@[A-Za-z0-9_.]*[A-Za-z0-9_]/g;

/** Every phrase the plan cites from the brain line. */
export function planCites(plan = PLAN) {
  return [...plan.active.flatMap((r) => r.cites), ...plan.quiet.cites, ...plan.notOnSocial.cites, ...plan.rules.cites];
}

/** The plan's dated line in a brain's markdown, or null. */
export function planLine(md, plan = PLAN) {
  if (!md) return null;
  const hits = String(md).split("\n").filter((l) => l.startsWith(`- ${plan.decided}`) && l.includes(plan.planKey));
  return hits.length === 1 ? hits[0] : null;
}

/** Problems between the plan and one brain line ([] when they agree). */
export function lineProblems(line, plan = PLAN) {
  const out = [];
  const l = norm(line);
  for (const c of planCites(plan)) if (!l.includes(norm(c))) out.push(`not in the brain line: "${c}"`);
  const inLine = new Set(l.match(HANDLE_RE) ?? []);
  const onPlan = new Set(plan.handles);
  for (const h of onPlan) if (!inLine.has(h)) out.push(`handle on the plan but not in the brain line: ${h}`);
  const extra = [...inLine].filter((h) => !onPlan.has(h));
  if (extra.length !== plan.personalHandles) out.push(`the brain line names ${extra.length} handle(s) not on the plan; the plan expects ${plan.personalHandles} (her own)`);
  if (!l.includes(plan.fullPlan)) out.push(`the brain line does not link the full plan (${plan.fullPlan})`);
  return out;
}

/** PASS, DRIFT or UNREAD across the plan's brains. readBrain(slug) returns markdown or null. */
export function checkAccountsPlan(readBrain, plan = PLAN) {
  const lines = [];
  let read = 0, drift = false;
  for (const slug of plan.brains) {
    const md = readBrain(slug);
    if (md == null) { lines.push(`${slug}: not read`); continue; }
    read += 1;
    const line = planLine(md, plan);
    if (!line) { drift = true; lines.push(`${slug}: no single ${plan.decided} line with ${plan.planKey}`); continue; }
    for (const p of lineProblems(line, plan)) { drift = true; lines.push(`${slug}: ${p}`); }
  }
  const verdict = read < plan.brains.length ? "UNREAD" : drift ? "DRIFT" : "PASS";
  return { verdict, read, lines, rows: plan.active.length };
}
