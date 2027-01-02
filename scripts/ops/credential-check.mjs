/**
 * IS EVERY LOGIN THIS SYSTEM RUNS ON STILL WORKING? ASKED BEFORE SOMETHING NEEDS ONE AND FAILS.
 *
 * ─── Why this exists ───────────────────────────────────────────────────────
 *
 * She changed her Google password. Google invalidates every OAuth refresh token the moment that
 * happens, so the claude.ai Gmail connector was revoked in the same instant — silently, with no
 * warning and no gradual signal. Simone's KDP watch ran blind for days, the escalation on Today
 * went on describing a week-old theory, and the only reason any of it surfaced is that a human ran
 * the watcher by hand and read the output.
 *
 * A CREDENTIAL CAN ONLY BE PROVEN ALIVE BY USING IT. There is no status endpoint for "is this OAuth
 * grant still valid" that is cheaper or more honest than making the call the real job makes. So this
 * makes a handful of small real calls, daily, and posts a word back for each.
 *
 * ─── Rule 0 ────────────────────────────────────────────────────────────────
 *
 * This may not exit 0 having done nothing. A run that probes nothing, or cannot report, exits
 * non-zero with a named reason — because "no probe arrived" and "everything is fine" render
 * identically, and that confusion is the entire failure being fixed.
 *
 * ─── What crosses, and what does not ───────────────────────────────────────
 *
 * A state word, a date and a sentence of detail per credential. NO TOKEN, NO SECRET, NO ADDRESS.
 * The Workspace probe reads a `From` header in order to decide whether Amazon mail is arriving
 * there; what it reports is a COUNT. The endpoint refuses any detail containing an `@` and this
 * refuses it first, so a bad report fails here with a legible reason rather than as an HTTP 400 in
 * a launchd log at 06:15.
 *
 * The Gmail request is `format=metadata` with the same four-header allowlist every other caller in
 * this repository uses. `npm run validate:gmail` holds that true for this file exactly as it does
 * for the contact extractor: the privacy claim is what the request ASKS FOR.
 */

import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { brokerageMailbox } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { spawnSync } from "node:child_process";
import { onMac, planToken, seatAuth, seatEnv } from "./lib/seat-env.mjs";
import { claudeSeat } from "./lib/any-model.mjs";
import { lockedArgs, refusals, resultText } from "./lib/claude-lock.mjs";
import { laneState, probeLanes } from "./lib/lane-probes.mjs";
import { laneStore } from "./lib/lane-store.mjs";
import { bossMachine } from "./noelle.mjs";
import { isTrainingProbe, NOT_READABLE_HERE, probeTraining } from "./lib/training-setting.mjs";
import { gmailProfile, ownerGmail, personalGrant } from "./lib/toni-mail.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
/* The West Peek sending address. A different Workspace tenant, so a different grant entirely. */
const WESTPEEK_SUBJECT = process.env.WESTPEEK_MAILBOX ?? "sequoia@westpeek.ventures";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const MODEL = process.env.CREDENTIAL_CHECK_MODEL ?? "claude-haiku-4-5-20251001";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A signed assertion, exchanged for an access token. Written out for the same reason the contact
 *  extractor writes it out: a dependency here is a supply-chain surface on a credential path. */
async function accessToken(creds, subject = brokerageMailbox()) {
  const { createSign } = await import("node:crypto");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: creds.client_email,
    sub: subject,
    scope: SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = b64url(signer.sign(creds.private_key));

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    if (detail.includes("unauthorized_client")) {
      throw new Error("domain-wide delegation is not granted for this service account's client ID");
    }
    throw new Error(`token exchange failed with status ${res.status}`);
  }
  return (await res.json()).access_token;
}

// ─── Probe 1 and 2: the Google service account, and the failover it would carry ──

