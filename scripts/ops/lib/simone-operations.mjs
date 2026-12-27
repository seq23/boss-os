import { execFile, execFileSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { findStrays, floorDate, isMonday } from "../../../src/shared/boss/scorecard/scorecard.mjs";
import { installedPlists, installerJobs, repoCronFiles, scheduleRepoDir, workflowEntry, wranglerCrons } from "./schedule.mjs";
import { citedIn, isScanned, uncovered } from "./email-map.mjs";
import { macContext, readMetric } from "./scorecard-readers.mjs";
import { arrivalVerdict, mailboxArrival, replyArrivals, resendArrival, REPLY_LOOKBACK_DAYS } from "../../../src/shared/boss/mail/arrival.mjs";
import { realReplies, replyKey } from "../../../src/shared/boss/mail/agentReplies.mjs";
import { PERSONAL_GRANT_REJECTED, personalGrant, personalHasMessage } from "./toni-mail.mjs";
import { resendRecord } from "../notify.mjs";
import { localConfig, senderClient } from "../pnp-corporate-outreach.mjs";
import { dueOn, readMailCounts, readSiteAudit, workerChecks } from "./worker-checks.mjs";
import { isPausedRow } from "../red-jobs.mjs";
import { isContainerEvent } from "../../../src/shared/boss/schedule/runner.mjs";
import { dayOf } from "../../../src/shared/boss/schedule/clock.mjs";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const readJson = async (file) => JSON.parse(await readFile(join(ROOT, "src/shared/boss", file), "utf8"));
const command = promisify(execFile);
const WINDOW = 15 * 60;
const CAMPAIGN = "pnp-corporate-outreach";
const LAUNCHD = /^com\.seq\./;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const WORKER = /(^|\/)wrangler\.(toml|jsonc?)$/;
const CODE = /^(scripts\/ops\/install[^/]*\.sh|.*\.plist|\.github\/workflows\/[^/]+\.ya?ml|(?:.*\/)?wrangler\.(toml|jsonc?))$/;

function result(state, evidence) { return { state, evidence }; }
const unknown = (description) => result("unknown", description);
const missing = (description) => result("missing", description);
const noProof = () => result("no_proof", "no proof yet");

/*
 * THE ARRIVAL CHECK, ACROSS EVERY AGENT (owner, 28 Nov 2026; rules in src/shared/boss/mail/arrival.mjs).
 * It replaces the old office-reply receipt, which could only search a brand Workspace mailbox, never
 * her Gmail, and so read "couldn't check" every day while three replies went missing.
 *   - each agent email recorded as sent yesterday: found in her Gmail by Message-ID when Boss OS holds
 *     a read-only grant for it, else Resend's own delivery event, else "couldn't check";
 *   - each real office reply: arrived only when a morning email that carried its Decide card arrived.
 * Never the correspondents' addresses or words in the report.
 */
const RESEND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RFC_ID = /^<?[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>?$/;

/** One send's receipt: `mailbox(messageId)` → true/false/null, `resend(row)` → its last event. */
export async function receiptFor(row, { mailbox = null, resend = null, now = Date.now() } = {}) {
  const sentAt = Number(row?.sent_at);
  if (mailbox && RFC_ID.test(String(row?.message_id ?? ""))) {
    try {
      const found = await mailbox(String(row.message_id).replace(/[<>]/g, ""));
      if (found === true || found === false) return mailboxArrival(found, sentAt, now);
    } catch { /* the provider's receipt is still a receiving-end read */ }
  }
  if (resend && RESEND_ID.test(String(row?.id ?? ""))) {
    try { return resendArrival(await resend(row), sentAt, now); } catch { return "unknown"; }
  }
  return "unknown";
}

/**
 * Her Gmail, read-only (the personal grant), searched by Message-ID: true found, false absent. Null
 * when the grant is missing, refused or unreachable, so the receipt falls back to Resend's own event
 * (a dead grant is never worse than none, 28 Nov 2026).
 */
export async function personalSearch(env, fetchImpl = fetch) {
  const grant = await personalGrant({ env, fetchImpl });
  if (grant.state === "rejected") console.error(PERSONAL_GRANT_REJECTED);
  return grant.state === "ok" ? (id) => personalHasMessage(id, grant.token) : null;
}

/** Resend's own last event for one Boss OS send, with the key of the team that sent it. */
export async function resendEvent(row, env = process.env, fetchImpl = fetch) {
  const from = String(row?.from_addr ?? "").toLowerCase();
  const key = /@sequoiataylor\.com$/.test(from) || row?.layout === "digest" ? env.BOSS_OS_MAIL_KEY
    : /@theindustryguides\.com$/.test(from) ? env.BOSS_OS_FALLBACK_MAIL_KEY : null;
  return (await resendRecord(row.id, key, fetchImpl))?.last_event ?? null;
}

/** "Simone <simone@sequoiataylor.com>" → the agent addresses an Email Map row sends from. */
export function rowAddresses(row) {
  if (row?.runs === "folded") return ["digest"];
  if (/\bname@sequoiataylor\.com\b/i.test(String(row?.from ?? ""))) return ["*"];
  return [...String(row?.from ?? "").matchAll(/\b([a-z0-9._-]+@sequoiataylor\.com)\b/gi)].map((m) => m[1].toLowerCase());
}

/** A reply Boss OS sent itself to prove the path: marked TEST and from its own domain. Both, so an office that writes "test" still counts. */
export const ownTest = (r) => /^\s*(?:re:\s*)?TEST\b/.test(String(r?.subject ?? "")) && /@sequoiataylor\.com$/i.test(String(r?.email ?? ""));

/**
 * Every receipt the check needs, read once: `{ forSender(row), replies }`. `arrivals` is the
 * Worker's arrivalInputs; `feed` the stored replies (null when they could not be read).
 */
export async function readArrivals({ arrivals, feed, mailbox = null, resend = null, now = Date.now() }) {
  if (!arrivals || !Array.isArray(arrivals.sent) || !Array.isArray(arrivals.mornings)) throw new Error("The arrival inputs were not read.");
  const sent = await Promise.all(arrivals.sent.map(async (row) => ({ ...row, arrival: await receiptFor(row, { mailbox, resend, now }) })));
  const mornings = await Promise.all(arrivals.mornings.map(async (m) => ({ ...m, arrival: m.mail ? await receiptFor(m.mail, { mailbox, resend, now }) : "not_arrived" })));
  const forSender = (row) => {
    const addresses = rowAddresses(row);
    if (!addresses.length) return noProof();
    // Rule 0: a whole day with no agent email recorded proves nothing about any sender.
    if (!sent.length) return unknown("Read no agent email recorded as sent yesterday, so no delivery is proven.");
    const mine = sent.filter((r) => addresses.includes("*") ? /@sequoiataylor\.com$/i.test(r.from_addr ?? "")
      : addresses.includes("digest") ? r.layout === "digest" : addresses.includes(String(r.from_addr ?? "").toLowerCase()));
    const label = addresses.includes("digest") ? "morning emails" : addresses.includes("*") ? "agent emails" : `emails from ${addresses.join(", ")}`;
    if (!mine.length) return result("nothing_due", `No ${label} were sent yesterday.`);
    return arrivalVerdict(mine, `${label} yesterday`);
  };
  let replies;
  if (!feed || !Array.isArray(feed.replies)) replies = unknown("Couldn't read the stored office replies, so none is proven to have reached you.");
  else {
    // Boss OS's own marked test of this path is not an office waiting on her (21 Dec 2026: the 28 Nov test read as a lost reply).
    const real = realReplies(feed.replies).filter((r) => !ownTest(r));
    replies = real.length
      ? arrivalVerdict(replyArrivals(real, mornings, (r) => replyKey("pnp", r), now), "office replies in your morning email")
      : result("nothing_due", "No office has replied to the outreach.");
  }
  return { forSender, replies };
}

function cronKey(repo, file, cron) { return `${repo}:${file}:${cron}`; }
function coverage(schedule, files, deployed) {
  const expected = new Map();
  for (const row of schedule.rows) {
    const trigger = row.trigger;
    if (!trigger?.repo || !trigger.file) continue;
    for (const cron of trigger.crons ?? []) expected.set(cronKey(trigger.repo, trigger.file, cron), { row, cron });
  }
  const defined = new Map();
  for (const { repo, files: entries } of files) {
    for (const file of entries) {
      const crons = new Set([...(file.crons ?? []), ...(deployed?.get(`${repo}:${file.file}`) ?? [])]);
      for (const cron of crons) defined.set(cronKey(repo, file.file, cron), { repo, file: file.file, cron });
    }
  }
  return { defined, expected };
}

/**
 * A cloud-runner job has no cron in any wrangler file: the Schedule is its trigger and the dispatch ledger is the
 * evidence it fired. Started yesterday, or not due yesterday = listed; due with no start = not running.
 */
export function containerCoverage(row, evidence) {
  if (isPausedRow(row)) return "paused";
  if (!evidence?.workflows) return "unknown";
  if (evidence.workflows[row.id]?.source > 0) return "listed";
  return dueOn(row.slots, evidence.day) === true ? "not_running" : "listed";
}

async function proof(read, reason) {
  try { return await read(); } catch { return unknown(reason); }
}

export async function checkOperations({ schedule, scorecard, senders, sites, inputs, launchd, files, readSite, readOutreach, readSender = () => noProof(), readScore, day, senderDrift = [], deployed = new Map() }) {
  if (!schedule.rows.length || !scorecard.rows.length || !senders.rows.length || !sites.rows.length
    || !inputs?.duties?.length || !inputs?.agents?.length || !inputs?.mailboxes?.length) {
    throw new Error("NAMED STOP [OPERATIONS_LIST_EMPTY] An operating inventory source returned zero rows.");
  }
  const rows = [];
  const add = (kind, id, name, aim, find, proofRead = noProof()) => {
    rows.push({ kind, id, name, aim, coverage: find, ...proofRead });
  };
  const dutyMap = new Map(inputs.duties.map((d) => [d.id, d]));
  const agents = new Set(inputs.agents.map((agent) => agent.id));
  const scheduleByDuty = new Map(schedule.rows.filter((r) => r.trigger?.duty).map((r) => [r.trigger.duty, r]));
  const scheduleByLabel = new Map(schedule.rows.flatMap((r) => (r.trigger?.launchd ?? []).map((label) => [label, r])));
  const initiatives = new Map(scorecard.rows.flatMap((r) => r.jobs.map((id) => [id, r])));
  const strays = new Set(findStrays({ schedule, scorecard }).map((r) => r.key));
  const launchLabels = new Set([...scheduleByLabel.keys(), ...launchd.configured, ...(launchd.loaded ?? [])]);
  const { defined, expected } = coverage(schedule, files, deployed);
  const campaign = proof(readOutreach, "Couldn't check whether the office replies reached you.");
  for (const a of inputs.agents) add("agent", a.id, a.name, a.role, a.paused ? "paused" : "listed");
  for (const d of inputs.duties) {
    const row = scheduleByDuty.get(d.id);
    const held = d.paused || !agents.has(d.employeeId);
    add("duty", d.id, d.name, row?.what ?? "Produce the result specified in the duties registry.",
      held ? "paused" : d.scheduled ? "listed" : "not_running",
      row?.id === CAMPAIGN ? await campaign : noProof());
  }
  for (const label of launchLabels) {
    if (!LAUNCHD.test(label)) continue;
    const row = scheduleByLabel.get(label);
    const observed = launchd.loaded?.has(label);
    // Held on purpose (the Schedule row says why): not running is what she asked for (21 Dec 2026: 90 of 148 warnings).
    const find = !row ? "unlisted" : launchd.disabled?.has(label) || (isPausedRow(row) && !observed) ? "paused"
      : observed === undefined ? "unknown" : observed ? "listed" : "not_running";
    add("launchd", label, label, row?.what ?? "Find the schedule owner and intended result.", find,
      row?.id === CAMPAIGN ? await campaign : noProof());
  }
  const fileRepos = new Map(files.map((entry) => [entry.repo, entry]));
  // The same live Worker can be named by two repos (the studios moved to creator-studios). Its cron is listed once,
  // by the repo whose file sets it; the older repo's copy is neither unlisted nor missing.
  const setBy = new Map();
  for (const { repo, files: entries } of files) for (const f of entries) for (const name of f.workers ?? []) for (const cron of f.crons) {
    const key = `${name} ${cron}`;
    setBy.set(key, (setBy.get(key) ?? new Set()).add(repo));
  }
  const setElsewhere = (repo, file, cron) => (file?.workers ?? []).some((name) => [...(setBy.get(`${name} ${cron}`) ?? [])].some((r) => r !== repo));
  for (const id of new Set([...defined.keys(), ...expected.keys()])) {
    const planned = expected.get(id);
    const row = planned?.row;
    const declared = defined.get(id);
    const { repo, file } = declared ?? row.trigger;
    const cron = declared?.cron ?? planned.cron;
    const observation = fileRepos.get(repo);
    const actual = observation?.files.find((entry) => entry.file === file);
    if (!row && !actual?.crons.includes(cron) && setElsewhere(repo, actual, cron)) continue;
    const dispatch = row?.trigger.clock === "worker";
    const kind = WORKFLOW.test(file) ? "workflow" : "worker_cron";
    const registered = deployed.get(`${repo}:${file}`);
    const codeHasTrigger = dispatch ? actual?.dispatch?.includes(row.trigger.event) : actual?.crons.includes(cron);
    const active = kind === "workflow" ? observation?.active?.has(file) : registered?.has(cron);
    let find = !row ? "unlisted" : !observation ? "unknown" : !codeHasTrigger || active === false ? "not_running"
      : active === undefined ? "unknown" : "listed";
    // A workflow switched off on GitHub runs nothing, listed or not.
    if (!row && active === false) find = "paused";
    if (dispatch && isContainerEvent(row.trigger.event)) find = containerCoverage(row, inputs.workerEvidence);
    if (row && isPausedRow(row) && active !== true) find = "paused";
    add(kind, id, row?.name ?? `${repo}/${file}`, row?.what ?? "Find the schedule owner and intended result.", find);
  }
  for (const row of schedule.rows) {
    const initiative = initiatives.get(row.id);
    const duty = row.trigger?.duty;
    const find = isPausedRow(row) ? "paused" : duty && !dutyMap.has(duty) ? "not_running" : strays.has(`schedule:${row.id}`) ? "unlisted" : "listed";
    add("schedule", row.id, row.name, initiative?.result ?? row.what, find, row.id === CAMPAIGN ? await campaign : noProof());
  }
  rows.push(...workerChecks(schedule, inputs, launchd));
  for (const s of senders.rows) add("sender", s.id, s.sender + " · " + s.id, s.what, "listed",
    s.id === CAMPAIGN ? await campaign : await proof(() => readSender(s), "Couldn't check whether this sender's email arrived."));
  for (const path of senderDrift) add("sender", path, path, "Find the sender’s recipient and expected delivery.", "unlisted");
  for (const m of inputs.mailboxes) add("mailbox", m.id, m.name, `Receive mail and deliver it through ${m.handler}.`, "listed",
    m.id === CAMPAIGN ? await campaign : noProof());

  // Each scorecard metric belongs to the initiative. A healthy total can hide a dead contributor.
  const rowsById = new Map(schedule.rows.map((r) => [r.id, r]));
  const taskReads = [
    ...scorecard.rows.map((r) => async () => {
      // Every job behind this number is held on purpose, so a short number is the pause, not a fault.
      const held = r.jobs.length > 0 && r.jobs.every((id) => isPausedRow(rowsById.get(id)));
      const aim = held ? result("nothing_due", "Every job behind this result is paused.")
        : await proof(() => readScore(r), `Couldn't check ${r.real.label}.`);
      add("initiative", r.id, r.initiative, r.result, held ? "paused" : "listed", aim);
    }),
    ...sites.rows.map((s) => async () => {
      const aim = s.status === "parked" ? noProof()
        : await proof(() => readSite(s), "Couldn't reach the public site.");
      add("site", s.id, s.name, s.status === "redirect" ? "Redirect visitors to the live guide." : "Open the published site for a visitor.",
        s.status === "parked" ? "paused" : "listed", aim);
    }),
  ];
  // Bound provider concurrency without skipping the rest of the inventory on a slow source.
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let task = taskReads.shift(); task; task = taskReads.shift()) await task();
  }));
  rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const issues = [];
  // The campaign sits under several inventories. One delivery miss needs only one owner line.
  const reported = new Set();
  for (const row of rows) {
    if (row.coverage === "unlisted") issues.push(`NOT WORKING: ${row.name} — present in code or launchd, missing from the expected list.`);
    if (row.coverage === "not_running") issues.push(`NOT WORKING: ${row.name} — listed, but the configured trigger or active duty is missing.`);
    const issueKey = row.id.startsWith("worker-check:") ? row.id : row.evidence;
    if (row.coverage === "paused" || !["missing", "unknown"].includes(row.state) || reported.has(issueKey)) continue;
    reported.add(issueKey);
    issues.push(`${row.state === "missing" ? "NOT WORKING" : "COULDN'T CHECK"}: ${row.name} — ${row.evidence}`);
  }
  const needsProof = rows.filter((r) => r.coverage !== "paused" && r.state === "no_proof").length;
  if (needsProof) issues.push(`${needsProof} active or expected items have no proof yet.`);
  const unchecked = rows.filter((r) => r.coverage === "unknown").length;
  if (unchecked) issues.push(`COULDN'T CHECK: ${unchecked} triggers — live scheduler state was unavailable.`);
  const proposal = isMonday(day) && needsProof
    ? "This week, wire receiving-end reads for senders and handlers before using run receipts to judge reliability." : null;
  return { rows, issues, proposal };
}

