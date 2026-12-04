/** The triage's pure half (open-loops-triage.mjs): no node imports, so the Worker test pool can load it. */
import { isProofPr, loopKey, proofCloseReason } from "../../../src/shared/boss/openLoops/openLoops.mjs";
import { dayOf } from "../../../src/shared/boss/schedule/clock.mjs";

const TZ = "America/Chicago";
const EMP_RE = /^emp_[a-z0-9_]{1,40}$/;

/** Every action for the open rows, given each PR's verdict (`verdicts[pr]` = proofVerdict result, or "unread"). Pure. */
export function triageActions(loops, verdicts, plan) {
  const open = (loops ?? []).filter((l) => l?.status === "open").sort((a, b) => a.created_at - b.created_at);
  const first = new Map();
  const acts = [];
  const tally = { rows: 0, proven: 0, dup: 0, owned: 0, long: 0, longPending: 0, kept: 0, unread: 0 };
  // Before the long_build column is live (migration 0389), a PUT would drop the field and still answer 200:
  // never count a mark that was not stored. The rows read carry the column once it exists.
  const longLive = open.some((l) => Object.prototype.hasOwnProperty.call(l, "long_build"));
  for (const l of open) {
    const keys = [l.proof_pr ? `pr:${l.proof_pr}` : null, `title:${loopKey(l.title)}`].filter(Boolean);
    const hitKey = keys.find((k) => first.has(k));
    const dupOf = hitKey ? first.get(hitKey) : null;
    for (const k of keys) if (!first.has(k)) first.set(k, l.id);
    if (l.owner !== "claude") continue;
    tally.rows++;
    const v = isProofPr(l.proof_pr) ? verdicts[l.proof_pr] : undefined;
    if (v && v !== "unread" && v.verdict === "PASS") {
      acts.push({ id: l.id, act: "close", body: { reason: proofCloseReason(l.proof_pr, v, dayOf(v.at, TZ)) } }); tally.proven++; continue;
    }
    if (dupOf) {
      const why = hitKey.startsWith("pr:") ? "same PR" : "same title";
      acts.push({ id: l.id, act: "close", body: { reason: `duplicate of ${dupOf} (${why}); that row carries it` } }); tally.dup++; continue;
    }
    if (v === "unread") tally.unread++;
    const edit = {};
    const owner = l.section === "growth" ? "emp_growth" : plan.owners?.[l.id];
    if (owner && EMP_RE.test(owner)) { edit.owner = owner; tally.owned++; } else tally.kept++;
    if ((plan.long_build ?? []).includes(l.id) && l.long_build !== 1) {
      if (longLive) { edit.long_build = true; tally.long++; } else tally.longPending++;
    }
    if (Object.keys(edit).length) acts.push({ id: l.id, act: "edit", body: edit });
  }
  return { acts, tally };
}
