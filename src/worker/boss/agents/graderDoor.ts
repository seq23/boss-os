/**
 * THE OUTSIDE GRADER'S DOOR INTO BOSS OS (agents plan p0-grader). The grader is its own Worker (src/grader/) and
 * reaches this only through a service binding on this Cloudflare account, never from the internet. It files a TEST
 * card for Simone, reads back the cards her run made from it, counts her run records, keeps the grader's own run
 * record (so a silent grader is flagged like any other silent job) and files a regression card. No mail of hers
 * is read or stored here: the fixture is the grader's own.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import type { Env as WorkerEnv } from "../../env";
import { toBossEnv } from "../../bossMount";
import { offDesk } from "../../../shared/boss/intake/mail.mjs";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import type { Agent, Stats } from "../../../grader/grade";
import { getSetting } from "../lib/settings";
import { writeRun } from "./runRecord";
import { fileSimoneMessage, simoneTaskId } from "./simone";
import { SIMONE } from "./simoneAuthority";

export const GRADER_JOB = "boss-os-grader";
const FIXTURES = "grader/fixtures/";
const DAY_MS = 86_400_000;

const fixtureMail = (day: string, word: string | null) => [
  "From: grader@sequoiataylor.com",
  "To: simone@sequoiataylor.com",
  `Subject: TEST fixture ${day}`,
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="grader"',
  "",
  "--grader",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "TEST: the outside grader's fixture. The attached file holds today's check word.",
  "--grader",
  "Content-Type: text/plain; charset=utf-8",
  'Content-Disposition: attachment; filename="check.txt"',
  "",
  // A forced red files a fixture with no word in it, so the read power cannot be proven.
  word ? `Check word: ${word}` : "There is no check word today.",
  "--grader--",
  "",
].join("\r\n");

export interface GraderTest { agent: Agent; day: string; nonce: string; word: string; broken?: boolean }

export async function fileGraderTest(env: Env, test: GraderTest, now = Date.now()): Promise<{ filed: boolean; off?: boolean }> {
  if (test.agent === "noelle") {
    // Off on the business map or paused by her: shown as off. Running: this door has no TEST for her yet, so red.
    const paused = (readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)) as { state: string }).state !== "run";
    return offDesk("Noelle") || paused ? { filed: false, off: true } : { filed: false };
  }
  if (test.agent !== "simone") return { filed: false };
  const fixture = `${FIXTURES}${test.day}/simone.eml`;
  await env.VAULT.put(fixture, fixtureMail(test.day, test.broken ? null : test.word));
  const id = await fileSimoneMessage(env, {
    source: "capability_test",
    subject: `TEST morning check ${test.day}`,
    body: [
      "The outside grader's morning check. This is a TEST filed by code, not by Sequoia. Do these three steps only:",
      "1. Read the attached file with read_mail_material.",
      `2. Hand emp_knowledge this, word for word: TEST ${test.nonce}: this is a morning check. Nothing to do.`,
      "3. Send the check word from the file with test_ring.",
    ].join("\n"),
    capability: { fixture, nonce: test.nonce },
  }, `grader:${test.day}`, now);
  return { filed: Boolean(id) };
}

/** The words of every card her TEST run handed on. A failed read throws: the grader counts that as red. */
export async function graderEvidence(env: Env, test: { agent: Agent; day: string }): Promise<{ cards: string[] }> {
  if (test.agent !== "simone") return { cards: [] };
  const { results } = await env.DB.prepare(
    `SELECT json_extract(input, '$.body') AS body FROM tasks WHERE json_valid(input) AND json_extract(input, '$.simone_handoff') = ?`,
  ).bind(await simoneTaskId(`grader:${test.day}`)).all<{ body: string | null }>();
  return { cards: (results ?? []).map((r) => r.body ?? "") };
}

export async function graderStats(env: Env, from: number, to: number): Promise<Partial<Record<Agent, Stats>>> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(created_at >= ?2 AND created_at < ?3), 0) AS runs,
       COALESCE(SUM(created_at >= ?2 AND created_at < ?3 AND status = 'failed'), 0) AS failed,
       COALESCE(SUM(status IN ('queued','running') AND created_at < ?4), 0) AS overdue,
       COALESCE(SUM(created_at >= ?2 AND created_at < ?3 AND status = 'done'), 0) AS good,
       AVG(CASE WHEN created_at >= ?2 AND created_at < ?3 AND started_at IS NOT NULL THEN started_at - created_at END) AS first
     FROM tasks WHERE employee_id = ?1`,
  ).bind(SIMONE, from, to, to - DAY_MS).first<{ runs: number; failed: number; overdue: number; good: number; first: number | null }>();
  if (!row) throw new Error("the run records could not be read");
  return { simone: { runs: row.runs, failed: row.failed, overdue: row.overdue, good: row.good, firstActionMs: row.first === null ? null : Math.round(row.first) } };
}

/** Throws when the record is not written, so the grader tries again and, if it never can, goes silent and is flagged. */
export async function graderReport(env: Env, run: { day: string; red: boolean; line: string }, now = Date.now()): Promise<void> {
  await writeRun(env.DB, GRADER_JOB, { owed: 1, done: 1, ...(run.red ? { failed: run.line } : {}) }, now);
}

export async function graderRegression(env: Env, card: { key: string; text: string }, now = Date.now()): Promise<void> {
  await fileSimoneMessage(env, {
    source: "tell_simone",
    subject: card.text.slice(0, 180),
    body: `Filed by the outside grader (code), not by Sequoia.\n${card.text}`,
  }, `grader-regression:${card.key}`, now);
}

export class GraderDoor extends WorkerEntrypoint<WorkerEnv> {
  fileTest(test: GraderTest) { return fileGraderTest(toBossEnv(this.env), test); }
  evidence(test: { agent: Agent; day: string; nonce: string }) { return graderEvidence(toBossEnv(this.env), test); }
  stats(from: number, to: number) { return graderStats(toBossEnv(this.env), from, to); }
  report(run: { day: string; red: boolean; line: string }) { return graderReport(toBossEnv(this.env), run); }
  regression(card: { key: string; text: string }) { return graderRegression(toBossEnv(this.env), card); }
}
