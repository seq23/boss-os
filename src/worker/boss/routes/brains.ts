import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, conflict } from "../lib/http";
import { newId } from "../lib/id";
import { canonicalSection, charSplitSections, replaceSection, parseSections, resolveBrainSlug, SECTIONS, BRAIN_SLUGS, topicBrainsOf, topicParentOf } from "../../../shared/boss/brains/brain.mjs";
import { familyChangeProblems } from "../../../shared/boss/growth/channelLock.mjs";
import { allBrains, currentCohesion, recordMacCohesion, listEntry, oneBrain, revisions, saveBrain, scoreboard } from "../brains/store";

/**
 * /api/boss/brains — one document per business, read first by every employee.
 *
 *   GET  /                      every brain: slug, title, updated_at, missing_count, stale (90+ days)
 *   GET  /scoreboard            one row per tracked metric from each Numbers table; "not tracked yet" otherwise
 *   GET  /cohesion              this week's Monday check: one line for the whole setup
 *   POST /cohesion/mac          what the Mac's Monday check found (scripts/ops/cohesion-check.mjs)
 *   GET  /:slug                 one brain, whole, with its sections
 *   PUT  /:slug                 { body_md } or { section, text } (+ note) — records a revision. A script that read the
 *                               brain earlier also sends `expected_body_md`, the text it read: 409 and nothing saved
 *                               when the brain has changed since, so it can read again and merge.
 *   GET  /:slug/revisions       its history, newest first
 *
 * A retired slug (RETIRED_BRAINS: `industry-guides`) resolves to its successor (`spry`) on every
 * route, so old links and pointers keep working; the answer carries the live slug.
 *
 * Behind the same session as the rest of /api/boss (index.ts). Private spans come back to her: she
 * is the owner; they are cut only on the way to a model (router + dispatch).
 */
export const brains = new Hono<{ Bindings: Env; Variables: Vars }>();

const MAX_BODY = 200_000;

brains.get("/", async (c) => {
  const now = Date.now();
  return ok(c, { brains: (await allBrains(c.env)).map((b) => listEntry(b, now)) });
});

brains.get("/scoreboard", async (c) => ok(c, { rows: await scoreboard(c.env) }));

brains.get("/cohesion", async (c) => ok(c, await currentCohesion(c.env)));

brains.post("/cohesion/mac", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object") throw badRequest("Send what the Mac check found");
  const rec = await recordMacCohesion(c.env, body);
  return ok(c, { recorded: rec, ...(await currentCohesion(c.env)) });
});

brains.get("/:slug", async (c) => {
  const b = await oneBrain(c.env, c.req.param("slug"));
  return ok(c, { ...listEntry(b), body_md: b.body_md, sections: parseSections(b.body_md).sections });
});

/**
 * THE ONE WAY A BRAIN IS SAVED (the PUT below, and her answer on Decided for you, routes/decisions.ts):
 * the length cap, the one-character-per-line refusal, then a revision. Throws a named 400 and saves
 * nothing when the save would be wrong.
 */
export async function saveBrainBody(env: Env, slug: string, currentMd: string, next: string, note: string, by = "Sequoia",
  expected?: { body: string; revision: string; mailId?: string }) {
  if (next.length > MAX_BODY) throw badRequest("That brain is too long to save", "Keep each brain under 200,000 characters.");
  // 4 Nov 2026: twice a save wrote a sentence one character per line. Refuse it; the stored brain stays.
  if (charSplitSections(currentMd, next).length) throw badRequest("This save would write text one character per line; nothing was saved.");
  // A locked channel changes only on data or her override, logged in learned (her ask, 5 Dec 2026). A topic family
  // (TOPIC_BRAINS) is judged as one: the parent read with its children, as every reader sees it.
  const family = topicParentOf(slug) ?? slug;
  const docs: Record<string, string> = { [slug]: currentMd };
  for (const s of [family, ...topicBrainsOf(family)]) if (s !== slug) docs[s] = (await oneBrain(env, s)).body_md;
  const locks = familyChangeProblems(slug, next, docs);
  if (locks.length) throw badRequest(`NAMED STOP [CHANNEL_CHANGE_UNBACKED] ${locks.join("; ")}`, "A locked channel changes only on a data verdict or her override, written as a channel change line in the entry's learned field; nothing was saved.");
  // A second Settled decisions section is refused in saveBrain, for every save path.
  return saveBrain(env, slug, next, by, note, Date.now(), expected);
}

brains.put("/:slug", async (c) => {
  const slug = resolveBrainSlug(c.req.param("slug"));
  if (!BRAIN_SLUGS.includes(slug)) throw badRequest(`There is no brain called ${slug}`);
  const body = await c.req.json<{ body_md?: unknown; section?: unknown; text?: unknown; note?: unknown; expected_body_md?: unknown }>().catch(() => null);
  if (!body) throw badRequest("Send the brain or one section to save");
  const current = await oneBrain(c.env, slug);
  let next: string;
  let note: string;
  if (typeof body.section === "string") {
    const section = canonicalSection(body.section);
    if (!section) throw badRequest(`There is no section called "${body.section}"`, `The sections are: ${SECTIONS.join(", ")}.`);
    if (typeof body.text !== "string") throw badRequest("Send the section's new words as text");
    next = replaceSection(current.body_md, section, body.text);
    note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 200) : `${section} edited`;
  } else if (typeof body.body_md === "string" && body.body_md.trim()) {
    next = body.body_md;
    note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 200) : "Whole brain edited";
  } else {
    throw badRequest("Send the brain or one section to save");
  }
  if (body.expected_body_md !== undefined && typeof body.expected_body_md !== "string") throw badRequest("expected_body_md must be the brain's text as you read it");
  const expected = typeof body.expected_body_md === "string" ? { body: body.expected_body_md, revision: newId("brv") } : undefined;
  const revision = await saveBrainBody(c.env, slug, current.body_md, next, note, "Sequoia", expected).catch((err) => {
    if (expected && err instanceof Error && /changed while/.test(err.message)) throw conflict("The brain changed since you read it; nothing was saved.", "Read it again, make your change on the new text, and save.");
    throw err;
  });
  const b = await oneBrain(c.env, slug);
  return ok(c, { ...listEntry(b), body_md: b.body_md, sections: parseSections(b.body_md).sections, revision });
});

brains.get("/:slug/revisions", async (c) => ok(c, { revisions: await revisions(c.env, c.req.param("slug")) }));
