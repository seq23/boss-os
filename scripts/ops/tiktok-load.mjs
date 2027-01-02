#!/usr/bin/env node
/**
 * Load one finished TikTok video through Boss OS (the only way a TikTok reaches Buffer).
 *
 *   npm run vault:run -- node scripts/ops/tiktok-load.mjs <video.mp4> <record.json>
 *
 * record.json: { "account": "DW1", "script": "DW-001", "format": "hand-and-chat", "madeWithAi": true,
 *                "dueAt": "2027-01-05T15:00:00Z", "caption": "We make Dream Wedding.\n...\nMade with AI" }
 * "manual": true instead of dueAt records a video a person will post by hand. Exit 0 only when Boss OS has it.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { askToBrowse } from "./lib/tiktok-browse.mjs";
import { bossMachine } from "./noelle.mjs";
import { ownerTo, sendAsEmployee } from "./notify.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const stop = (why) => { console.error(`NAMED STOP [TIKTOK_NOT_LOADED] ${why}`); process.exit(1); };

const [video, recordPath] = process.argv.slice(2);
if (!video || !recordPath) stop("usage: tiktok-load.mjs <video.mp4> <record.json>");
const { BOSS_PASSCODE: passcode, BOSS_JOB_KEY: jobKey } = process.env;
if (!passcode || !jobKey) stop("BOSS_PASSCODE and BOSS_JOB_KEY are not set (run it through vault:run)");

const record = await readFile(recordPath, "utf8").catch(() => stop(`cannot read ${recordPath}`));
const bytes = await readFile(video).catch(() => stop(`cannot read ${video}`));

const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode, jobKey: jobKey }) });
const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
if (!unlock.ok || !cookie) stop(`Boss OS refused the sign-in (${unlock.status})`);

const form = new FormData();
form.set("file", new Blob([bytes], { type: "video/mp4" }), path.basename(video));
form.set("record", record);
const res = await fetch(`${ORIGIN}/api/boss/growth/tiktok/load`, { method: "POST", headers: { cookie }, body: form }).catch((err) => stop(`no answer (${err.message}). Run it again: it looks in Buffer first and never sends a video twice`));
const body = await res.json().catch(() => null);
if (body?.ask) {
  const sent = await askToBrowse(body.ask, { api: (method, route) => bossMachine()(method, route), to: ownerTo(), send: (who, msg) => sendAsEmployee(who, { ...msg, alert: "owner-question" }), mark: (account) => fetch(`${ORIGIN}/api/boss/growth/tiktok/browse-asked`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ account }) }) });
  console.error(sent.ok ? `The browsing ask for ${body.ask.account} was emailed${sent.marked ? "" : ", but Boss OS did not record it, so the next load sends it again"}` : `The browsing ask was NOT emailed (${sent.error}). Run it again`);
}
if (!res.ok || !body?.ok) stop(body?.error ?? `Boss OS answered ${res.status}. Run it again: it looks in Buffer first and never sends a video twice`);
console.log(JSON.stringify(body.data));
