// A command that hands `sendOne` a new kind of sender must be looked at: a sender Google refuses fails only when it is used.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** Each source of a From that is known to be sendable, and why. */
const SENDABLE = [
  "spec.from_mailbox", // checked when filed; an assistant's address goes to the Mac's outbox before this call
  "DEFAULT_MAILBOX", // her Workspace mailbox
  "row.inbox", // an invitation reply, only where mailboxAllowed(row.inbox)
];

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)]));

it("every sendOne call names a sender from the sendable list", () => {
  const calls = files(join(__dirname, "..", "src"))
    .filter((f) => /\.(ts|tsx|mjs)$/.test(f))
    .flatMap((f) => readFileSync(f, "utf8").split(/(?<!function )\bsendOne\(/).slice(1)
      .map((after) => ({ file: f.slice(f.indexOf("/src/") + 1), from: /^env,\s*\{\s*from:\s*([\w.]+)/.exec(after)?.[1] ?? "not written as { from: … }" })));

  expect(calls.length).toBeGreaterThanOrEqual(2);
  expect(calls.filter((c) => !SENDABLE.includes(c.from))).toEqual([]);
});
