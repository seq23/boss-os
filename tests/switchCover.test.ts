import { describe, expect, it } from "vitest";
import schedule from "../src/shared/boss/schedule/manifest.json";
import socialMap from "../src/shared/boss/socialMap/manifest.json";
import { BY_HAND, classesFor, CLASSES, FEED_CLASS, JOBS, keepsSearch } from "../src/shared/boss/switches/cover.mjs";
import { BUFFER_ACCOUNTS } from "../src/worker/boss/switches/read";

/**
 * ONE LIST OF WHAT EACH SWITCH COVERS (23 Dec 2026). Her words: "why does a pause have to be fucking built.
 * it should flip a switch". A job, queue or feed that nobody placed would be left running by a stop that
 * says it stopped, so every test here is a way one could slip past the list.
 */
const ROWS = (schedule as { rows: { id: string; kind: string }[] }).rows;
const placed = Object.values(JOBS).flat();
const classOf = (id: string) => CLASSES.find((c) => JOBS[c].includes(id));

/** Jobs filed under a sending kind that write or fetch and send nothing to anyone outside. */
const DRAFTS_ONLY = [
  "how-we-know-loop-food-author", "how-we-know-loop-whisper-author", "how-we-know-loop-mon-draft", "how-we-know-loop-money-author",
  "howweknow-batch", "howweknow-batch-resume", "howweknow-food", "howweknow-food-resume", "howweknow-nightquit",
  "pbs-library-fill", "peace-be-still-fill-cloud", "link-prospects", "p-n-p-inventory-poll", "pnp-photo-ask",
  "dream-wedding-builder-brand-social-metrics", "creator-studios-pnp-ledger",
  // Read 23 Dec 2026: the scan has no send path (its own validator holds that), and the Hicks update only
  // reaches her to approve; Boss OS has no route that sends it to the client.
  "authority-backlink-network-journalist-query-scan", "hicks-quarterly-update",
];

describe("the covered-by list", () => {
  it("places every job on the Schedule exactly once", () => {
    expect(ROWS.filter((r) => !placed.includes(r.id)).map((r) => r.id), "a job nobody placed: add it to cover.mjs").toEqual([]);
    expect(placed.filter((id, i) => placed.indexOf(id) !== i)).toEqual([]);
    expect(placed.filter((id) => !ROWS.some((r) => r.id === id)), "a placed job that is not on the Schedule").toEqual([]);
  });

  it("never files a posting or mailing job as quiet unless it was looked at", () => {
    const senders = ROWS.filter((r) => ["social", "outreach", "customer-email"].includes(r.kind) && classOf(r.id) === "quiet");
    expect(senders.map((r) => r.id).filter((id) => !DRAFTS_ONLY.includes(id))).toEqual([]);
  });

  it("files every Buffer account and every pin feed", () => {
    const feeds = (socialMap as unknown as { rows: { business?: string; posts?: { check?: { kind?: string } } }[] }).rows
      .filter((a) => a.posts?.check?.kind === "feed").map((a) => a.business ?? "");
    expect(feeds.length).toBeGreaterThan(0);
    const unfiled = [...BUFFER_ACCOUNTS.map((a) => a.business), ...feeds].filter((b) => !(b in FEED_CLASS));
    expect(unfiled, "a queue or feed nobody filed: add it to FEED_CLASS").toEqual([]);
  });

  it("keeps her rulings on while Noelle is off, and stops them only on stop everything", () => {
    for (const id of ["pnp-marketplace", "pnp-fb-groups", "yt-comparison-youtube"]) expect(classOf(id), id).toBe("stays");
    for (const id of ["authority-backlink-network-social-autopost", "p-n-p-search-loop", "wkys-search-loop"]) expect(classOf(id), id).toBe("search");
    expect(FEED_CLASS["porch-and-party"]).toBe("stays");
    expect(classesFor("noelle", false)).toEqual(["marketing"]);
    expect(classesFor("everything")).toEqual(["marketing", "stays", "westpeek"]);
    expect(classesFor("everything", false)).toContain("search");
  });

  it("keeps search on unless the setting says no", () => {
    expect([undefined, null, "", "yes", "no"].map((v) => keepsSearch(v))).toEqual([true, true, true, true, false]);
  });

  it("leaves the email series people asked for on under Noelle off, and stops it under Stop everything", () => {
    expect(classesFor("noelle")).not.toContain(classOf("approvalprep-email-nurture"));
    expect(classesFor("everything")).toContain(classOf("approvalprep-email-nurture"));
  });

  it("never covers receipts or checks, and names what only a person can stop", () => {
    for (const command of ["noelle", "everything"] as const) {
      expect(classesFor(command, false)).not.toContain("customer");
      expect(classesFor(command, false)).not.toContain("quiet");
    }
    expect(BY_HAND.map((h) => h.id)).toContain("manual:pumpgtm");
  });
});