async function probeGoogle() {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    return [
      { id: "cred_google_service_account", state: "dead", detail: "The service account key is not in the environment at all. Run this through the vault." },
      { id: "cred_westpeek_delegation", state: "unknown", detail: "Cannot be checked while the service account is unavailable." },
    ];
  }

  let token;
  try {
    const creds = JSON.parse(raw);
    token = await accessToken(creds);
  } catch (err) {
    const why = String(err?.message ?? err).replace(/[^\w .,:;()'-]/g, " ");
    return [
      { id: "cred_google_service_account", state: "dead", detail: `Could not authenticate: ${why}.` },
      { id: "cred_westpeek_delegation", state: "unknown", detail: "Cannot be checked while the service account cannot authenticate." },
    ];
  }

  const out = [{
    id: "cred_google_service_account",
    state: "live",
    detail: "Authenticated and impersonated the Workspace mailbox successfully.",
  }];
  void token;

  /*
   * ── THE GRANT ONLY SCOOTER CAN GIVE, TESTED RATHER THAN REMEMBERED ────────
   *
   * Nothing can read `sequoia@westpeek.ventures`. 248 emails have gone out from it since 19 August
   * and every reply — interest, a question, a request for the deck, a request to be removed — is
   * equally invisible. During a raise, an unread reply is a lost LP.
   *
   * IT HAS BEEN ON THE WEDNESDAY PACKET, UNCHANGED, EVERY WEEK SINCE 19 AUGUST. That is how three
   * weeks passed with nobody noticing, and it is why this is a probe rather than a reminder: an item
   * she has to tick off by hand sits there wrongly for ever, and one that never re-tests keeps
   * nagging after it has been fixed. This attempts the impersonation the grant would authorise, so
   * the morning after he authorises it, the item closes itself and nobody marks anything done.
   *
   * `unauthorized_client` is the expected answer today and means exactly one thing: the delegation
   * has not been granted. It is not an error to investigate.
   */
  try {
    const creds = JSON.parse(raw);
    await accessToken(creds, WESTPEEK_SUBJECT);
    out.push({
      id: "cred_westpeek_delegation",
      state: "live",
      detail: "The service account can now read the West Peek sending address. LP replies are visible.",
    });
  } catch (err) {
    const why = String(err?.message ?? err);
    out.push({
      id: "cred_westpeek_delegation",
      state: /delegation is not granted/i.test(why) ? "dead" : "unknown",
      detail: /delegation is not granted/i.test(why)
        ? "Domain-wide delegation on the West Peek domain has still not been granted, so replies to that address cannot be read."
        : `The West Peek impersonation failed for another reason: ${why.replace(/[^\w .,:;()'-]/g, " ")}.`,
    });
  }

  return out;
}

// ─── The calendar feeds ─────────────────────────────────────────────────────

/*
 * FOUR SECRET iCal ADDRESSES, PROVEN BY FETCHING THEM.
 *
 * Not domain-wide delegation, which cannot read a consumer calendar at all — two of the four
 * accounts are @gmail.com, so half the diary would have been permanently missing. And not OAuth:
 * she changed her Google password this morning and it killed the connector instantly, while an iCal
 * secret URL has no token to revoke. That durability is the whole reason this mechanism was chosen.
 *
 * THE URL NEVER LEAVES THIS PROCESS. It is a password in URL form — anyone holding it can read the
 * calendar in full — so it is read from the vault, used, and never logged, never posted, and never
 * put in an error message. What crosses is a state word and a count.
 */
const ICAL_FEEDS = [
  { id: "cred_cal_seq_taylor", env: "CAL_ICS_SEQ_TAYLOR" },
  { id: "cred_cal_staylor_spry", env: "CAL_ICS_STAYLOR_SPRY" },
  { id: "cred_cal_westpeek", env: "CAL_ICS_WESTPEEK" },
  { id: "cred_cal_cryptoclearr", env: "CAL_ICS_CRYPTOCLEARR" },
];

/**
 * ONE RETRY, BECAUSE THE LAPTOP HAD JUST WOKEN UP.
 *
 * 15 September 2026, 07:25 Central: two of the four feeds — and only two — came back "could not be
 * reached from this machine", on a Mac that had been asleep on battery until launchd woke it for
 * this job; by 07:47 the network was up and the same two feeds read fine by hand. Each unknown then
 * sat on Today as its own alert for the day. A single retry after a short pause is not a cover-up
 * — a feed that is really unreachable still reports unknown — it is the difference between
 * measuring the credential and measuring the Wi-Fi.
 */
async function fetchTwice(url, init) {
  try {
    return await fetch(url, init);
  } catch (first) {
    await new Promise((r) => setTimeout(r, 5_000));
    try { return await fetch(url, init); } catch { throw first; }
  }
}

/**
 * What one feed's body says (pure). AN EMPTY FEED IS A NAMED ALERT, never a quiet "no calls"
 * (26 Oct 2026): a calendar that answers with no events at all is the wrong address or an emptied
 * calendar, and the diary would read "nothing today" over meetings it cannot see.
 */
export function feedState(text) {
  const t = String(text ?? "");
  if (!t.includes("BEGIN:VCALENDAR")) return { state: "dead", detail: "The address answered but did not return a calendar, so it is probably not the iCal address." };
  const events = (t.match(/BEGIN:VEVENT/g) ?? []).length;
  if (events === 0) return { state: "dead", detail: "EMPTY CALENDAR FEED: the feed answers but holds no events at all, so nothing from this calendar can reach the diary. It is probably another calendar's address, or the calendar was emptied." };
  return { state: "live", detail: `The feed is readable and currently holds ${events} event(s).` };
}

async function probeCalendars() {
  const out = [];
  for (const feed of ICAL_FEEDS) {
    const url = process.env[feed.env];
    if (!url) {
      out.push({
        id: feed.id,
        state: "dead",
        detail: "No secret calendar address is in the vault for this account yet, so nothing from it is in the diary.",
      });
      continue;
    }
    try {
      const res = await fetchTwice(url, { headers: { accept: "text/calendar" } });
      if (!res.ok) {
        /*
         * THE STATUS, NEVER THE URL. A 404 here almost always means the address was reset — which
         * is the recovery path working, not a fault — and saying which is more useful than a stack
         * trace that would have carried the secret in it.
         */
        out.push({
          id: feed.id,
          state: "dead",
          detail: `The feed answered ${res.status}. A 404 usually means the secret address was reset; copy the new one and set it again.`,
        });
        continue;
      }
      out.push({ id: feed.id, ...feedState(await res.text()) });
    } catch {
      // The message is deliberately not included: a fetch error can carry the URL, and the URL is
      // the secret.
      out.push({ id: feed.id, state: "unknown", detail: "The feed could not be reached from this machine." });
    }
  }
  return out;
}

// ─── Probe 3: the claude.ai Gmail connector ─────────────────────────────────

/*
 * THE ONE CREDENTIAL THAT CANNOT BE CHECKED FROM NODE.
 *
 * The connector is an OAuth grant held by claude.ai, not a secret on this machine, so the only way
 * to ask whether it still works is to make Claude use it. That costs about a cent a day on Haiku
 * with a prompt this short — a real cost, named rather than hidden, and cheap against the several
 * days of blind running it exists to prevent.
 *
 * THE RUN SEES ONE THREAD AND REPORTS ONE WORD. Nothing it reads leaves the machine, exactly as
 * with Simone's watch and Monique's sweep, and there is no path by which it could: this script
 * captures a sentinel and discards the rest of the output.
 */
const CONNECTOR_PROMPT = [
  "Load the Gmail tool `search_threads` with ToolSearch, then call it once with query",
  "`newer_than:2d` and a maximum of 1 thread. You are testing whether the connector is authorised,",
  "not reading mail: ignore whatever comes back.",
  "",
  "Then print EXACTLY one of these lines and nothing else at all:",
  "  CRED-GMAIL: live   — the call returned (even with zero threads)",
  "  CRED-GMAIL: dead   — the call failed because the Gmail connector is not connected or not authorised",
  "  CRED-GMAIL: unknown — it failed for some other reason",
  "",
  "Do not quote, summarise or describe any message. Do not print anything except that one line.",
].join("\n");

/**
 * WHAT `spawnSync` COULD NOT DO, SAID PRECISELY.
 *
 * `run.error` was reported as "the Claude CLI could not be started on this machine" whatever the
 * error was. On 15 September that sentence went onto Today about a CLI that starts fine: the probe
 * had hit its 180-second timeout on a machine whose network was still coming up, and `ETIMEDOUT`
 * was reported as `ENOENT`. Whoever read the alert would have gone looking for a missing binary.
 * A probe's detail is the thing somebody acts on, so it names the actual failure.
 */
export function connectorStartFailure(error) {
  const code = String(error?.code ?? "");
  const detail = code === "ETIMEDOUT"
    ? "The connector test did not finish within three minutes, so whether it works is unknown. That is usually the machine waking up or claude.ai being slow, not the connector."
    : code === "ENOENT"
      ? "The Claude CLI is not on this machine's PATH, so the connector could not be tested."
      : `The Claude CLI could not be run (${code || "unknown error"}), so the connector could not be tested.`;
  return { id: "cred_gmail_connector", state: "unknown", detail };
}

/**
 * THE ONE WORD, READ FROM THE RUN — AND NEVER FROM A RUN THAT WAS REFUSED A CALL (24 Nov 2026).
 * The probe runs locked to credential-check-permissions.json (one Gmail search, nothing else). If
 * that file ever stops allowing the search, the CLI refuses the call quietly and the model would
 * report the refusal as "dead", sending someone to reconnect a connector that works. A refused call
 * is therefore `unknown` with its own detail, whatever the model printed.
 */
export function connectorVerdict(stdout, stderr = "") {
  const denied = refusals(stdout);
  if (denied.length > 0) {
    return {
      id: "cred_gmail_connector",
      state: "unknown",
      detail: `The connector test was refused by its own permissions file (${denied.map((d) => d.tool).join(", ")}), so whether the connector works is unknown. NAMED STOP [PERMISSION_DENIED].`,
    };
  }
  const m = /CRED-GMAIL:\s*(live|dead|unknown)/i.exec(resultText(stdout) || String(stderr ?? ""));
  if (!m) {
    /*
     * NO SENTINEL IS NOT `live`. The run died halfway, or the CLI is not signed in at all, and both
     * of those are exactly the condition being watched for. Completion is proven by a sentinel and
     * never by output length — the same lesson kdp-watch.sh carries in its own header.
     */
    return {
      id: "cred_gmail_connector",
      state: "unknown",
      detail: "The connector test ran and never reached its sentinel, so whether it works is genuinely unknown. That is often the CLI itself not being signed in.",
    };
  }

  const state = m[1].toLowerCase();
  return {
    id: "cred_gmail_connector",
    state,
    detail:
      state === "live"
        ? "A Gmail call through the connector returned normally."
        : state === "dead"
          ? "A Gmail call through the connector was refused. Google revokes this grant whenever the account password changes, which is what happened last time."
          : "The connector test could not decide.",
  };
}

/*
 * ONE MORE TRY WHEN THE RUN SIMPLY DID NOT FINISH (12 Dec 2026). 19 of 85 daily runs came back
 * unknown for want of a sentinel or a timeout: the Mac waking, claude.ai slow. A second run a minute
 * later settles most of them. Only those two causes are retried: a refused call (PERMISSION_DENIED),
 * a missing CLI, live and dead are answers, and are returned at once.
 */
export const CONNECTOR_TRIES = 2;
export function retryable(v, error) {
  if (error) return String(error.code ?? "") === "ETIMEDOUT";
  return v.state === "unknown" && /never reached its sentinel/.test(v.detail);
}

export function probeConnector({ run = spawnSync, tries = CONNECTOR_TRIES, pause = () => spawnSync("sleep", ["60"]) } = {}) {
  let v;
  for (let i = 1; i <= tries; i++) {
    const r = connectorRun(run);
    v = r.error ? connectorStartFailure(r.error) : connectorVerdict(r.stdout ?? "", r.stderr ?? "");
    if (!retryable(v, r.error)) return i > 1 ? { ...v, detail: `${v.detail} (second try)` } : v;
    if (i < tries) pause();
  }
  return { ...v, detail: `${v.detail} Tried ${tries} times.` };
}

function connectorRun(spawn) {
  const claude = process.env.CLAUDE_BIN ?? "claude";
  // Under vault:run the parent carries ANTHROPIC_API_KEY; the CLI would take it over her login and
  // disable the very connector this probes. `seatEnv` strips it — see scripts/ops/lib/seat-env.mjs.
  // Locked to its own list (lib/claude-lock.mjs); stream-json so a refused call can be seen.
  // STAYS ON THE MAC LOGIN, NOT THE PLAN TOKEN (9 Dec 2026): a token run loads no claude.ai connectors (seat-env.mjs).
  return spawn(
    claude,
    ["-p", CONNECTOR_PROMPT, "--model", MODEL, ...lockedArgs("credential-check"), "--output-format", "stream-json", "--verbose"],
    { encoding: "utf8", timeout: 180_000, env: seatEnv(process.env) },
  );
}

// ─── Probe 4: the read-only grant on her personal Gmail ─────────────────────

/*
 * `npm run gmail:grant` (28 Nov 2026) saves TONI_GMAIL_*; Toni's mail checks, the Ahrefs digest and the
 * arrival check read through it. Google ends it silently on a password change (and after 7 days if the
 * sign-in app were ever put back into Testing), so it is used here daily: refreshed exactly as those
 * jobs refresh it, then one read of Gmail's own profile, compared to BOSS_NOTIFY_TO. The detail is a
 * word and a sentence (OK / MISSING / REJECTED / UNKNOWN), never an address.
 */
export async function probePersonalGrant({ env = process.env, fetchImpl = fetch } = {}) {
  const id = "cred_personal_gmail_grant";
  const grant = await personalGrant({ env, fetchImpl });
  if (grant.state === "missing") return { id, state: "dead", detail: "MISSING: there is no read-only grant on your personal Gmail yet. Run npm run gmail:grant and sign in once." };
  if (grant.state === "rejected") return { id, state: "dead", detail: "REJECTED: Google refused the saved grant (a password change ends it). Run npm run gmail:grant again." };
  if (grant.state !== "ok") return { id, state: "unknown", detail: "UNKNOWN: Google could not be reached to check the grant." };
  let profile;
  try { profile = await gmailProfile(grant.token, fetchImpl); } catch { profile = null; }
  if (!profile?.address) return { id, state: "unknown", detail: "UNKNOWN: Gmail did not answer which account the grant reads." };
  const owner = ownerGmail(env);
  if (!owner) return { id, state: "unknown", detail: "UNKNOWN: BOSS_NOTIFY_TO is not in the environment, so the account cannot be compared." };
  return profile.address === owner
    ? { id, state: "live", detail: "OK: the grant renews and reads your personal Gmail, read-only." }
    : { id, state: "dead", detail: "REJECTED: the saved grant reads a different Google account. Run npm run gmail:grant and choose your personal Gmail." };
}

// ─── Probe 5: which account Boss OS's unattended seat runs bill (seq23/boss-os#798) ──

/*
 * AFTER 9 DEC 2026 EVERY UNATTENDED BOSS OS SEAT RUN IS ON HER OWN PLAN TOKEN, NOT THE MAC'S SIGN-IN.
 *
 * That is a load-bearing fact (the Mac had been signed into the West Peek account and every Boss OS seat
 * silently billed West Peek's plan), and until this probe nothing recorded it unless a mail-tail agent
 * happened to run: #798's outcome check read 0 for exactly that reason. So it is asked here, daily, the
 * way every credential here is asked: by USING it. The seat is resolved exactly as every seat run resolves
 * it (`seatAuth` / `planSeatEnv`) and one tool-less Haiku turn goes through the same `claudeSeat` lane
 * (text-only-permissions.json) with a sentinel. About a cent a day, the connector probe's cost shape.
 *
 * live    — the plan token answered the sentinel.
 * dead    — no plan token on the Mac (the Mac's sign-in decides again: the regression #798 closed), or the
 *           token was refused, is at its plan limit, or the CLI failed — with the CLI's own short reason.
 * unknown — no sentinel came back, the run timed out, or off the Mac with no token. Never `live` (Rule 0).
 * The detail never carries an `@`, the token, or any part of it.
 */
export const SEAT_SENTINEL = "CRED-SEAT-OK";
const SEAT_PROMPT = `This is a sign-in check. Reply with exactly ${SEAT_SENTINEL} and nothing else.`;
const SEAT_ID = "cred_claude_seat";

/** A short, safe reason from the CLI's own words: no `@`, no token characters, one line, at most 160 characters. */
export function seatReason(text, token) {
  let t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (token) {
    t = t.split(token).join("[token]");
    for (let i = 0; i + 8 <= token.length; i++) t = t.split(token.slice(i, i + 8)).join("[token]");
  }
  t = t.replace(/@/g, " at ").replace(/[^\w .,:;()'|\[\]\/·-]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > 160 ? `${t.slice(0, 157)}...` : t;
}

const REFUSED = /limit|invalid|expired|unauthori[sz]ed|forbidden|denied|revoked|not logged in|log ?in|credit|401|403/i;

export function probeSeat({ env = process.env, mac = onMac(env), run = spawnSync } = {}) {
  const auth = seatAuth(env, { mac });
  if (!auth) return { id: SEAT_ID, state: "unknown", detail: "Checked off the Mac with no plan token, so which account the Mac's seat runs use cannot be answered here." };
  if (auth !== "plan token") {
    return { id: SEAT_ID, state: "dead", refused: false, detail: "No plan token is in the vault, so Boss OS's unattended seat runs fall back to whatever account the Mac's Claude Code is signed into. That is the regression of 9 Dec 2026." };
  }
  const token = planToken(env);
  let seen = null;
  const capture = (cmd, args, opts) => { seen = run(cmd, args, opts); return seen; };
  const out = claudeSeat(SEAT_PROMPT, { env, mac, run: capture });
  if (typeof out.text === "string" && out.text.includes(SEAT_SENTINEL)) {
    return { id: SEAT_ID, state: "live", detail: "seat: plan token. One seat turn on your own Claude plan answered, so unattended Boss OS jobs run on your plan, not the Mac's sign-in." };
  }
  if (out.skipped) return { id: SEAT_ID, state: "unknown", detail: "The seat could not be resolved, so which account it uses is unknown." };
  if (seen?.error?.code === "ETIMEDOUT") return { id: SEAT_ID, state: "unknown", detail: "The seat check did not finish within three minutes, so whether the plan token works is unknown." };
  const cliWords = seatReason(resultText(seen?.stdout ?? "") || String(seen?.stderr ?? "").trim().split("\n").pop() || out.text || "", token);
  const failed = Boolean(seen?.error) || (seen && seen.status !== 0);
  if (failed || REFUSED.test(cliWords)) {
    const why = cliWords || seatReason(out.why ?? "the CLI gave no reason", token);
    // `refused`: the sign-in itself was turned away, which is what stops the agents launching it. A limit is not that.
    return { id: SEAT_ID, state: "dead", refused: laneState(why).state === "dead", detail: `seat: plan token. The plan token could not run a seat turn: ${why}` };
  }
  return { id: SEAT_ID, state: "unknown", detail: "seat: plan token. The seat turn ran but never returned its sentinel, so whether the plan token works is unknown." };
}

// ─── Report ─────────────────────────────────────────────────────────────────

async function main() {
  if (process.argv.includes("--seat-only")) {
    // Read-only and on demand: one probe line, nothing posted, no passcode. Exit 0 live, 5 dead, 6 unknown.
    const p = probeSeat();
    console.log(`${p.id}: ${p.state} — ${p.detail}`);
    process.exit(p.state === "live" ? 0 : p.state === "dead" ? 5 : 6);
  }
  if (process.argv.includes("--lanes-only")) {
    // On demand: each backup AI lane, nothing posted. Exit 0 when none is dead.
    const rows = await probeLanes();
    for (const p of rows) console.log(`${p.id}: ${p.state} — ${p.detail}`);
    process.exit(rows.some((p) => p.state === "dead") ? 5 : 0);
  }
  const probes = [...(await probeGoogle()), ...(await probeCalendars()), probeConnector(), await probePersonalGrant(), probeSeat(), ...(await probeLanes()), ...probeTraining()];

  /*
   * RULE 0. A prober that examined nothing must not exit 0 looking pleased — it would leave every
   * row's `checked_at` untouched, which the screen correctly reads as "nothing has checked this",
   * but the launchd log would read as a clean run.
   */
  if (probes.length === 0) {
    console.error("NAMED STOP [NOTHING_PROBED] no credential was examined. That is a broken prober, not a clean bill of health.");
    process.exit(2);
  }

  for (const p of probes) {
    if (typeof p.detail === "string" && p.detail.includes("@")) {
      console.error(`NAMED STOP [ADDRESS_IN_DETAIL] the detail for ${p.id} carries an '@'.`);
      console.error("  A probe reports whether a credential works, never who wrote to whom. Nothing was sent.");
      process.exit(3);
    }
    console.log(`${p.id}: ${p.state} — ${p.detail}`);
  }

  // The same answers, for the agents: which sign-in on this Mac is not worth launching (plan step p0-deadskip).
  if (process.env.BOSS_OPEN_LOOPS_TOKEN) {
    const wrote = await laneStore({ api: bossMachine(fetch, process.env, "/agent-lanes"), place: "mac" }).probed(probes);
    if (wrote === false) console.log("LANE_STATE_NOT_WRITTEN: the agents will meet a dead sign-in themselves.");
  }

  if (!process.env.BOSS_PASSCODE) {
    console.error("NAMED STOP [NO_PASSCODE] BOSS_PASSCODE is not in the environment.");
    console.error("  Run this through the vault: npm run credentials:check");
    process.exit(4);
  }

  const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
  });
  if (!unlock.ok) throw new Error(`unlock failed (${unlock.status})`);
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];

  const res = await fetch(`${ORIGIN}/api/boss/credentials/probe`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ probes }),
  });
  if (!res.ok) throw new Error(`credential probe failed (${res.status}): ${(await res.text()).slice(0, 300)}`);

  // The Worker probes the credentials only it holds (the Anthropic and OpenAI keys) on this report.
  const back = await res.json().catch(() => null);
  const mine = new Set(probes.map((p) => p.id));
  for (const a of back?.data?.applied ?? []) if (!mine.has(a.id)) console.log(`${a.id}: ${a.state} — probed by the Worker, which holds that key.`);
  const dead = [...probes, ...(back?.data?.applied ?? []).filter((a) => !mine.has(a.id))].filter((p) => p.state === "dead");
  console.log(
    dead.length === 0
      ? `Reported ${probes.length} credential probe(s) to Boss OS. None dead.`
      : `Reported ${probes.length} credential probe(s) to Boss OS. DEAD: ${dead.map((d) => d.id).join(", ")} — named on Today with the steps to fix each.`,
  );
  console.log(owedLines(loginsOwed(probes, back?.data?.applied ?? []), "logins checked"));
  for (const l of outputLines(probes, back?.data?.applied ?? [])) console.log(l);
}

