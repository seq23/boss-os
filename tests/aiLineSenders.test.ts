/**
 * EVERY FILE THAT SENDS MAIL SAYS WHOSE WORDS LEAVE IT (1 Jan 2027). HOW IT BREAKS: a new sender
 * arrives, writes to somebody outside with an agent's words, and nobody ever put the AI line on it.
 * It decides nothing about what any email means: it is the list of send files, one class each, and a
 * file that writes an agent's words to others must call the line's code, or hand the finished letter to the
 * send door with its approval. What actually leaves each lane is proven in tests/aiLine.test.ts.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isScanned, sendLines } from "../scripts/ops/lib/send-sites.mjs";

const ROOT = new URL("..", import.meta.url).pathname;

/** An agent's words can reach somebody other than her or her partner: the line is on them, and this call puts or holds it. */
const AGENT: Record<string, string> = {
  "src/worker/boss/commands/google.ts": "aiLineProblem(input)",
  "src/worker/boss/outreach/gmail.ts": "aiLineProblem(",
  "scripts/ops/notify.mjs": "aiLineProblem(",
  "scripts/ops/simone-commands.mjs": "postErrandMail(errandMail(",
  "scripts/ops/errand-reminders.mjs": 'approval: row.lane === "sequoia" ? null : "none"',
  "scripts/ops/noelle-weekly.mjs": 'approval: "none"',
  "scripts/ops/pnp-photo-ask.mjs": 'approval: "none"',
  // Posts to the business's own site, which sends: no send helper of ours, so the scan cannot see it.
  "scripts/ops/pnp-corporate-outreach.mjs": "aiLineProblem(",
};
/** Words she approved, sent in her own name: no line. */
const HERS = ["scripts/ops/lp8-drip.mjs", "scripts/ops/lp-prospects.mjs", "src/worker/boss/routes/lpTap.ts"];
/** Mail to her or her partner only, or the answer to mail she just sent: no line. */
const OWNER = [
  "scripts/ops/buyer-hunt.mjs", "scripts/ops/daily-briefing-mail.mjs", "scripts/ops/kdp-new-title.mjs",
  "scripts/ops/kdp-surface-report.mjs", "scripts/ops/lib/duty-kit.mjs", "scripts/ops/lib/simone-publish.mjs",
  "scripts/ops/lp-outcomes.mjs", "scripts/ops/meeting-prep.mjs", "scripts/ops/people-worth-a-call.mjs",
  "scripts/ops/practice-nudges.mjs", "scripts/ops/repo-change.mjs", "scripts/ops/rest-guard.mjs",
  "scripts/ops/risk-watch.mjs", "scripts/ops/spry-weekly.mjs", "scripts/ops/task-notices.mjs",
  "scripts/ops/tiktok-load.mjs",
  "scripts/ops/your-day.mjs", "scripts/ops/youtube-comment-watch.mjs",
  "src/worker/boss/agentBridge/passkeyNotice.ts", "src/worker/boss/agents/heartbeat.ts",
  "src/worker/boss/mail/alertSend.ts", "src/worker/boss/mail/history.ts", "src/worker/index.ts",
];
const CLASSED = new Set([...Object.keys(AGENT), ...HERS, ...OWNER]);
/** The one agent sender the shared scan cannot see. */
const UNSCANNED = "scripts/ops/pnp-corporate-outreach.mjs";

function senders(): string[] {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n");
  return files.filter((f) => isScanned(f) && existsSync(ROOT + f) && sendLines(readFileSync(ROOT + f, "utf8")).length > 0);
}
const outOfStep = (found: string[]) => [
  ...found.filter((f) => !CLASSED.has(f)).map((f) => `${f}: sends, and has no class`),
  ...[...CLASSED].filter((f) => f !== UNSCANNED && !found.includes(f)).map((f) => `${f}: classed, and sends nothing`),
];

describe("the AI line: every send file is classed", () => {
  it("no file sends without saying whose words leave it", () => {
    expect(outOfStep(senders())).toEqual([]);
    expect(CLASSED.size).toBe(Object.keys(AGENT).length + HERS.length + OWNER.length); // one class each
  });

  it("goes red on a new sender", () => {
    expect(outOfStep([...senders(), "scripts/ops/new-watcher.mjs"])).toEqual(["scripts/ops/new-watcher.mjs: sends, and has no class"]);
  });

  it("every file that carries an agent's words out calls the line's code", () => {
    const without = Object.entries(AGENT).filter(([f, call]) => !readFileSync(ROOT + f, "utf8").includes(call)).map(([f]) => f);
    expect(without).toEqual([]);
  });
});
