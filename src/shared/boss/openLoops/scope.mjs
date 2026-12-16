/**
 * WHAT EARNS AN OPEN LOOPS ROW (her ask 11 Dec 2026: "maybe u need to add an overhaul to your openloops task about
 * figuring out wtf goes in a as arow"; 244 open rows, 189 of them Claude's, had made it a to-do dump).
 *
 * A row is ONLY: her decision; money; her own accounts or sign-ins; a wait on someone else with the trigger named;
 * a long fix or multi-file build. NOT a row: a ruling (it goes in src/shared/boss/rules.json), work that can be done
 * the same day, a duplicate, anything already done.
 *
 * A model reads each row's MEANING (never a keyword list): the add path (routes/openLoops.ts, `readLoopScope`) asks
 * for one verdict, and scripts/ops/open-loops-audit.mjs labels every open row with the same definition. Pure.
 */

/** The definition both readers are given, word for word. */
export const LOOP_SCOPE = `Open Loops is her short list of what truly waits. A row belongs there ONLY when it is one of:
- her decision: a choice only she can make;
- money: a payment, purchase, bill, price or spend;
- her own accounts or sign-ins: a click, login, key or identity step only she can do;
- a wait on someone else (a person, a store review, a vendor), with the trigger named: who or what, and what ends the wait;
- a long fix or multi-file build that cannot be finished today.
A row does NOT belong there when it is:
- a ruling: a standing rule, habit, preference or "always / never / from now on / every time" instruction about how work is done. Rulings go in the rules registry;
- a small task the team (Claude, an agent or an employee) can finish the same day without her and without waiting on anyone. Those are just done.
Judge what the row means, not the words it uses: a wait or a build described in rule-like words is still a loop, and a one-line chore described as a project is still a small task.`;

/** The add path's verdict kinds. */
export const SCOPE_KINDS = Object.freeze(["loop", "rule", "small_task"]);

/** The JSON shape the add path's reader answers in. */
export const SCOPE_JSON = Object.freeze({
  name: "open_loop_scope",
  schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: [...SCOPE_KINDS] },
      reason: { type: "string" },
    },
    required: ["kind", "reason"],
  },
});

export const SCOPE_INSTRUCTION = `${LOOP_SCOPE}

You are given one proposed row (title, finish line, next step, owner, dates). Decide which it is:
"loop" (it belongs), "rule" (a standing ruling) or "small_task" (same-day work the team can just do).
Give the reason in one short sentence. Answer with JSON only: {"kind": "...", "reason": "..."}.`;

/** The row as the reader sees it: only the fields that carry its meaning. */
export function scopeSource(b) {
  const pick = (k) => (b && b[k] != null && String(b[k]).trim() ? String(b[k]).trim().slice(0, 600) : null);
  return JSON.stringify({
    title: pick("title"), finish_line: pick("finish_line"), next_step: pick("next_step"), owner: pick("owner"),
    next_date: pick("next_date"), due_date: pick("due_date"), long_build: Boolean(b?.long_build),
  });
}

/** `{ kind, reason }` from a reader's answer, or null when it is not one (never a guess). Pure. */
export function parseScope(text) {
  let o = null;
  try {
    const s = String(text ?? "");
    const at = s.indexOf("{");
    const end = s.lastIndexOf("}");
    o = at >= 0 && end > at ? JSON.parse(s.slice(at, end + 1)) : null;
  } catch { o = null; }
  if (!o || !SCOPE_KINDS.includes(o.kind)) return null;
  const reason = typeof o.reason === "string" ? o.reason.trim().slice(0, 300) : "";
  return { kind: o.kind, reason };
}

/**
 * PRIVATE ROWS NEVER GO TO A FREE ROUTE (LP, deal and WKYS client text, read like her mail under rule
 * private-data-routes): a row filed under these brains is read on the Mac's plan lanes, the capped API last
 * (any-model `PRIVATE_TEXT_READ`), by both the add path and the audit.
 */
export const PRIVATE_LOOP_BUSINESSES = Object.freeze(["brokerage", "west-peek-ventures", "wkys"]);
export const isPrivateLoop = (b) => PRIVATE_LOOP_BUSINESSES.includes(String(b?.business ?? ""));

/** Where a refused row goes instead, by kind: the refusal's message and hint. Pure. */
export function scopeRefusal(kind, reason = "") {
  const why = reason ? ` (${reason})` : "";
  if (kind === "rule") {
    return {
      message: "That is a standing rule, not an open loop",
      hint: `It reads as a ruling${why}. Add it to the rules registry instead: src/shared/boss/rules.json in seq23/boss-os, then npm run rules:render.`,
    };
  }
  if (kind === "small_task") {
    return {
      message: "That is a small task, not an open loop",
      hint: `It reads as same-day work the team can finish without her${why}. Just do it now; nothing needs to wait on Open Loops.`,
    };
  }
  return null;
}