async function readLaunchd() {
  const dir = join(homedir(), "Library", "LaunchAgents");
  const launch = async (...args) => {
    try { return (await command("launchctl", args, { timeout: 2_000 })).stdout; } catch { return null; }
  };
  const [list, disabled] = await Promise.all([launch("list"), launch("print-disabled", `gui/${process.getuid?.()}`)]);
  const configured = new Set();
  const activity = {};
  // Labels with a log of their own, written or not: the ones whose silence means something.
  const logged = new Set();
  try {
    await stat(dir);
    const paths = new Map();
    for (const [label, xml] of Object.entries(installedPlists(dir))) {
      configured.add(label);
      for (const [, value] of xml.matchAll(/<key>Standard(?:Out|Error)Path<\/key>\s*<string>([^<]+)<\/string>/g)) {
        const path = value.replaceAll("&amp;", "&");
        const labels = paths.get(path) ?? new Set();
        labels.add(label);
        paths.set(path, labels);
      }
    }
    for (const [path, labels] of paths) {
      if (labels.size !== 1) continue;
      const label = [...labels][0];
      logged.add(label);
      const log = await stat(path).catch(() => null);
      if (log?.isFile() && log.size > 0) {
        const day = dayOf(log.mtimeMs);
        (activity[label] ??= new Set()).add(day);
      }
    }
  } catch { /* Installed files and the loaded list are independent evidence. */ }
  return {
    configured,
    activity,
    logged,
    loaded: list === null ? null : new Set(list.split("\n").map((line) => line.trim().split(/\s+/)[2]).filter((label) => LAUNCHD.test(label ?? ""))),
    disabled: disabled === null ? null : new Set([...disabled.matchAll(/"([^"]+)" => (?:disabled|true)/g)].map((match) => match[1])),
  };
}

async function readBossCode(senders) {
  const { stdout } = await command("git", ["-C", ROOT, "ls-files", "-z"], { timeout: 3_000 });
  const tracked = stdout.split("\0").filter(Boolean);
  const paths = tracked.filter((f) => CODE.test(f) && !/(^|\/)(?:fixtures?|tests?)\//.test(f));
  const labels = new Set();
  const files = [];
  for (const file of paths) {
    const content = await readFile(join(ROOT, file), "utf8");
    if (WORKFLOW.test(file)) {
      const entry = workflowEntry(file, content);
      if (entry) files.push(entry);
    } else if (WORKER.test(file)) {
      const crons = wranglerCrons(content);
      const worker = /^[ \t]*["']?name["']?[ \t]*[=:][ \t]*["']([a-z0-9-]+)["']/m.exec(content)?.[1];
      if (crons.length || worker) files.push({ file, crons, worker });
    } else {
      for (const label of Object.keys(installerJobs(content))) labels.add(label);
      for (const match of content.matchAll(/^LABEL="(com\.seq\.[\w.-]+)"$/gm)) labels.add(match[1]);
      if (file.endsWith(".plist")) labels.add(file.split("/").at(-1).replace(/\.plist$/, ""));
    }
  }
  const cited = citedIn(senders, "boss-os");
  const candidates = tracked.filter((file) => isScanned(file) && !cited.has(file));
  const code = [];
  // Batch filesystem reads so the scan does not exhaust the Mac's file table.
  for (let start = 0; start < candidates.length; start += 32) {
    code.push(...await Promise.all(candidates.slice(start, start + 32).map(async (file) => ({
      file, source: await readFile(join(ROOT, file), "utf8"),
    }))));
  }
  return { files, labels, senderDrift: uncovered(code, senders, "boss-os") };
}

async function activeWorkflows(repo, gh) {
  try {
    const { stdout } = await gh("gh", ["api", `repos/seq23/${repo}/actions/workflows?per_page=100`], { timeout: 4_000 });
    const list = JSON.parse(stdout);
    return Array.isArray(list.workflows) && list.total_count === list.workflows.length
      ? new Set(list.workflows.filter((w) => w.state === "active").map((w) => w.path)) : null;
  } catch { return null; }
}

/** A Worker's live crons; undefined when there is no such Worker (404), null when it could not be read. */
async function workerSchedules(worker, { env, fetch }) {
  if (!worker || !env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) return null;
  try {
    const account = encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID);
    const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${worker}/schedules`;
    const r = await fetch(url, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } });
    if (r.status === 404) return undefined;
    if (!r.ok) return null;
    const body = await r.json();
    const schedules = body.result?.schedules;
    return body.success && Array.isArray(schedules) && schedules.every((row) => typeof row?.cron === "string")
      ? new Set(schedules.map((row) => row.cron)) : null;
  } catch { return null; }
}

/**
 * The live crons across a config's Worker names. A name never deployed (404) is not evidence; any name that could not
 * be read leaves the whole list unread, so a production cron is never called missing off a development answer.
 */
export async function liveSchedules(names, ctx) {
  const answers = await Promise.all(names.map((name) => workerSchedules(name, ctx)));
  if (answers.includes(null)) return null;
  const live = answers.filter(Boolean);
  return live.length ? new Set(live.flatMap((crons) => [...crons])) : null;
}

const siteOf = (host) => host.split(".").slice(-2).join(".");

/**
 * What a visitor gets at this address. A redirect inside the site's own domain is followed to its page; a sign-in
 * page or a health answer is that address working (21 Dec 2026: ten healthy sites read "couldn't check").
 */
export async function readSite(site, fetch) {
  let target = new URL(site.url);
  const home = siteOf(target.hostname);
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(target, { redirect: "manual" });
    try {
      const { status } = response;
      const type = response.headers.get("content-type") ?? "";
      const location = [301, 302, 303, 307, 308].includes(status) ? response.headers.get("location") : null;
      if (location) {
        if (site.status === "redirect") return result("verified", `${target.hostname} returns its public redirect.`);
        const next = new URL(location, target);
        if (next.hostname.endsWith(".cloudflareaccess.com")) return result("verified", `${target.hostname} answered with its sign-in page.`);
        if (siteOf(next.hostname) === home) { target = next; continue; }
        return unknown(`${target.hostname} sends visitors to ${next.hostname}; the published page wasn't verified.`);
      }
      if (status >= 500 || status === 404 || status === 410) return missing(`${target.hostname} returned HTTP ${status} to a visitor.`);
      if (status === 401) return result("verified", `${target.hostname} answered and asked for a sign-in.`);
      if (site.status !== "redirect" && response.ok && type.includes("text/html")) return result("verified", `${target.hostname} served its public HTML page.`);
      if (response.ok && type.includes("json") && /health/.test(target.pathname)) return result("verified", `${target.hostname} answered its health check.`);
      return unknown(`${target.hostname} returned HTTP ${status}; the published page wasn't verified.`);
    } finally { await response.body?.cancel(); }
  }
  return unknown(`${target.hostname} kept redirecting; the published page wasn't verified.`);
}

