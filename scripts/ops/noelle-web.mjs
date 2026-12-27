#!/usr/bin/env node
/**
 * NOELLE'S SIGNED-IN BROWSER (her ask 9 Dec 2026: "fix the browser shit show"), behind her broker's `web` verb:
 *
 *   noelle-tool web <account> <steps.json>
 *
 * <account> is one of her accounts in src/shared/boss/agentBrowser.json (google-flow, youtube-studio, pinterest);
 * <steps.json> is a list of at most WEB_STEPS steps, each Simone's browser shape: {"action":"open","url":…},
 * {"action":"read"}, or {"action":"click"|"type"|"select"|"upload","target":{role,name}|{label}|{text},"value":…,
 * "effect":"ordinary"|"submit"|…}. An upload's value is the full path of her own work file (UPLOAD_ROOTS). One call is
 * one browser: the steps of one task go in one file.
 * It runs outside her sandbox (the broker starts it, plain node, no vault), on her own profile noelle-web, which only
 * Sequoia signs into (npm run browser:signin -- noelle). The engine and every hard stop are simone-browser.mjs's:
 * a password or code, a CAPTCHA, a card or payment, a terms box, public posting or deleting stop the step with its link
 * for Sequoia; a signed-out account stops with its sign-in link; only the named account's pages open (Reddit is never hers: Sequoia presses Post in her
 * own Chrome, spry brain 29 Nov 2026). Nothing spends money. Exit 0 only when every step answered.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { accountFor, agentBrowser } from "./lib/agent-accounts.mjs";
import { createSimoneBrowser } from "./lib/simone-browser.mjs";

export const WEB_STEPS = 100;
/** The folders an upload may come from: her own home and the video maker's finished files. */
export const UPLOAD_ROOTS = Object.freeze(["Work/noelle", "Work/yt-comparison/output", "Work/yt-comparison/clips", "Work/yt-comparison/assets"]
  .map((p) => join(homedir(), p)));
const stop = (code, why) => ({ code: 2, out: `NAMED STOP [${code}] ${why}\nOUTPUT 0` });

/** [account, stepsText] → { account, steps } or a refusal. Pure. */
export function parseWeb(accountId, stepsText) {
  const account = agentBrowser("noelle").accounts.find((a) => a.id === accountId);
  if (!account) return stop("WEB_ACCOUNT", `"${String(accountId).slice(0, 40)}" is not one of your accounts (${agentBrowser("noelle").accounts.map((a) => a.id).join(", ")})`);
  let steps;
  try { steps = JSON.parse(stepsText); } catch { return stop("WEB_STEPS", "the steps file is not JSON"); }
  if (!Array.isArray(steps) || !steps.length || steps.length > WEB_STEPS) return stop("WEB_STEPS", `the steps file is a list of 1-${WEB_STEPS} steps`);
  for (const s of steps) {
    if (s?.action === "open" && accountFor("noelle", s.url)?.id !== account.id) return stop("WEB_OTHER_ACCOUNT", `every page opened belongs to ${account.id}`);
  }
  return { account, steps };
}

export async function runWeb(args, { browser } = {}) {
  const [accountId, file] = args;
  let text;
  try { text = readFileSync(file, "utf8"); } catch { return stop("WEB_STEPS", "the steps file could not be read"); }
  const want = parseWeb(accountId, text);
  if (want.code) return want;
  const b = browser ?? createSimoneBrowser({ agent: "noelle", onlyAccounts: true, uploadRoots: [...UPLOAD_ROOTS] });
  const lines = [];
  try {
    for (const [i, step] of want.steps.entries()) {
      const r = await b.handle(step);
      lines.push(JSON.stringify({ step: i + 1, ...r })); // the page: capped and fenced by the browser
      if (!r.ok) {
        const why = r.tell_sequoia ?? `${r.code}${r.detail ? `: ${r.detail}` : ""}`;
        return { code: 2, out: `${lines.join("\n")}\nNAMED STOP [${r.stop ?? r.code}] step ${i + 1}: ${why}\nOUTPUT ${i}` };
      }
    }
  } finally { await b.close(); }
  return { code: 0, out: `${lines.join("\n")}\nOUTPUT ${want.steps.length} steps on ${want.account.id}` };
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await runWeb(process.argv.slice(2)).catch((e) => stop("WEB_FAILED", String(e?.message ?? e).split("\n")[0].slice(0, 200)));
  console.log(r.out);
  process.exit(r.code);
}
