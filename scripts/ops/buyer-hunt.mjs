/**
 * THE BUYER HUNT — start from what she has to SELL and go looking for the other side.
 *
 * Owner, 10 September 2026, on what she wants added: candidates from her own inbox — "principals who
 * have wanted a comparable name at a comparable size" — and candidates from the world: "look thru
 * filings or whatever to find out if they are holders of similar companies and if they can afford to
 * write a check for a deal the size i have".
 *
 * IT ADDS, IT DOES NOT REPLACE. `npm run capital:match` is untouched. That runs the cross — two
 * people in her mailbox who can trade with each other today — and this runs the opposite direction,
 * from her book outward. Replacing one with the other would trade a working surface for a new one.
 *
 * ─── THE BAR, IN HER WORDS ─────────────────────────────────────────────────
 *
 *   "if she comes up empty handed its fine. better than giving me trash."
 *
 * So EVERY candidate carries its evidence — the accession number of a filing, or the sentence out of
 * an email — the way the revival list already does. A name with no citation is not printed at any
 * confidence. Zero results with a stated method is a good week, and the empty render says what was
 * searched so that a miss is a fact rather than a shrug.
 *
 * ─── 13F IS NEARLY USELESS HERE. N-PORT IS THE ONE THAT WORKS. ─────────────
 *
 * CONFIRMED against EDGAR full-text search on 10 Sep 2026, not assumed — the counts are the reason
 * this file queries what it queries, and they are stark:
 *
 *     name        NPORT-P   13F-HR
 *     Anthropic       663        0
 *     OpenAI          464        0
 *     ByteDance       595        0
 *     Kalshi           10        0
 *     Erebor            3        0
 *
 * Form 13F covers section 13(f) securities — exchange-traded equities. Her entire book is private,
 * so 13F is structurally blind to all of it and returns nothing for every single name. N-PORT is
 * filed monthly by registered funds and reports EVERY position including private ones, with a
 * dollar mark and a percentage of net assets. That is how Fidelity's, T. Rowe's, BlackRock's and
 * ARK Venture's positions in exactly her names become public and citable.
 *
 * ─── WHAT A HOLDER IS AND IS NOT ───────────────────────────────────────────
 *
 * A fund holding Anthropic is NOT a buyer. It is evidence of three things a buyer needs and most
 * names do not have: a mandate that permits private paper, an existing position in this specific
 * issuer, and — from `totAssets` on the same filing — a balance sheet that can or cannot absorb the
 * size she has out. That is the honest claim, and it is the claim the output makes.
 *
 * ─── COMPLIANCE. NOT OPTIONAL. ─────────────────────────────────────────────
 *
 * She is a registered representative of Rainmaker Securities, a FINRA broker-dealer. THIS PRODUCES A
 * LIST FOR HER. It does not contact anybody, it does not draft outreach to a stranger, and it sends
 * only to her own address, from monique@sequoiataylor.com, never from spry.vc — asserted on every
 * build by `validate:no-spry-sender`.
 *
 *   npm run capital:buyers                       # from the current book
 *   npm run capital:sellers -- --asset OpenAI --size 1000000000   # the other direction
 *   npm run capital:buyers -- --book ./book.txt  # from a book in her own words
 *   npm run capital:buyers -- --asset Anthropic --size 2000000000
 *   npm run capital:buyers -- --send             # ...and email it to her
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseLiveBook, describeLot } from "../../src/shared/boss/intake/liveBook.mjs";
import { resolveIssuers } from "./lib/deal-reading.mjs";
import { assignedSearch, assetKey, atHerBrokerage, keyOfInterest } from "./interest-match.mjs";
import { namesOnce, sendAsEmployee, ownerTo } from "./notify.mjs";
import { loadContacts, reachFor } from "./lib/reach.mjs";
import { researchLot, renderFilings, renderReach, recordFound } from "./filing-hunt.mjs";
import { mirrorOrStop } from "./lib/book-mirror.mjs";
import { herLots } from "./lib/her-lots.mjs";
import { gmailUrl } from "./interest-grid.mjs";
import { orderLots, peopleFor, fundsFor, buildHuntEmail, huntTitle } from "./lib/side-hunt.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";

const DIR = process.env.BOSS_OS_CAPITAL_DIR ?? path.join(os.homedir(), ".boss-os", "capital");
const LEDGER = path.join(DIR, "ledger.json");
const BOOK_TEXT = path.join(DIR, "book.txt");
const SUPPRESS = path.join(DIR, "not-this-person.json");
const WRONG_FILE = path.join(DIR, "wrong.json");

const ARGS = process.argv.slice(2);
const argOf = (n) => { const i = ARGS.indexOf(`--${n}`); return i === -1 ? null : ARGS[i + 1] ?? null; };
const SEND = ARGS.includes("--send");
/*
 * `--email` IS THE WEEKLY EMAIL (owner, 1 Nov 2026): Tuesday "Buyers for what you're selling", Thursday
 * "Sellers for what your LPs want to buy" (`seller-hunt.mjs`). Separate from `--send`, because a hunt
 * she asked for by email (`--from-boss`) re-runs this file with `--send` and must still land on her
 * card only, never as a second email.
 */
