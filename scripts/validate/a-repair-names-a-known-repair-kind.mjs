#!/usr/bin/env node
/**
 * A REPAIR NAMES A KIND REPAIR_KINDS KNOWS (28 Nov 2026).
 *
 * tsk_m8h0f3jhht7v3s7w, the invitations duty's fix job, set `repair_kind: "invitations_mailbox_unread"`,
 * a kind missing from REPAIR_KINDS (src/shared/boss/repoChange/lane.mjs). `repairOriginOf` therefore
 * read the repair as HER work, the repo-change door never opened, and the job died on the router.
 * Nothing failed the build. This does: every `repair_kind` literal in src/ and scripts/ must be listed.
 * Rule 0: zero literals found is a failure, never a pass.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { REPAIR_KINDS } from "../../src/shared/boss/repoChange/lane.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIRS = ["src", "scripts"];
const EXT = /\.(?:ts|tsx|mjs|js)$/;
const LITERAL = /\brepair_kind\s*:\s*(["'`])([A-Za-z0-9_]+)\1/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}

/** Every unknown kind, as "file:line kind". `files` is [{ path, text }]. Pure. */
export function problems(files, kinds) {
  const p = [];
  let seen = 0;
  for (const { path, text } of files) {
    for (const m of text.matchAll(LITERAL)) {
      seen++;
      if (!kinds.includes(m[2])) {
        const line = text.slice(0, m.index).split("\n").length;
        p.push(`${path}:${line} repair_kind "${m[2]}" is not in REPAIR_KINDS (src/shared/boss/repoChange/lane.mjs), so it is read as her own work`);
      }
    }
  }
  if (seen === 0) p.push("no repair_kind literal was found at all — the scan read nothing");
  return p;
}

const SELF = fileURLToPath(import.meta.url);
const files = DIRS.flatMap((d) => walk(join(ROOT, d)))
  .filter((p) => p !== SELF)
  .map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }));
const failures = problems(files, REPAIR_KINDS);

if (process.argv.includes("--self-test")) {
  // The fixture is the very omission that killed tsk_m8h0f3jhht7v3s7w.
  const omission = [{ path: "fixture.ts", text: `admitTask(env, { input: { origin: "repair", repair_kind: "invitations_mailbox_unread" } });` }];
  const without = REPAIR_KINDS.filter((k) => k !== "invitations_mailbox_unread");
  if (!problems(omission, without).some((x) => x.includes("invitations_mailbox_unread"))) failures.push("self-test: missed a kind REPAIR_KINDS does not list");
  if (problems(omission, REPAIR_KINDS).length) failures.push("self-test: refused a kind REPAIR_KINDS lists");
  if (!problems([{ path: "empty.ts", text: "nothing here" }], REPAIR_KINDS).length) failures.push("self-test: passed a scan that found nothing");
}
for (const f of failures) console.error(f);
if (failures.length) process.exitCode = 1;
else console.log(`Every repair_kind in src/ and scripts/ names one of the ${REPAIR_KINDS.length} kinds REPAIR_KINDS knows.`);
