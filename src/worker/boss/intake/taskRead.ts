import type { Env } from "../env";
import { logEvent } from "../lib/log";
import { riskAllows, DEFAULT_MODEL_ACCESS } from "../../../shared/boss/governance";
import { classify, type Classification } from "./classify";
import { firstRead, type Brief, type FirstRead } from "./firstRead";

/**
 * THE FIRST READ READS EVERY DOOR, NOT MAIL ONLY (4 Dec 2026, her ask: "this needs to happen asap in boss os too").
 *
 * Before, only her email got a model's reading of what the work is (`firstRead`); Team → New task, the API, a duty's
 * run, Simone's work list, a backend dispatch and the rest were sorted by the keyword table in `classify.ts` alone.
 * Now every door that creates a task calls `classifyAtDoor`: the same free ladder (`firstRead`, Gemini's free rows then
 * Workers AI under its cap, never a seat or a paid API) reads the kind, the risk and whether the work goes outside.
 *
 *   · THE READ DECIDES THE KIND; it only ever TIGHTENS the rest. A declared kind (a tag, a template, a door's own
 *     code) still wins: that is structure. The read raises risk, never lowers it; makes work external, never internal.
 *   · NO MODEL ANSWERED → THE KEYWORD TABLE, LOGGED. The task is still created (a read never blocks a door); the
 *     `task_first_read` event says `by: "KEYWORD"` and why (each rung's failure, or the named stop at the cap).
 *   · THE VERDICT IS ON THE TASK: `input.first_read` = { by, reader, kind, risk, audience, why }, so a person or a check
 *     can see which reading set the row.
 */

/** Every door that creates a task. A new door is added here, and `tests/boss/firstReadEveryDoor.test.ts` pins it. */
export const TASK_DOORS = [
  "admit", // admitTask: Team → New task, POST /api/boss/tasks, her mail, duties, Simone commands, research, alarms…
  "simone", // fileSimoneMessage: Simone's work list (her page, Tell Simone, mail to Simone, the daily list)
  "backend_dispatch", // POST /api/boss/backends/:id/dispatch
  "runtime", // openRuntimeTask: a runtime job's own task
  "comment_watch", // the comment digest's task and each viewer-noticed fix
  "grid", // the grid's dispatch to the CI sweep
] as const;
export type TaskDoor = (typeof TASK_DOORS)[number];

export interface DoorRead {
  by: "FIRST_READ" | "KEYWORD";
  reader: string | null;
  /** What the model read (null when no model answered). */
  kind: string | null;
  risk: string | null;
  audience: "internal" | "external" | null;
  /** Why the keyword table decided: each rung's failure or the named stop. Null when a model read it. */
  why: string | null;
}

export interface DoorVerdict {
  classification: Classification;
  brief: Brief | null;
  read: DoorRead;
}

/**
 * Apply a read to a classification, tighten-only. `declaredKind` (structure) keeps the kind; otherwise the read's kind
 * decides, taking what that kind makes stricter (risk, her own hands) and nothing it would loosen. Pure.
 */
export function applyRead(base: Classification, brief: Brief | null, opts: { declaredKind: string | null; rerun: (kind: string) => Classification }): Classification {
  if (!brief) return base;
  let c = base;
  if (brief.kind && !opts.declaredKind && brief.kind !== c.intakeKind) {
    const byRead = opts.rerun(brief.kind);
    c = {
      ...c,
      intakeKind: brief.kind,
      risk: riskAllows(c.risk, byRead.risk) ? c.risk : byRead.risk,
      executionAssignment: byRead.executionAssignment === "USER_ONLY" ? "USER_ONLY" : c.executionAssignment,
      reason: `${c.reason} Kind read by the first read: ${brief.kind}.`,
    };
  }
  return tightenByRead(c, brief);
}