/** The logins this run set out to check: its own probes plus the ones only the Worker can, each once. */
export function loginsOwed(probes, applied = []) {
  return new Set([...probes, ...applied.filter((a) => a?.id)].filter((p) => !isTrainingProbe(p)).map((p) => p.id)).size;
}

/**
 * The run's census in the shape duty-run.sh and the Agents page read (12 Dec 2026, Toni amber: 7 OK runs with
 * no output count). What this duty owes is "the logins checked" (migration 0408): a login counts as checked
 * when its probe reached an answer, live or dead, and was reported to Boss OS (this runs only after the report
 * was accepted). A probe that ended "unknown" was not checked and is named, never counted. Pure; OUTPUT is last.
 */
export function outputLines(probes, applied = []) {
  const ids = new Set(probes.map((p) => p.id));
  const every = [...probes, ...applied.filter((a) => a && !ids.has(a.id))];
  const all = every.filter((p) => !isTrainingProbe(p));
  const training = every.filter(isTrainingProbe);
  const answered = all.filter((p) => p.state === "live" || p.state === "dead");
  const unsure = all.filter((p) => !(p.state === "live" || p.state === "dead"));
  return [
    ...(unsure.length ? [`NOTE [NOT_CHECKED] ${unsure.length} login(s) gave no answer, so they are not counted as checked: ${unsure.map((p) => p.id).join(", ")}.`] : []),
    ...(training.length ? [trainingLine(training)] : []),
    `OUTPUT ${answered.length} logins checked`,
  ];
}

/** The training setting is not a login: its own line, and an unread one is named, never counted as off. */
function trainingLine(rows) {
  const named = (state) => rows.filter((p) => p.state === state).map((p) => p.id);
  const on = named("dead");
  const unread = named("unknown");
  return `NOTE [TRAINING_SETTING] off on ${named("live").length}; ON: ${on.join(", ") || "none"}; could not be read: ${[...unread, ...NOT_READABLE_HERE].join(", ")}.`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`credential check failed: ${err?.message ?? err}`);
    process.exitCode = 1;
  });
}