const EMAIL = ARGS.includes("--email");
const ONE_ASSET = argOf("asset");
const ONE_SIZE = Number(argOf("size") ?? 0);

/**
 * ─── WHICH SIDE IS BEING HUNTED ────────────────────────────────────────────
 *
 * `--side buy` (the default, and everything this file did before) hunts BUYERS for what she holds.
 * `--side sell` hunts SELLERS for something she wants — "please help me find a seller of $1B+ of
 * OpenAI shares", her own words on 12 September 2026.
 *
 * THE EDGAR HALF IS UNCHANGED AND THAT IS THE POINT. A fund that reports a position in OpenAI is
 * evidence of the same three things either way: a mandate that permits private paper, an existing
 * position in this specific issuer, and a balance sheet. A holder is a plausible seller exactly as
 * it is a plausible buyer — what changes is the ARITHMETIC. Hunting a buyer asks "can they absorb
 * this?" against total net assets; hunting a seller asks "do they HAVE this?" against the position
 * they marked. Same filing, read the other way round.
 *
 * The ledger half flips with it: `assignedSearch` already takes a side, so the sellers in her own
 * mail come out of the same ranking her buyers do rather than a second one.
 */
const SIDE = (argOf("side") ?? "buy").toLowerCase() === "sell" ? "sell" : "buy";
/** The side SHE is on, which is the opposite of the one being hunted. */
const HER_SIDE = SIDE === "sell" ? "buy" : "sell";
const HUNTING = SIDE === "sell" ? "seller" : "buyer";
const BOOK_FILE = argOf("book") ?? BOOK_TEXT;

/*
 * THE SEC CONSTANTS MOVED WITH THE WORK. `USER_AGENT`, the full-text-search host, the per-name
 * filing budget, the holder cap and the lookback window all belong to the half that reads EDGAR,
 * which is `filing-hunt.mjs` now. Leaving copies here would be two files each holding their own idea
 * of how many filings to read — the defect this repository names most often, in the file that says
 * so at the top.
 */

const money = (n) => (n == null ? "unknown"
  : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n).toLocaleString("en-US")}`);

// ─── The book ────────────────────────────────────────────────────────────────

/**
 * READ THROUGH THE SAME PARSER THE INTAKE USES. `src/shared/boss/intake/liveBook.mjs` is imported
 * rather than reimplemented, so a book filed by the Worker and a book read off disk can never mean
 * two different things — "two components each keeping their own list with no link" is the defect
 * this repo names most often, and a book is the worst possible place for it.
 */
function loadBook() {
  if (ONE_ASSET) {
    return { positions: [{ asset: ONE_ASSET, side: HER_SIDE, size_usd: ONE_SIZE || null, size_min_usd: null, size_max_usd: null, size_shares: null, size_text: ONE_SIZE ? money(ONE_SIZE) : "", source_line: `--asset ${ONE_ASSET}` }], unparsed: [], source: "the command line" };
  }
  // The pulled mirror is the book when there is one — see lib/book-mirror.mjs for the week this cost.
  if (!argOf("book")) {
    const mirror = mirrorOrStop();
    if (mirror) return mirror;
  }
  if (!fs.existsSync(BOOK_FILE)) return null;
  const parsed = parseLiveBook(fs.readFileSync(BOOK_FILE, "utf8"));
  return { ...parsed, source: `${BOOK_FILE} (a local file, not production's book)` };
}

// ─── Source 1: her own mailbox ───────────────────────────────────────────────

const loadJson = (p, key) => { try { return JSON.parse(fs.readFileSync(p, "utf8"))[key] ?? []; } catch { return []; } };

