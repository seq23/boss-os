#!/usr/bin/env node
/**
 * Before every Marketplace listings run (~/bin/pnp-listings.sh): find the newest real-work photos
 * and clips, print one line Camille's run reads, and — when nothing new has come in for 30 days
 * and Valerie has not been asked in the last 30 days — email Valerie (hello@porchandparty901.com)
 * asking for her latest porch/party camera-roll photos with the direct P&P Studio upload link
 * (owner ruling, 8 Dec 2026; kills the 1 Nov 2026 "never Valerie" rule; rule is in
 * src/shared/boss/pnp/photoAsk.mjs).
 *
 * Read-only on both sources (P&P Studio's D1 and the P&P admin's D1). Prints only dates and counts,
 * never a file name, customer or address.
 *   exit 0  the line was printed (asked, or not due, with why)
 *   exit 2  NAMED STOP [PNP_PHOTOS_NOT_READ] or [PNP_PHOTO_ASK_SEND_FAILED]
 * Flags: --dry-run (decide and print, send and write nothing).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { photoAskDue, photoAskEmail, STUDIO_PHOTOS_SQL, d1Time } from "../../src/shared/boss/pnp/photoAsk.mjs";
import { sendAsEmployee } from "./notify.mjs";
import { d1Query } from "./lib/scorecard-readers.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const GH = path.join(os.homedir(), "GitHub");
const STATE = path.join(os.homedir(), ".boss-os", "pnp-photo-ask", "photo-ask.json");  // its own small folder: the cloud run carries it both ways
const SOURCES = [
  { name: "P&P Studio uploads", cwd: path.join(GH, "creator-studios"), db: "creator-studios-sample1-db",
    sql: STUDIO_PHOTOS_SQL },
  { name: "P&P admin job photos", cwd: path.join(GH, "p-n-p"), db: "pnp-admin",
    sql: "SELECT COUNT(*) AS n, MAX(created_at) AS newest FROM (SELECT created_at FROM checklist_photos UNION ALL SELECT created_at FROM inventory_photos)" },
];

async function read(src) {
  try {
    let r;
    if (process.env.BOSS_OS_CLOUD_RUN === "1" || (!fs.existsSync(src.cwd) && process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN)) {
      const rows = await d1Query({ env: process.env, fetch }, src.db, src.sql);
      r = rows?.[0];
    } else {
      const out = execFileSync("npx", ["wrangler", "d1", "execute", src.db, "--remote", "--json", "--command", src.sql],
        { cwd: src.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 90_000 });
      r = JSON.parse(out)?.[0]?.results?.[0];
    }
    if (!r) return { ...src, error: "no result" };
    return { ...src, n: Number(r.n ?? 0), newest: d1Time(r.newest) };
  } catch (e) {
    return { ...src, error: String(e?.message ?? e).split("\n")[0].slice(0, 120) };
  }
}

/**
 * The letter as `photoAskEmail` designed it, HTML and all, never rebuilt by her email layout (which made the
 * greeting a headline and the sign-off a bullet). Nobody approved the words: the send door wants the AI line last.
 */
export function sendPhotoAsk({ to, subject, text, html }, send = sendAsEmployee) {
  return send("Noelle", { alert: "owner-question", approval: "none", to, subject, prelaid: { subject, text, html, refs: [], layout: "note" } });
}

async function main() {
  const DRY = process.argv.includes("--dry-run");
  const now = Date.now();
  const got = await Promise.all(SOURCES.map(read));
  const ok = got.filter((g) => !g.error);
  if (!ok.length) {
    console.log(`NAMED STOP [PNP_PHOTOS_NOT_READ]: neither photo source could be read (${got.map((g) => `${g.name}: ${g.error}`).join("; ")}); nothing was asked.`);
    process.exit(2);
  }
  const newestOf = ok.map((g) => g.newest).filter((x) => x !== null);
  const newest = newestOf.length ? Math.max(...newestOf) : null;
  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { state = {}; }
  const lastAsked = state.last_asked ? Date.parse(state.last_asked) : null;
  const due = photoAskDue({ newest, lastAsked, now });
  const day = (t) => (t === null ? "none" : new Date(t).toISOString().slice(0, 10));
  const where = got.map((g) => (g.error ? `${g.name}: not read` : `${g.name}: ${g.n} on file, newest ${day(g.newest)}`)).join("; ");

  if (due.ask && !DRY) {
    const email = photoAskEmail({ days: due.days, now });
    const sent = await sendPhotoAsk(email);
    if (!sent.ok) {
      console.log(`NAMED STOP [PNP_PHOTO_ASK_SEND_FAILED]: could not email ${email.to} (${sent.error}); state not updated.`);
      process.exit(2);
    }
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify({ last_asked: new Date(now).toISOString(), days: due.days, to: email.to, id: sent.id ?? null }, null, 2));
  }
  const askStatus = due.ask
    ? (DRY ? `due (dry run, would email ${photoAskEmail({ days: due.days }).to})` : `emailed ${photoAskEmail({ days: due.days }).to}`)
    : "not due";
  console.log(`Newest real work: ${where}. Valerie photo ask: ${askStatus} (${due.why}).`);
  console.log(owedLines(got.length, "photo sources read"));
  console.log(outputLine(ok.length, "photo sources read"));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(`NAMED STOP [PNP_PHOTO_ASK_FAILED]: ${err?.message ?? err}`);
    process.exit(2);
  });
}
