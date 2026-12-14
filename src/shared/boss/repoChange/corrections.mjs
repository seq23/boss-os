/*
 * HER CORRECTIONS OF DANIELLE'S WORK (13 Dec 2026, the gap #880 named). Two pure answers the repo-change lane needs to
 * keep her reason in the one store (src/worker/boss/rewriteReasons/store.ts): which business a repository belongs to,
 * and whether her reply carries a correction at all. What her reply MEANS is the first read's (`mode`, lane.mjs
 * readReply); this only reads the form her emails offer ("changes: …") and whether a hold says anything beyond "hold".
 */
import { propertyForRepo } from "../grid.mjs";
import { findEntry, mapEntries } from "../businessMap.mjs";
import { blockReplyDoor } from "../service/waits.mjs";
import { herWords } from "./lane.mjs";

const bare = (repo) => String(repo ?? "").trim().replace(/\/+$/, "").split("/").pop().toLowerCase();

/** The brain slug of the business a repo belongs to (business map first, then the grid), or null: unknown is private. */
export function businessOfRepo(repo) {
  const name = bare(repo);
  if (!name) return null;
  const entries = mapEntries();
  const brainOf = (e) => e?.brain ?? entries.find((p) => p.kind === "business" && p.key === e?.parent)?.brain ?? null;
  const named = entries.find((e) => [...(e.repos ?? []), ...(e.offers ?? []).flatMap((o) => o.repos ?? [])].some((r) => bare(r) === name));
  if (named) return brainOf(named);
  for (const business of propertyForRepo(name)?.businesses ?? []) {
    const brain = brainOf(findEntry(business));
    if (brain) return brain;
  }
  return null;
}

const CHANGES = /^changes?\s*:\s*/i;
/** A reply that is only the word that holds: it stops the work and gives no reason to keep. */
const ONLY_HOLDS = /^(?:(?:not approved|not yet|no|nope|stop|hold|wait|pause|off|on|it|this|that|for now|now|yet|please|thanks|thank you)(?:[\s.,!;:—-]+|$))+$/i;

/**
 * The correction in her reply, or null. `mode` is readReply's. An approval, an empty reply, "try again", "drop it", an
 * answer to a question and a bare hold carry none.
 */
export function correctionIn(text, mode) {
  if (mode !== "held" && mode !== "answers") return null;
  const words = herWords(text);
  if (!words || blockReplyDoor(words) === "DROP") return null;
  if (CHANGES.test(words)) {
    const note = words.replace(CHANGES, "").trim();
    return note ? { kind: "change", note } : null;
  }
  return mode === "held" && !ONLY_HOLDS.test(words) ? { kind: "hold", note: words } : null;
}
