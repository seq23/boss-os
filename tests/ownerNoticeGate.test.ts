/**
 * NO NEW WAY TO TELL HER SOMETHING STOPPED (owner, 27 Dec 2026: "it should only reach me if simone
 * cant fixi t"). A stop, a failure or a missing setting is a row in `boss_task_notices`, which Simone
 * works first and `scripts/ops/task-notices.mjs` sends only through `noticeGate.mjs`. This test holds
 * every file that can send mail to one declared route, so a new sender cannot skip the gate unseen.
 * The counts are lines that send, not a size of any text.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isScanned, sendLines } from "../scripts/ops/lib/send-sites.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** `gated:` held for Simone first. `at once:` reaches her at once, and why. `not a stop:` not that kind of mail. */
const ROUTES: Record<string, [calls: number, route: string]> = {
  "scripts/ops/task-notices.mjs": [1, "gated: the one sender of every held stop, failure and missing setting"],

  "scripts/ops/errand-reminders.mjs": [6, "at once: a quiet Mac, only she can wake it; the other five are reminders and digests, not stops"],
  "scripts/ops/kdp-new-title.mjs": [1, "at once: only the stops only she can clear (HER_STOPS, her Amazon account); the rest open a repair and send nothing"],
  "scripts/ops/kdp-surface-report.mjs": [3, "at once: an ask only she can do in her Amazon account; a blocked run sends nothing"],
  "scripts/ops/repo-change.mjs": [6, "at once: a DNS record only she can add; stops are held for Simone, and plan, done and preview mail are not stops"],
  "scripts/ops/risk-watch.mjs": [1, "at once: money at risk; a check that could not run opens a repair instead"],
  "src/worker/boss/agents/heartbeat.ts": [2, "at once: Simone or Noelle herself is down or stuck, so nobody could try first"],
  "src/worker/boss/mail/alertSend.ts": [2, "at once: the transport for the heartbeat's alerts, the passkey notice and the setup-code notice only"],
  "src/worker/boss/agentBridge/passkeyNotice.ts": [2, "at once: a passkey was saved for bridge approvals, and if she did not add it nobody but her can act; and ten wrong setup codes, where someone with her passcode is guessing the code and only she can change the passcode"],

  "src/worker/index.ts": [1, "not a stop: the answer to mail she just sent"],
  "src/worker/boss/mail/history.ts": [1, "not a stop: the transport for that answer"],
  "scripts/ops/simone-commands.mjs": [5, "not a stop: errands sent outward on her word, and the answers to her own asks"],
  "scripts/ops/notify.mjs": [4, "not a stop: the shared transport and the hand-run note"],
  "scripts/ops/lib/duty-kit.mjs": [1, "not a stop: the shared transport for duty mail"],
  "src/worker/boss/commands/google.ts": [2, "not a stop: mail Simone sends on her word"],
  "src/worker/boss/outreach/gmail.ts": [2, "not a stop: outreach to other people"],
  "src/worker/boss/routes/lpTap.ts": [1, "not a stop: her tap sending her own draft"],
  "scripts/ops/buyer-hunt.mjs": [1, "not a stop: the week's finds; a source that failed exits 3 for a repair"],
  "scripts/ops/daily-briefing-mail.mjs": [1, "not a stop: the briefing"],
  "scripts/ops/lib/simone-publish.mjs": [1, "not a stop: a first post's yes, and what was posted"],
  "scripts/ops/tiktok-load.mjs": [1, "at once: only a person can browse a new TikTok account"],
  "scripts/ops/lp-outcomes.mjs": [1, "not a stop: the outcomes report"],
  "scripts/ops/lp-prospects.mjs": [1, "not a stop: outreach to prospects"],
  "scripts/ops/lp8-drip.mjs": [1, "not a stop: outreach to prospects"],
  "scripts/ops/meeting-prep.mjs": [3, "not a stop: meeting prep and catch-ups"],
  "scripts/ops/noelle-weekly.mjs": [3, "not a stop: launch cards and post ideas for a yes"],
  "scripts/ops/people-worth-a-call.mjs": [1, "not a stop: a weekly list"],
  "scripts/ops/pnp-photo-ask.mjs": [1, "not a stop: an ask for photos"],
  "scripts/ops/practice-nudges.mjs": [1, "not a stop: a practice nudge"],
  "scripts/ops/rest-guard.mjs": [1, "not a stop: a rest note"],
  "scripts/ops/spry-weekly.mjs": [1, "not a stop: the weekly edition"],
  "scripts/ops/your-day.mjs": [1, "not a stop: the morning email"],
  "scripts/ops/youtube-comment-watch.mjs": [3, "not a stop: the comment digest and its receipt"],
};

const ADVICE =
  "A new send that tells her something stopped, failed or lacks a setting must be held in boss_task_notices so Simone tries first. " +
  "Then declare the file and its count in ROUTES.";

/** What is out of step between the sends found and the routes declared. */
function undeclared(found: Record<string, number>, routes: typeof ROUTES = ROUTES): string[] {
  const files = new Set([...Object.keys(found), ...Object.keys(routes)]);
  return [...files].sort().flatMap((f) => (found[f] ?? 0) === (routes[f]?.[0] ?? 0) ? [] : [`${f}: ${found[f] ?? 0} send line(s), ${routes[f]?.[0] ?? 0} declared`]);
}

function scan(): Record<string, number> {
  const found: Record<string, number> = {};
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n");
  for (const f of files) {
    if (!isScanned(f) || !existsSync(ROOT + f)) continue;
    const n = sendLines(readFileSync(ROOT + f, "utf8")).length;
    if (n) found[f] = n;
  }
  return found;
}

describe("every send in Boss OS has a declared route", () => {
  it("no file sends without saying whether Simone tries first", () => {
    expect(undeclared(scan()), ADVICE).toEqual([]);
  });

  it("goes red on a new sender, a new send in a known file, and a helper handed on under another name", () => {
    const found = scan();
    const added = {
      ...found,
      "scripts/ops/new-watcher.mjs": sendLines('await sendAsEmployee("Kendra", { subject: "A job stopped" });').length,
      "scripts/ops/your-day.mjs": found["scripts/ops/your-day.mjs"]! + 1,
    };
    expect(undeclared(added)).toEqual(["scripts/ops/new-watcher.mjs: 1 send line(s), 0 declared", "scripts/ops/your-day.mjs: 2 send line(s), 1 declared"]);
    expect(sendLines("export function watch({ send = sendAsEmployee } = {}) {}")).toEqual([1]);
    expect(sendLines("// sendAsEmployee(\nexport async function sendAsEmployee(who, msg) {}")).toEqual([]);
  });

  it("holds the one gated sender to the gate", () => {
    const sender = readFileSync(`${ROOT}scripts/ops/task-notices.mjs`, "utf8");
    expect(sender).toMatch(/from "[^"]*noticeGate\.mjs"/);
    expect(Object.entries(ROUTES).filter(([, [, how]]) => how.startsWith("gated:")).map(([f]) => f)).toEqual(["scripts/ops/task-notices.mjs"]);
  });
});