/**
 * Who in her own mail has wanted this name, on the buy side, at a size that matters.
 *
 * `assignedSearch` is reused rather than rewritten: it already encodes the ranking she agreed to —
 * unfilled outranks filled, durability outranks recency, capacity against the size asked for — and
 * a second implementation of that ranking would drift from the one she has been reading.
 *
 * A RAINMAKER REP IS EXCLUDED HERE, for the same reason a Rainmaker-to-Rainmaker cross is
 * suppressed: a colleague at her own firm holding the other side is not a buyer she introduces. She
 * is already down the hall from them.
 */
/**
 * The inbox records she may be shown, read once per run: not struck as wrong, not her own firm.
 * `error` (Rule 0) when the records cannot be read, so the email's section says so plainly.
 */
export function usableInbox({ ledger = LEDGER } = {}) {
  if (!fs.existsSync(ledger)) return { rows: [], suppressed: new Set(), error: "your email records have not been read yet (the 5:30 morning scan builds them)" };
  let interests;
  try { interests = JSON.parse(fs.readFileSync(ledger, "utf8")).interests ?? []; }
  catch { return { rows: [], suppressed: new Set(), error: "your email records could not be opened" }; }
  const wrong = new Set(loadJson(WRONG_FILE, "rows"));
  const suppressed = new Set(loadJson(SUPPRESS, "people"));
  const rows = interests.filter((r) => !wrong.has(r.source_message) && !atHerBrokerage(r))
    .map((r) => ({ ...r, email_url: r.source_message ? gmailUrl(r.source_message) : null }));
  return { rows, suppressed, error: null };
}

function fromHerInbox(inbox, lot, side) {
  if (inbox.error) return { hits: [], note: inbox.error };
  const issuer = lot.issuer ?? lot.asset;
  const hits = assignedSearch(inbox.rows, issuer, side, lot.size_usd ?? 0, inbox.suppressed)
    .filter((hit) => hit.row?.quote || hit.row?.evidence);
  return { hits, considered: inbox.rows.filter((row) => keyOfInterest(row) === assetKey(issuer)).length };
}

// ─── Source 2: the filings, which are DANIELLE'S half ────────────────────────
//
//   "Danielle finds, Monique relates."
//
// The 170 lines that used to sit here — N-PORT search, the XML position parser, the capacity
// arithmetic, the reach rendering — moved to `scripts/ops/filing-hunt.mjs` and are IMPORTED rather
// than copied. The seam is not workload: reading eight XML filings and pulling Schedule A off Form
// ADV is research, and knowing which broker in her own ledger is already working a name is a
// relationship. This file keeps the second.
//
// A SINGLE REQUEST STILL PRODUCES BOTH HALVES. `renderAsset` below calls `researchLot` and
// `renderFilings`, so one ask produces one email carrying both people's work under their own
// bylines — two people's work reported together, not two separate asks.

function renderAsset(lot, inbox, filings, contacts, SIDE) {
  const size = lot.size_usd ?? 0;
  const want = describeLot(lot).split(" — ").slice(2).join(" — ") || lot.size_text;
  const lines = [
    `${String(lot.asset)}  —  you ${SIDE === "sell" ? "want" : "have"} ${want}`,
    "",
  ];

  lines.push("  FROM YOUR OWN MAIL — Monique");
  if (inbox.hits.length === 0) {
    lines.push(`    Nobody. ${inbox.considered ?? 0} row(s) in the ledger touch this name and none is a ${SIDE} side`);
    lines.push("    with a sentence behind it. That is an answer, not an empty run.");
  } else {
    for (const h of inbox.hits) {
      const r = h.row;
      lines.push(`    ${r.principal}${r.principal_email ? ` <${r.principal_email}>` : ""}  ·  wanted ${r.size_text ?? money(r.size_usd)}  ·  ${h.ageDays}d ago`);
      lines.push(`      "${r.quote ?? r.evidence}"`);
      lines.push(`      ${r.source_message}${r.intermediated_by ? `  — via ${r.intermediated_by}` : ""}`);
      renderReach(lines, reachFor({ rows: [r], contacts, handle: "the message in your archive" }), "      ");
    }
  }
  lines.push("");

  renderFilings(lines, lot, filings, contacts, SIDE);
  lines.push("");
  return lines.join("\n");
}

// ─── The run ─────────────────────────────────────────────────────────────────