/** The read's audience and risk, tighten-only; safe to apply again after any later re-classification. Pure. */
export function tightenByRead(c: Classification, brief: Brief | null): Classification {
  if (!brief) return c;
  let out = c;
  if (brief.outside && out.audience === "internal") out = { ...out, audience: "external", matched: [...out.matched, "first_read_outside"] };
  if (brief.risk && !riskAllows(out.risk, brief.risk)) out = { ...out, risk: brief.risk, matched: [...out.matched, "first_read_risk"] };
  return out;
}

export type ClassifyInput = Parameters<typeof classify>[0];

/** A door's own fixed row, as a classification the read may only tighten. Pure. */
export function declaredRow(r: { kind: string; assignment: Classification["executionAssignment"]; risk: Classification["risk"]; sensitivity: Classification["sensitivity"]; audience?: Classification["audience"]; reason: string }): Classification {
  return {
    intakeKind: r.kind as Classification["intakeKind"], risk: r.risk, sensitivity: r.sensitivity, modelAccess: DEFAULT_MODEL_ACCESS,
    audience: r.audience ?? "internal", executionAssignment: r.assignment, reason: r.reason, matched: ["declared_by_door"],
  };
}

/**
 * Read a new task at its door and classify it. Never throws for a model failure: every lane down is the keyword table,
 * logged with why. `brief` given (her mail's own read, one per email) is used as is, never read twice; `declared` is a
 * door's own fixed classification, which the read may only tighten.
 */
export async function classifyAtDoor(
  env: Env,
  door: TaskDoor,
  input: ClassifyInput,
  opts: { brief?: Brief | null; declared?: Classification; now?: number; entityId?: string | null } = {},
): Promise<DoorVerdict> {
  const words = [input.title, input.prompt ?? ""].join("\n").trim();
  let first: FirstRead;
  if (opts.brief !== undefined) {
    first = { brief: opts.brief, reader: opts.brief ? "the email's first read" : null, tried: opts.brief ? [] : ["the email's own first read found nothing (its boss_mail_first_read event says why)"], stop: null };
  } else {
    try {
      first = await firstRead(env, { subject: input.title, words, now: opts.now, door });
    } catch (err) {
      first = { brief: null, reader: null, tried: [`first read threw: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`], stop: null };
    }
  }
  const base = opts.declared ?? classify(input);
  // A declared risk or audience is the caller's word (classify's explicit_risk / explicit_audience): the read never overrides it.
  const declaredRisk = base.matched.includes("explicit_risk");
  const declaredAudience = base.matched.includes("explicit_audience");
  const usable = first.brief ? { ...first.brief, ...(declaredRisk ? { risk: null } : {}), ...(declaredAudience ? { outside: null } : {}) } : null;
  const declaredKind = opts.declared ? opts.declared.intakeKind : (input.intakeKind && base.matched.includes("explicit_kind") ? input.intakeKind : null);
  const classification = applyRead(base, usable, {
    declaredKind,
    rerun: (kind) => classify({ ...input, intakeKind: kind, audience: base.audience }),
  });
  const brief = first.brief;
  const read: DoorRead = brief
    ? { by: "FIRST_READ", reader: first.reader, kind: brief.kind ?? null, risk: brief.risk ?? null, audience: brief.outside ? "external" : "internal", why: null }
    : {
        by: "KEYWORD", reader: null, kind: null, risk: null, audience: null,
        why: (first.stop ? [first.stop] : []).concat(first.tried).join("; ").slice(0, 600) || (words ? "no Claude lane is set up to read it" : "no words to read"),
      };
  await logEvent(env.DB, {
    level: brief ? "info" : "warn", scope: "intake", event: "task_first_read", lane: "ops", entityId: opts.entityId ?? undefined,
    detail: {
      door, by: read.by, reader: read.reader, why: read.why, tried: first.tried.slice(0, 20),
      read: brief ? { kind: read.kind, risk: read.risk, audience: read.audience } : null,
      decided: { kind: classification.intakeKind, risk: classification.risk, audience: classification.audience },
    },
  }).catch(() => undefined);
  return { classification, brief: usable, read };
}
