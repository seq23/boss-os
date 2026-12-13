// NO NEW FILE HOLDS ONE OF HER PRIVATE ADDRESSES (nightly code check of #815, 13 Dec 2026). The repo is public. The four
// are known here only by hash: her Gmail, the side-accounts Gmail, her iPhone mail address, her spry.vc mailbox.
// The code reads them from private settings (src/shared/boss/settings/ownerAddresses.mjs), so no file may hold one:
// LEFT is empty and stays empty. Migrations already applied are never rewritten, and neither is git history.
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
const LEFT: string[] = [];
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/gi;
const sha = (s: string) => createHash("sha256").update(s.toLowerCase()).digest("hex");
/** Plain, url-encoded (%40), quoted-printable (=40), split by a soft line break, or escaped inside a pattern (a\\.b@c\\.com). */
const plain = (text: string) => text.replace(/=\r?\n/g, "").replace(/%40|=40/g, "@").replace(/\\+([.@-])/g, "$1");
const holds = (text: string, hashes = HASHES) => (plain(text).match(ADDRESS) ?? []).some((a) => hashes.has(sha(a)));

describe("her private addresses in a public repo", () => {
  it("the check sees an address in any case, inside other text", () => {
    const hashes = new Set([sha("owner.test@example.com")]);
    expect(holds("write to <Owner.Test@Example.com>, please", hashes)).toBe(true);
    expect(holds("https://mail.example/u/owner.test%40example.com/#all", hashes)).toBe(true);
    expect(holds(String.raw`/(@a\.example|owner\.test@example\.com)$/i`, hashes)).toBe(true);
    expect(holds("envelope-from=owner.te=\nst=40example.com;", hashes)).toBe(true);
    expect(holds("other.test@example.com", hashes)).toBe(false);
  });
  it("no file holds one", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter((f) => f && !f.startsWith("migrations/"));
    expect(files.length).toBeGreaterThan(500);
    const found = files.filter((f) => { try { return holds(readFileSync(f, "utf8")); } catch { return false; } });
    expect(found.filter((f) => !LEFT.includes(f)), "new files with a private address: take it out").toEqual([]);
    expect(LEFT, "the list is finished: a new file never goes on it").toEqual([]);
  });
});