async function main(SIDE = "buy") {
  const HER_SIDE = SIDE === "sell" ? "buy" : "sell";
  const HUNTING = SIDE === "sell" ? "seller" : "buyer";
  /*
   * INBOX FIRST, THE BOOK IS AN OPTIONAL EXTRA (owner, 26 Oct 2026: "Yes, inbox only"; lib/her-lots.mjs).
   * Nothing of hers on this side anywhere is still a NAMED STOP, never an empty result — but it no
   * longer asks her for a book: Monique works from the inbox grid.
   */
  const book = ONE_ASSET ? loadBook() : herLots(HER_SIDE, { book: loadBook() });
  /*
   * AN EMPTY WEEK IS NOT EMAILED (owner, 13 Nov 2026: "no empty edition"). `weeklyEmail` says so by
   * name in the run log and counts 0 emails; it never exits quietly (Rule 0).
   */
  if (EMAIL && !ONE_ASSET && (!book || !book.positions.some((p) => p.side === HER_SIDE))) {
    return weeklyEmail(SIDE, []);
  }
  if (!book) {
    console.error(`NAMED STOP [NO_SELL_SIDE] nothing of yours on the ${HER_SIDE} side in the inbox grid (and no book adds any). Nothing to hunt for this week.`);
    process.exit(5);
  }
  /*
   * A SIZELESS LOT IS HUNTED TOO. "Databricks — size TBD" was filed on 11 September with the
   * promise "no size yet; I hunt buyers anyway" — and this filter dropped it for four runs. The
   * filings half already answers a null size honestly (`capacity` returns UNVERIFIED, "no size to
   * test against"), so the name is searched and the arithmetic is simply not claimed.
   */
  const priced = book.positions.filter((p) => p.side === HER_SIDE);
  if (priced.length === 0) {
    console.error(`NAMED STOP [EMPTY_BOOK] the book was read and holds no ${HER_SIDE}-side line.`);
    process.exit(6);
  }

  /*
   * READ ONCE, FOR THE WHOLE RUN. 553 correspondents with an address each, and the only place in
   * this system where a way to actually speak to somebody exists.
   */
  const contacts = loadContacts();

  const inbox = usableInbox();
  if (inbox.error) throw new Error(inbox.error);
  const issuer = await resolveIssuers([...priced.map((lot) => lot.asset), ...inbox.rows.map((row) => row.asset)]);
  const resolved = { ...inbox, rows: inbox.rows.map((row) => ({ ...row, issuer: issuer(row.asset) })) };
  const sections = [];
  // Her newest orders first; an order past the ~6-month lookback is not hunted (lib/side-hunt.mjs).
  for (const order of orderLots(priced)) {
    const lot = { ...order, issuer: issuer(order.asset) };
    const matches = fromHerInbox(resolved, lot, SIDE);
    /*
     * DANIELLE'S HALF, RUN INSIDE MONIQUE'S REQUEST. `researchLot` does the N-PORT read, the capacity
     * arithmetic, the Form ADV lookup and the contact discovery. One ask, both halves, one email.
     */
    const filings = await researchLot(lot.issuer, lot.size_usd, SIDE);
    if (filings.note) throw new Error(filings.note);
    sections.push({ lot, inbox: matches, filings, count: matches.hits.length + (filings.holders?.length ?? 0) });
  }

  const total = sections.reduce((n, s) => n + s.count, 0);
  const header = [
    // LOTS, NOT LINES. Her Anthropic line is two separate blocks and they get separate answers:
    // Fidelity can write $500M comfortably and $2B only as a real decision. Collapsing them would
    // hide the one distinction that decides who to call about which block.
    `${HUNTING === "seller" ? "Seller" : "Buyer"} hunt against ${priced.length} lot(s) across `
      + `${new Set(priced.map((p) => assetKey(p.asset))).size} name(s), read from ${book.source}.`,
    `${total} candidate(s), every one with a filing or a sentence behind it.`,
    "",
    ...(book.unparsed.length
      ? [`I could NOT read ${book.unparsed.length} line(s) of the book: ${book.unparsed.map((u) => `"${u.line}"`).join(", ")}.`, ""]
      : []),
    "13F is not consulted and that is deliberate: it covers exchange-traded securities only and",
    "returns zero for every name you hold. N-PORT is where a fund reports a private position.",
    "",
    "This is a list for you. Nobody here has been contacted.",
    "",
    "─────────────────────────────────────────────────────────────",
    "",
  ].join("\n");

  const body = header
    + sections.map((s) => renderAsset(s.lot, s.inbox, s.filings, contacts, SIDE)).join("\n");
  console.log(body);

  if (EMAIL) {
    if (SEND) for (const sec of sections) recordFound(sec.lot.issuer ?? sec.lot.asset, { holders: sec.filings.holders ?? [], spvs: sec.filings.spvs ?? [] });
    return weeklyEmail(SIDE, sections, resolved);
  }

  if (!SEND) { console.log("\nRe-run with --send to keep it for the morning email."); return; }
  /*
   * NO EMAIL (owner, 23 Oct 2026). The weekly hunt's findings are kept per company in found.json and
   * reach her as "Monique found" in the morning email and on the Deals page (npm run capital:grid).
   * A hunt she asked for by email (`--from-boss`) still lands its full result on her card.
   */
  for (const sec of sections) recordFound(sec.lot.issuer ?? sec.lot.asset, { holders: sec.filings.holders ?? [], spvs: sec.filings.spvs ?? [] });
  console.log(`\nKept for the morning email: ${namesOnce(priced.map((p) => p.asset))}.`);
}

