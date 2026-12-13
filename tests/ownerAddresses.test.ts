// NO NEW FILE HOLDS ONE OF HER PRIVATE ADDRESSES (nightly code check of #815, 13 Dec 2026). The repo is public. The four
// are known here only by hash: her Gmail, the side-accounts Gmail, her iPhone mail address, her spry.vc mailbox.
// LEFT is what still holds one because the code needs the value (a mailbox it reads, an inbox it sends to, who may
// instruct Boss OS, and the mail fixtures that go with that). It only shrinks: a cleaned file must leave the list.
// Migrations already applied are never rewritten, and neither is git history: both still hold them.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const HASHES = new Set([
  "8b98ab7527b36366befcc2cb2bb0a6e3fbb9dee532255b0e3dce286659496691", // her Gmail
  "15468d25c9f32c06c20df60281096f9c0742a52283e7837705332f8bf8715b5b", // the side-accounts Gmail
  "53bc68266d73cacb9c031933004a79d4566dde110d058dbb85f30cc7120a11ec", // her iPhone mail
  "07d6d31d3e8476670c39185cf6c561a48b31a72fe72f8a95959e515acfdee3a2", // her spry.vc mailbox
]);
const LEFT = [
  "scripts/ops/calendar-sync.mjs",
  "scripts/ops/credential-check.mjs",
  "scripts/ops/gmail-metadata.mjs",
  "scripts/ops/holdings-lookup.mjs",
  "scripts/ops/interest-grid.mjs",
  "scripts/ops/interest-ledger.mjs",
  "scripts/ops/meeting-prep.mjs",
  "scripts/ops/preseed-watch.mjs",
  "scripts/ops/your-day.mjs",
  "src/mail-fanout/index.ts",
  "src/shared/boss/commands/parse.mjs",
  "src/shared/boss/intake/mail.mjs",
  "src/shared/boss/invitations/invitations.mjs",
  "src/worker/boss/outreach/catalog.ts",
  "src/worker/boss/wealth/gmailDraft.ts",
  "tests/boss/bigMail.test.ts",
  "tests/boss/bossInboundMail.test.ts",
  "tests/boss/brains.test.ts",
  "tests/boss/campaign.test.ts",
  "tests/boss/claudeFirstRead.test.ts",
  "tests/boss/commentWatch.test.ts",
  "tests/boss/dealGridWorker.test.ts",
  "tests/boss/dealPartiesAsk.test.ts",
  "tests/boss/dismissMatch.test.ts",
  "tests/boss/dutiesByEmail.test.ts",
  "tests/boss/dutyEditByMail.test.ts",
  "tests/boss/emailParity.test.ts",
  "tests/boss/firmNotices.test.ts",
  "tests/boss/firstRead.test.ts",
  "tests/boss/growthNotes.test.ts",
  "tests/boss/kdpSeeingProducesSomething.test.ts",
  "tests/boss/mailThread.test.ts",
  "tests/boss/numberedDecideReply.test.ts",
  "tests/boss/prospectTemplateReply.test.ts",
  "tests/boss/repoChange.test.ts",
  "tests/boss/serviceRules.test.ts",
  "tests/boss/simoneDoesItByEmail.test.ts",
  "tests/boss/simonePhases1to5.test.ts",
  "tests/fixtures/boss-inbound-mail/2026-09-10-databricks-gmail-multipart.eml",
  "tests/fixtures/boss-inbound-mail/2026-09-11-apple-mail-nested-forward.eml",
  "tests/fixtures/boss-inbound-mail/2026-09-11-outlook-html-only-base64.eml",
  "tests/fixtures/boss-inbound-mail/2026-09-12-iphone-mail-oversize-html-alternative.eml",
];
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/gi;
const sha = (s: string) => createHash("sha256").update(s.toLowerCase()).digest("hex");
const holds = (text: string, hashes = HASHES) => (text.replace(/%40/g, "@").match(ADDRESS) ?? []).some((a) => hashes.has(sha(a)));

describe("her private addresses in a public repo", () => {
  it("the check sees an address in any case, inside other text", () => {
    const hashes = new Set([sha("owner.test@example.com")]);
    expect(holds("write to <Owner.Test@Example.com>, please", hashes)).toBe(true);
    expect(holds("https://mail.example/u/owner.test%40example.com/#all", hashes)).toBe(true);
    expect(holds("other.test@example.com", hashes)).toBe(false);
  });
  it("no file outside the shrinking list holds one, and every file on the list still does", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter((f) => f && !f.startsWith("migrations/"));
    expect(files.length).toBeGreaterThan(500);
    const found = files.filter((f) => { try { return holds(readFileSync(f, "utf8")); } catch { return false; } });
    expect(found.filter((f) => !LEFT.includes(f)), "new files with a private address: take it out").toEqual([]);
    expect(LEFT.filter((f) => !found.includes(f)), "clean now: remove them from LEFT").toEqual([]);
  });
});
