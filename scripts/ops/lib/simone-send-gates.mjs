/**
 * THE CHECK ON HER MAC FOR ONE OF SIMONE'S BUSINESS EMAILS (25 Dec 2026). The Worker hands over the
 * exact words it will not send without them (src/worker/boss/agents/gatedSend.ts); this reads the live
 * brain, runs the send gates that already exist (`~/bin/pov-gates.mjs send-gates`: expert, quality,
 * buyer, legal) on the subject and words, and asks her NeverBounce about a new recipient.
 *
 * The model never sees the check and cannot give the answer. Anything that could not be read or run is
 * "UNKNOWN" or not valid, never a pass.
 */
import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { playbookFrom } from "../noelle-linkedin.mjs";
import { liveBrainMd } from "../noelle-weekly.mjs";
import { scratchDir } from "./private-dir.mjs";

/** Four model reads, each with one retry: longer than this and nothing is sent. */
export const GATES_TIMEOUT_MS = 30 * 60_000;

/** The plan lanes the gates read on (seq-bin pov-gates.mjs). */
const CHECK_LANES = ["claude", "codex"];

/**
 * IS A PLAN LANE WORTH TRYING (30 Dec 2026). The lane runner in ~/bin notes a spent lane as "<until, seconds>\t<why>"
 * in this folder. False only when every lane's note says it is still spent, so a waiting email is not
 * checked against a spent plan. No note, or one that cannot be read, is worth a try: the check itself
 * answers UNKNOWN if the lane turns out spent, and the email goes on waiting.
 */
export async function planRoom({ dir = process.env.AI_RUN_COOLDOWN_DIR || join(homedir(), ".boss-os", "lane-cooldown"), now = Date.now() } = {}) {
  for (const lane of CHECK_LANES) {
    const note = await readFile(join(dir, lane), "utf8").catch(() => "");
    if (!(Number(note.split("\t")[0]) * 1000 > now)) return true;
  }
  return false;
}

/** One run of the send gates on one post -> { verdict, why }. A PASS needs both the record and exit 0. */
export async function runSendGates(post, { bin = join(homedir(), "bin", "pov-gates.mjs"), spawnImpl = spawn, timeoutMs = GATES_TIMEOUT_MS } = {}) {
  // The record is the verdict a send is held to: never in a folder a jailed program can write.
  const dir = scratchDir("simone-gates-");
  try {
    const file = join(dir, "post.json");
    const out = join(dir, "record.json");
    await writeFile(file, JSON.stringify(post), { mode: 0o600 });
    // Never spawnSync: the run's other tool calls are answered while the gates read.
    const code = await new Promise((resolve) => {
      const child = spawnImpl(process.execPath, [bin, "send-gates", "--file", file, "--out", out], {
        stdio: "ignore", timeout: timeoutMs, killSignal: "SIGKILL",
      });
      child.on("error", () => resolve(null));
      child.on("close", (status) => resolve(status));
    });
    const record = JSON.parse(await readFile(out, "utf8"));
    if (typeof record?.verdict !== "string") return { verdict: "UNKNOWN", why: "the gates wrote no verdict" };
    if (record.verdict === "PASS" && code !== 0) return { verdict: "UNKNOWN", why: "the gates did not finish cleanly" };
    return { verdict: record.verdict, why: String(record.why ?? "") };
  } catch {
    return { verdict: "UNKNOWN", why: "the gates did not run to the end" };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Her NeverBounce on the one address -> { valid, why }. Only "valid" is valid; no key means not checked. */
export async function neverBounceSaysValid(email, { env = process.env, check } = {}) {
  const run = check ?? (await import("../lp-prospects.mjs")).neverBounceCheck;
  if (!check && !env.NEVERBOUNCE_API_KEY) return { valid: false, why: "no NeverBounce key in this run, so the address was not checked" };
  const { verdicts } = await run([email], { key: env.NEVERBOUNCE_API_KEY });
  const result = verdicts.find((v) => v.email === email.toLowerCase())?.result;
  return result === "valid" ? { valid: true, why: "" } : { valid: false, why: `NeverBounce says ${result ?? "nothing"} about the address` };
}

/** The Worker's check -> the answer it takes back as `gate`. */
export async function outreachGate(check, { gates = runSendGates, verify = neverBounceSaysValid, brain = liveBrainMd, env = process.env } = {}) {
  const sha256 = check?.sha256;
  const not = (why, verdict = "UNKNOWN") => ({ sha256, verdict, address_valid: false, why });
  try {
    const { business, to, subject, text } = check;
    let verdict = "NOT_RUN";
    if (check.run_gates) {
      const md = await brain(business.brain, env);
      const playbook = md ? playbookFrom(md) : null;
      if (!playbook) return not(`the ${business.brain} brain could not be read, or has no Voice, Settled decisions and Growth`);
      const answer = await gates({
        channel: "email",
        business: business.label,
        dest: "email",
        dest_name: "one named recipient, by email",
        rules: "",
        text: `SUBJECT: ${subject}\n\n${text}`,
        photo: null,
        playbook,
        facts: `- It goes to one recipient, from ${check.sender ?? "Simone"}, the owner's AI assistant, for ${business.label}.`,
        expert: `a deliverability and compliance veteran who owns ${business.label}'s outreach`,
        expert_card: "copy-outreach",
        buyer: `${business.buyer}, reading it in a full inbox`,
      });
      // Not passed: no NeverBounce credit is spent on words that will not be sent.
      if (answer?.verdict !== "PASS") return not(String(answer?.why ?? "no reason given"), String(answer?.verdict ?? "UNKNOWN"));
      verdict = "PASS";
    }
    if (!check.verify_address) return { sha256, verdict, address_valid: false, why: "" };
    const address = await verify(to, { env });
    return { sha256, verdict, address_valid: address?.valid === true, why: address?.why ?? "" };
  } catch {
    return not("the check could not be run");
  }
}