/**
 * ─── HER SENTENCE, RUN AS A HUNT ───────────────────────────────────────────
 *
 * `--from-boss` reads the open tasks Boss OS has admitted that carry `input.hunt` — the asset, the
 * size and the side, parsed deterministically out of her own words by `shared/boss/intake/handoff.mjs`
 * — and runs each one here, on her Mac, where EDGAR and `~/.boss-os/capital` actually are.
 *
 * WHY HERE AND NOT IN THE WORKER. The hunt is SEC full-text search plus eight XML filings per name
 * plus her local ledger. None of that fits a Worker invocation and none of her ledger exists in one.
 * A version of this that "ran" in the Worker would be the defect this repo names most: exists, runs,
 * and does nothing.
 *
 * RULE 0: no open hunt request is a NAMED STOP, not a silent success. It exits 7 saying so, because
 * "nothing was queued" and "the queue was never read" are opposite facts.
 */
async function fromBoss() {
  const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
  if (!process.env.BOSS_PASSCODE) {
    console.error("NAMED STOP [NO_PASSCODE] --from-boss reads her task queue, which needs the vault: npm run vault:run -- node scripts/ops/buyer-hunt.mjs --from-boss");
    process.exit(4);
  }
  const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
  });
  if (!unlock.ok) {
    console.error(`NAMED STOP [UNLOCK_FAILED] Boss OS refused the passcode (${unlock.status}).`);
    process.exit(5);
  }
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];

  const res = await fetch(`${ORIGIN}/api/boss/tasks?status=queued`, { headers: { cookie } });
  if (!res.ok) {
    console.error(`NAMED STOP [TASKS_UNREADABLE] ${res.status} reading the task queue.`);
    process.exit(6);
  }
  const rows = (await res.json())?.data ?? [];
  const queued = [];
  for (const t of rows) {
    let input = {};
    try { input = typeof t.input === "string" ? JSON.parse(t.input) : (t.input ?? {}); } catch { /* a task with unreadable input is not a hunt */ }
    if (input?.hunt?.asset && ["buy", "sell"].includes(input.hunt.side)) queued.push({ task: t, hunt: input.hunt });
  }
  if (queued.length === 0) {
    console.error("NAMED STOP [NO_HUNT_QUEUED] no open task carries a hunt request.");
    console.error("  Email boss@sequoiataylor.com, e.g. \"#monique find me a seller of $1B+ OpenAI\".");
    process.exit(7);
  }

  console.log(`${queued.length} queued hunt(s) from her own mail.\n`);
  for (const { task, hunt } of queued) {
    console.log(`── ${task.id}: ${hunt.side === "sell" ? "sellers" : "buyers"} of ${hunt.asset} at ${money(hunt.size_usd)}`);
    const args = [process.argv[1], "--asset", hunt.asset, "--size", String(hunt.size_usd ?? 0), "--side", hunt.side, ...(SEND ? ["--send"] : [])];
    const { spawnSync } = await import("node:child_process");
    const run = spawnSync(process.execPath, args, { encoding: "utf8", env: process.env });
    process.stdout.write(run.stdout ?? "");
    if (run.status !== 0) {
      console.error(`  the hunt for ${hunt.asset} exited ${run.status}. ${((run.stderr ?? "").trim().split("\n").pop() ?? "")}`);
      process.exitCode = 8;
      break;
    }
    /*
     * ─── A DRY RUN MUST NOT CONSUME HER REQUEST ───────────────────────────────
     *
     * Recording the result CLOSES the task. Without `--send` nothing was emailed, so closing it
     * would mean her request is gone and she never received the answer — the hunt printed to a
     * terminal she is not watching, and the on-demand poller (which always sends) would then find
     * nothing queued and correctly report NO_HUNT_QUEUED for a request that was never delivered.
     *
     * Caught on 12 September by running this by hand to check the output; it silently ate a live
     * request. The task is complete when SHE HAS THE RESULT, not when the hunt has been performed,
     * and those are the same thing only when the mail actually goes.
     *
     * So a dry run prints and leaves the task exactly where it was, and says so.
     */
    if (!SEND) {
      console.log(`  ${task.id} LEFT QUEUED — nothing was kept or recorded, so this request is not finished.`);
      console.log("  Re-run with --send to deliver it and close the task.");
      continue;
    }

    /*
     * THE RESULT GOES BACK ONTO HER CARD. A hunt that ran and left no trace on the task that asked
     * for it is the same lost work in a new place — and the task would sit queued for ever.
     */
    const note = (run.stdout ?? "").trim();
    const back = await fetch(`${ORIGIN}/api/boss/tasks/${task.id}/hunt-result`, {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ asset: hunt.asset, side: hunt.side, size_usd: hunt.size_usd, result: note.slice(0, 60_000) }),
    });
    if (!back.ok) {
      console.error(`NAMED STOP [RESULT_NOT_RECORDED] ${back.status} — the hunt ran and ${task.id} was not told.`);
      process.exitCode = 8;
    }
  }
}