export async function runOperationsCheck(api, { env = process.env, fetchImpl = fetch } = {}) {
  const input = await api("GET", "/operations/inputs");
  if (input.checked || input.stopped) return;
  const [schedule, scorecard, senders, sites, readiness, launchd] = await Promise.all([
    readJson("schedule/manifest.json"), readJson("scorecard/manifest.json"), readJson("emailMap/manifest.json"),
    readJson("maps/sites.json"), readJson("searchReadiness/sites.json"), readLaunchd(),
  ]);
  const code = await readBossCode(senders);
  for (const label of code.labels) launchd.configured.add(label);
  if (input.workerEvidence) input.workerEvidence.siteAudit = await readSiteAudit(input.workerEvidence.day, readiness, env);
  if (input.workerEvidence) input.workerEvidence.mailCounts = await readMailCounts(input.workerEvidence.day, schedule, env);

  const timeout = AbortSignal.timeout(45_000);
  const boundedFetch = (url, init) => fetchImpl(url, { ...init, signal: AbortSignal.any([timeout, AbortSignal.timeout(7_000)]) });
  const ctx = { ...macContext({ env, sites: readiness }), fetch: boundedFetch,
    gh: (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 << 20, timeout: 4_000 }),
  };
  const deployed = new Map();
  await Promise.all(code.files.filter((file) => file.worker).map(async (file) => {
    const schedules = await workerSchedules(file.worker, ctx);
    if (schedules) deployed.set(`boss-os:${file.file}`, schedules);
  }));
  const repos = [...new Set(schedule.rows.map((row) => row.trigger?.repo).filter(Boolean))];
  const scans = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let repo = repos.shift(); repo; repo = repos.shift()) {
      try {
        const files = repo === "boss-os" ? code.files : scheduleRepoDir(repo, ROOT) && repoCronFiles(repo, ROOT, { fetch: false });
        if (files) scans.push({ repo, files, active: files.some((file) => WORKFLOW.test(file.file)) ? await activeWorkflows(repo, command) : null });
        // Every repo's Workers, not only Boss OS's: 23 crons read "live scheduler state was unavailable" each day.
        if (repo !== "boss-os") for (const file of files ?? []) {
          const live = await liveSchedules(file.workers ?? [], ctx);
          if (live) deployed.set(`${repo}:${file.file}`, live);
        }
      } catch { /* No observation for this repo; its expected entries show unknown. */ }
    }
  }));
  // One read of every receipt (scripts/ops/lib/simone-operations.mjs readArrivals): agent mail by her
  // Gmail when Boss OS holds a read-only grant, else Resend's delivery event; office replies by the
  // morning emails that carried them.
  const receipts = (async () => {
    let feed = null;
    try { feed = await senderClient(localConfig(env), boundedFetch).replies(dayOf(Date.now(), undefined, -REPLY_LOOKBACK_DAYS)); } catch { feed = null; }
    return readArrivals({ arrivals: input.arrivals, feed, now: Date.now(),
      mailbox: await personalSearch(env, boundedFetch),
      resend: (row) => resendEvent(row, env, boundedFetch) });
  })();
  receipts.catch(() => {});
  const report = await checkOperations({
    schedule, scorecard, senders, sites, inputs: input, launchd, files: scans, day: input.day, deployed, senderDrift: code.senderDrift,
    readSite: (site) => readSite(site, boundedFetch),
    readScore: async (row) => {
      const metric = row.real;
      if (!row.start) return noProof();
      if (input.day < floorDate(metric.by, row.start)) {
        return result("nothing_due", `Scorecard proof for ${metric.label} is not due yet.`);
      }
      // GitHub reports may be produced by the job itself. Its roll-ups stay on the Scorecard.
      if (!["d1", "gsc", "gumroad", "stripe", "airtable", "t2r", "revenuecat"].includes(metric.reader)) return noProof();
      const read = await readMetric(metric, ctx);
      if (read.error || !Number.isFinite(read.raw)) return unknown(`Couldn't check ${metric.label}.`);
      if (metric.floor?.op !== ">=") return unknown(`Read ${metric.label}; a trend comparison needs the Scorecard's historical reading.`);
      return result(read.raw >= metric.floor.value ? "verified" : "missing", `${metric.label}: ${read.raw} (target ${metric.floor.value}).`);
    },
    readOutreach: async () => (await receipts).replies,
    readSender: async (row) => (await receipts).forSender(row),
  });
  return api("POST", "/operations/report", { day: input.day, ...report });
}
