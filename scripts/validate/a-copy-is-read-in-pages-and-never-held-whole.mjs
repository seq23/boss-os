#!/usr/bin/env node
/**
 * THE BOSS OS NIGHTLY COPY IS READ IN PAGES AND NEVER HELD WHOLE — WRITING IT OR READING IT BACK.
 *
 * The defect (4 Dec 2026, Kendra's alarm `output:vault-snapshot`): every nightly copy from 6 Nov failed.
 * `takeSnapshot` read each table with one unbounded `SELECT * FROM ${table}`; `brain_revisions` reached
 * 70 MB and D1 refused the read ("D1 query result exceeded the maximum response size limit of 50 MB").
 * #685 made the write stream in pages and parts. The verify button, the Worker's restore drill and the
 * restore route still read the same ~140 MB file whole (`obj.text()`, `JSON.parse`) into a 128 MB
 * Worker. This guard fails the build when either shape comes back:
 *
 *   1. In routes/vault.ts, any `SELECT * FROM ${…}` template without a LIMIT (an unbounded table read).
 *   2. The verify route and the drill route read the copy through `scanSnapshotStream`, and neither
 *      calls `.text()`, `.arrayBuffer()` or `JSON.parse`.
 *   3. The restore route asks the file's size (`MAX_RESTORE_BYTES`) before it reads the file whole.
 *
 * Rule 0: a route it cannot find, or no `scanSnapshotStream` definition, is a failure, never a pass.
 *
 *   node scripts/validate/a-copy-is-read-in-pages-and-never-held-whole.mjs [--self-test]
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ROUTES = "src/worker/boss/routes/vault.ts";

/** The handler body of `vault.<method>("<path>", …)`, up to the next top-level `vault.` route or export. */
function handler(src, method, path) {
  const start = src.indexOf(`vault.${method}("${path}"`);
  if (start === -1) return null;
  const rest = src.slice(start + 1);
  const next = rest.search(/\n(?:vault\.(?:get|post|put|delete)\(|export |\/\*\*)/);
  return next === -1 ? rest : rest.slice(0, next);
}

export function check(src) {
  const problems = [];
  if (!/export async function scanSnapshotStream\(/.test(src)) problems.push("scanSnapshotStream is not defined in routes/vault.ts");

  for (const m of src.matchAll(/`SELECT \*[^`]*FROM \$\{[^`]*`/g)) {
    if (!/\bLIMIT\b/.test(m[0])) problems.push(`an unbounded table read: ${m[0].slice(0, 80)}`);
  }

  for (const [method, path] of [["get", "/snapshots/:id/verify"], ["post", "/drill"]]) {
    const body = handler(src, method, path);
    if (body === null) { problems.push(`the ${path} route was not found`); continue; }
    if (!/scanSnapshotStream\(/.test(body)) problems.push(`${path} does not read the copy through scanSnapshotStream`);
    for (const whole of [".text()", ".arrayBuffer()", "JSON.parse(", "parseSnapshot("]) {
      if (body.includes(whole)) problems.push(`${path} reads the copy whole (${whole})`);
    }
  }

  const restore = handler(src, "post", "/restore");
  if (restore === null) problems.push("the /restore route was not found");
  else {
    const asked = restore.search(/\.size > MAX_RESTORE_BYTES/);
    const read = restore.indexOf("await obj.text()");
    if (asked === -1) problems.push("/restore never asks the file's size against MAX_RESTORE_BYTES");
    else if (read !== -1 && read < asked) problems.push("/restore reads the file whole before it asks its size");
  }
  return problems;
}

function selfTest(real) {
  const failures = [];
  const expectFail = (name, src, re) => {
    const p = check(src);
    if (!p.some((x) => re.test(x))) failures.push(`${name}: expected a problem matching ${re}, got ${JSON.stringify(p)}`);
  };
  if (check(real).length) failures.push(`the real file must pass: ${check(real).join("; ")}`);
  expectFail("unbounded read", real + "\nconst x = `SELECT * FROM ${table}`;\n", /unbounded table read/);
  expectFail("verify reads whole", real.replace('vault.get("/snapshots/:id/verify", async (c) => {', 'vault.get("/snapshots/:id/verify", async (c) => {\n  const t = await obj.text();'), /verify reads the copy whole/);
  expectFail("drill not streamed", real.replace(/(vault\.post\("\/drill"[\s\S]*?)scanSnapshotStream\(/, "$1scanSnapshotStreamX("), /\/drill does not read the copy through scanSnapshotStream/);
  expectFail("restore unasked", real.replace(".size > MAX_RESTORE_BYTES", ".size > 0 && false"), /never asks the file's size/);
  expectFail("route gone (Rule 0)", real.replace('vault.post("/drill"', 'vault.post("/drill-renamed"'), /\/drill route was not found/);
  expectFail("no scanner", real.replace("export async function scanSnapshotStream(", "async function gone("), /scanSnapshotStream is not defined/);
  return failures;
}

const src = readFileSync(join(ROOT, ROUTES), "utf8");
if (process.argv.includes("--self-test")) {
  const f = selfTest(src);
  if (f.length) { for (const x of f) console.error(`SELF-TEST FAIL ${x}`); process.exit(1); }
  console.log("a-copy-is-read-in-pages-and-never-held-whole: self-test passed (6 broken shapes caught, the real file passes)");
} else {
  const p = check(src);
  if (p.length) { for (const x of p) console.error(`FAIL ${x}`); process.exit(1); }
  console.log("a-copy-is-read-in-pages-and-never-held-whole: OK — table reads are paged; verify and drill stream the copy; restore asks its size first");
}
