#!/usr/bin/env node
/**
 * A REFUSAL CARRIES ITS REASON (29 Nov 2026).
 *
 * Simone's invitations duty recorded "West Peek inbox (Gmail answered 400)" and opened a repair job
 * asking to "find why at source" — with the why deleted. Google had put the cause in the response
 * body; `if (!res.ok) throw new Error(\`Gmail answered ${res.status}\`)` threw it away, never retried a
 * rate limit, and had no timeout. Toni's read (#636) had been fixed the day before; this copy had not.
 *
 * This guard runs the SHIPPED read seam (src/worker/boss/lib/googleRead.ts, over the shared rule in
 * src/shared/boss/mail/googleRefusal.mjs) against a fake Google over five refusal classes and asserts:
 *   1. each failure's sentence carries Google's own words;
 *   2. no sentence carries the bearer token or any part of the key;
 *   3. the transient class (429 with Retry-After, 403 rateLimitExceeded, 500) is retried and then read;
 *      the permanent class (400 failedPrecondition, 403 insufficientPermissions) is not retried;
 *   4. the invitations duty and Toni's read actually call the shared seam (no copy left beside it).
 * RULE 0: fewer than five classes exercised is a hard failure, never a pass.
 *
 *   node scripts/validate/a-refusal-carries-its-reason.mjs
 *   node scripts/validate/a-refusal-carries-its-reason.mjs --self-test
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const TOKEN = "ya29.a0TESTTOKENtesttokenTESTTOKENtesttoken0000";
const KEY_PART = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const err = (status, reason, message, extra = {}) => json(status, { error: { code: status, message, errors: [{ reason, message }] } }, extra);

const CLASSES = [
  { name: "400 failedPrecondition", permanent: true, words: "Mail service not enabled", reply: () => err(400, "failedPrecondition", `Mail service not enabled ${TOKEN} ${KEY_PART}AAAAAAAAAAAAAAAAAAAAAAAA`) },
  { name: "403 insufficientPermissions", permanent: true, words: "insufficientPermissions", reply: () => err(403, "insufficientPermissions", "Request had insufficient authentication scopes.") },
  { name: "429 with Retry-After", permanent: false, reply: () => json(429, { error: { code: 429, message: "Too many requests" } }, { "retry-after": "1" }) },
  { name: "403 rateLimitExceeded", permanent: false, reply: () => err(403, "rateLimitExceeded", "Rate Limit Exceeded") },
  { name: "500", permanent: false, reply: () => json(500, { error: { code: 500, message: "Backend Error" } }) },
];

/** Run the checks against a read function; returns the list of problems (empty = pass). */
export async function check(gmailRead) {
  const problems = [];
  let exercised = 0;
  for (const c of CLASSES) {
    let calls = 0;
    const fake = async (url, init) => {
      calls++;
      if (String(init?.headers?.authorization ?? "") !== `Bearer ${TOKEN}`) return json(401, {});
      return calls === 1 ? c.reply() : json(200, { messages: [] });
    };
    let thrown = null;
    let value = null;
    try { value = await gmailRead(TOKEN, "/messages?q=x", fake, { sleep: async () => {} }); } catch (e) { thrown = e; }
    exercised++;
    if (c.permanent) {
      if (!thrown) { problems.push(`${c.name}: was read as a success`); continue; }
      const says = String(thrown.message ?? thrown);
      if (!says.includes(c.words)) problems.push(`${c.name}: the failure does not carry Google's words ("${c.words}"): ${says}`);
      if (says.includes(TOKEN) || says.includes(KEY_PART)) problems.push(`${c.name}: the failure carries the token or the key`);
      if (calls !== 1) problems.push(`${c.name}: a permanent refusal was retried (${calls} calls)`);
    } else {
      if (thrown) problems.push(`${c.name}: a transient refusal was not waited out: ${thrown.message ?? thrown}`);
      else if (!value || !Array.isArray(value.messages)) problems.push(`${c.name}: the retry did not return the read`);
      if (calls < 2) problems.push(`${c.name}: never retried`);
    }
  }
  if (exercised < CLASSES.length || CLASSES.length < 5) problems.push(`RULE 0: only ${exercised} of 5 refusal classes exercised`);
  return problems;
}

/** The shipped code uses the seam: no bare-status copy left beside it. */
export function wiring(files) {
  const problems = [];
  const run = files["src/worker/boss/invitations/run.ts"];
  if (!/from "\.\.\/lib\/googleRead"/.test(run) || !/gmailRead\(/.test(run)) problems.push("invitations/run.ts does not read Gmail through lib/googleRead");
  if (/Gmail answered \$\{res\.status\}/.test(run) || /function pemToDer/.test(run)) problems.push("invitations/run.ts still carries its own Gmail read or key handling");
  const toni = files["scripts/ops/lib/toni-mail.mjs"];
  if (!/googleRefusal\.mjs/.test(toni) || /response\.status === 429/.test(toni)) problems.push("toni-mail.mjs keeps its own copy of the retry rule");
  const seam = files["src/worker/boss/lib/googleRead.ts"];
  if (/gmail\.send|gmail\.compose|gmail\.modify|\/send\b|auth\/calendar"/.test(seam)) problems.push("lib/googleRead.ts holds a write scope or a send endpoint");
  if (/import\("\.\.\/invitations\/run"\)/.test(files["src/worker/boss/agents/simoneAccounts.ts"])) problems.push("simoneAccounts.ts still takes its token from a duty's run file");
  return problems;
}

const FILES = ["src/worker/boss/invitations/run.ts", "scripts/ops/lib/toni-mail.mjs", "src/worker/boss/lib/googleRead.ts", "src/worker/boss/agents/simoneAccounts.ts"];

async function main() {
  const { gmailRead } = await import("../../src/worker/boss/lib/googleRead.ts");
  const files = Object.fromEntries(FILES.map((f) => [f, read(f)]));
  if (process.argv.includes("--self-test")) {
    // The bug as shipped: status only, no retry. Every class must be caught.
    const bare = async (token, path, f) => { const r = await f(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, { headers: { authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`Gmail answered ${r.status}`); return r.json(); };
    const bareProblems = await check(bare);
    // Leaking: carries the raw body, token and all.
    const leaky = async (token, path, f, o) => { for (let i = 0; i < 5; i++) { const r = await f("u", { headers: { authorization: `Bearer ${token}` } }); if (r.ok) return r.json(); if (r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit/.test(await r.clone().text()))) continue; throw new Error(`${r.status} ${await r.text()} ${token}`); } };
    const leakyProblems = await check(leaky);
    const oldRun = files[FILES[0]].replace('from "../lib/googleRead"', 'from "./x"');
    const wiringProblems = wiring({ ...files, [FILES[0]]: oldRun });
    const caught = bareProblems.length >= 5 && leakyProblems.some((p) => /token or the key/.test(p)) && wiringProblems.length > 0;
    if (!caught) { console.error("✗ self-test: the guard did not catch a planted fault", { bareProblems, leakyProblems, wiringProblems }); process.exit(1); }
    console.log(`✓ self-test: a bare-status read (${bareProblems.length} faults), a leaking read and an unwired duty are all caught`);
    return;
  }
  const problems = [...(await check(gmailRead)), ...wiring(files)];
  if (problems.length) { for (const p of problems) console.error(`✗ ${p}`); process.exit(1); }
  console.log(`✓ a refusal carries its reason: ${CLASSES.length} refusal classes run through the shipped Gmail read seam; the duty and Toni's read use it`);
}

main().catch((e) => { console.error(`✗ ${e?.stack ?? e}`); process.exit(1); });