/**
 * THE ONE WEEKLY EMAIL, BOTH SOURCES IN IT (owner, 1 Nov 2026). Monique sends it to her once:
 * Tuesday for buyers, Thursday for sellers. Both computations ran above; only the output merges.
 * Nothing in it is a Decide item (the ⭐ rule), nobody is contacted, issuer names are resolved before comparing orders.
 *
 * RULE 0: a source that failed is written into its own section, the email still goes, and the run
 * then exits 3 so the duty row goes red for the part that did not run.
 */
export function huntsFor(side, sections, inbox = usableInbox()) {
  return sections.map(({ lot, filings }) => ({
    lot,
    people: inbox.error ? { hits: [], error: inbox.error } : { hits: peopleFor(inbox.rows, lot, side, { suppressed: inbox.suppressed }) },
    funds: filings?.note ? { holders: [], error: "the public SEC filings could not be read this week" }
      : { holders: fundsFor(filings), total: filings?.total, scanned: filings?.scanned },
  }));
}

async function weeklyEmail(side, sections, inbox) {
  const mail = buildHuntEmail({ side, hunts: huntsFor(side, sections, inbox) });
  const to = ownerTo();
  if (!mail.found) {
    // Nothing found this week (or she has nothing on this side): no email. A source that failed is
    // the team's repair (exit 3 below), never an email to her.
    console.log(`\nNOTE [EMPTY_EDITION] "${huntTitle(side)}" found nobody and no fund this week, so no email was sent.`);
    console.log(outputLine(0, "emails sent"));
    if (mail.failed.length) { console.error(`NAMED STOP [SOURCE_FAILED] part of "${huntTitle(side)}" did not run: ${mail.failed.join("; ")}`); process.exitCode = 3; }
    return;
  }
  if (!SEND) {
    console.log(`\nDRY RUN: "${huntTitle(side)}" was not sent. Re-run with --send --email to send it.`);
  } else {
    const res = await sendAsEmployee("monique", { to, subject: mail.subject, layout: mail.layout, owner: mail.owner, alert: "finds" });
    if (!res.ok) {
      console.error(`NAMED STOP [HUNT_EMAIL_NOT_SENT] "${huntTitle(side)}" could not be sent: ${res.error}`);
      process.exit(2);
    }
    console.log(`\nSent "${huntTitle(side)}" to you, from ${res.from}.`);
  }
  console.log(outputLine(SEND ? 1 : 0, "emails sent"));
  if (mail.failed.length) {
    console.error(`NAMED STOP [SOURCE_FAILED] part of "${huntTitle(side)}" did not run, and the email says so: ${mail.failed.join("; ")}`);
    process.exitCode = 3;
  }
}

/** The weekly run for one side: `buyer-hunt.mjs` (Tuesday) and `seller-hunt.mjs` (Thursday) both call this. */
export const runHunt = (side) => main(side === "sell" ? "sell" : "buy");

if (import.meta.url === `file://${process.argv[1]}`) {
  const run = ARGS.includes("--from-boss") ? fromBoss() : main(SIDE);
  run.catch((err) => { console.error(`BUYER HUNT FAILED: ${err?.stack ?? err}`); process.exit(1); });
}
