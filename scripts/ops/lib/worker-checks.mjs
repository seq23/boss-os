import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CENTRAL, dayOf, instantAt, startOfDay, wallClock } from "../../../src/shared/boss/schedule/clock.mjs";
import { maxQuietMs } from "../../../src/shared/boss/supervision/owed.mjs";
import { isContainerEvent } from "../../../src/shared/boss/schedule/runner.mjs";
import { statusOf } from "../../../src/shared/boss/businessMap.mjs";
import { isPausedRow } from "../red-jobs.mjs";
import { slotTimes } from "./schedule.mjs";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** Was a row with these slots due on `day` (Central)? null = it has no slots to judge by. */
export function dueOn(slots, day) {
  if (!slots?.length) return null;
  const [y, m, d] = day.split("-").map(Number);
  const { dow } = wallClock(instantAt(CENTRAL, y, m, d, 12));
  return slots.some((slot) => {
    if (/^(always|every |hourly )/.test(slot)) return true;
    const [days] = slot.split(" ");
    if (days.startsWith("day")) return days.split(",").includes(`day${d}`);
    return slotTimes(slot).some((time) => time.day === DAYS[dow]);
  });
}

/**
 * What a duty job is judged on: the batch filed on or after the last day it was due (so a late finish counts for
 * that run and never for a due day that filed nothing), plus older tasks never finished. null = not read.
 */
function dutyBatch(slots, duty, day, evidence) {
  if (!evidence.dutyBatches) return null;
  const batch = evidence.dutyBatches[duty];
  if (!batch) return { source: 0, handled: 0 };
  let owedSince = day;
  for (let back = 0; back < 40 && dueOn(slots, owedSince) === false; back++) {
    owedSince = dayOf(Date.parse(`${owedSince}T18:00:00Z`), CENTRAL, -1);
  }
  const current = batch.day >= owedSince;
  return { source: (current ? batch.source : batch.open) + batch.carried, handled: current ? batch.handled : 0,
    filed: current && batch.day !== day ? batch.day : null, waiting: batch.waiting };
}

function readCount(spec, duty, evidence, batch) {
  if (spec.count === "duty-input") return batch ? batch.source : null;
  if (spec.count === "duty-handled") return batch ? batch.handled : null;
  if (spec.count === "sites") return evidence.siteAudit?.source ?? null;
  if (spec.count === "site-audit") return evidence.siteAudit?.handled ?? null;
  if (spec.count === "properties") return evidence.propertyCount ?? null;
  if (spec.count === "mail-listed" || spec.count === "mail-handled") {
    const day = evidence.mailCounts?.[spec.state];
    if (!day) return null;
    // A mailbox that went unread that day cannot vouch for its handled count.
    if (spec.count === "mail-handled") return day.unread?.length ? null : day.handled;
    return day.source;
  }
  if (spec.count === "property-read") {
    if (!evidence.properties) return null;
    const result = evidence.properties[spec.reader];
    return result && result.handled < result.source ? null : result?.handled ?? 0;
  }
  return null;
}

/**
 * Toni's listed and handled message counts for `day`, read from each job's own state file (toni-mail.mjs
 * `mailCounts`), keyed by the state name the manifest gives (`"count": "mail-listed", "state": "risk-watch"`).
 * A state file that is missing, unreadable or has no entry for that day gives no counts, so the row reads
 * "couldn't check", never 0.
 */
export async function readMailCounts(day, schedule, env = process.env) {
  if (!day) return null;
  const states = [...new Set(Object.values(schedule?.workerJobs ?? {}).flatMap((job) => [job.source, job.handled])
    .filter((spec) => /^mail-(?:listed|handled)$/.test(spec?.count ?? "") && /^[a-z-]+$/.test(spec.state ?? "")).map((spec) => spec.state))];
  const dir = env.BOSS_OS_STATE_DIR ?? join(homedir(), ".boss-os", "duties");
  const read = await Promise.all(states.map(async (state) => {
    try {
      const counts = JSON.parse(await readFile(join(dir, `${state}.json`), "utf8"))?.counts?.[day];
      return Number.isSafeInteger(counts?.source) && Number.isSafeInteger(counts?.handled) && Array.isArray(counts.unread ?? [])
        ? [state, { source: counts.source, handled: counts.handled, unread: counts.unread ?? [] }] : null;
    } catch { return null; }
  }));
  return Object.fromEntries(read.filter(Boolean));
}

/** Compare the current audit's target list with the saved sites that reached a verdict. */
export async function readSiteAudit(day, sites, env) {
  if (!day || !Array.isArray(sites?.grid_repos) || !sites.grid_repos.length) return null;
  const domains = new Set(sites.grid_repos.map(({ domain }) => domain));
  const dir = env.SEARCH_READINESS_DIR ?? join(homedir(), ".boss-os", "search-readiness");
  const nextUtcDay = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
  const read = await Promise.all([day, nextUtcDay].map(async (fileDay) => {
    try {
      const report = JSON.parse(await readFile(join(dir, `results-${fileDay}.json`), "utf8"));
      return Number.isFinite(Date.parse(report.at)) && dayOf(report.at) === day && Array.isArray(report.sites) ? report : null;
    } catch { return null; }
  }));
  const report = read.filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const handled = report && new Set(report.sites.filter((site) => domains.has(site.site?.domain)
    && site.results?.some((reading) => ["pass", "fail"].includes(reading.status))).map((site) => site.site.domain)).size;
  return { source: domains.size, handled: handled ?? null };
}

function check(job, schedule, id, evidence, launchd) {
  const day = evidence?.day;
  const trigger = schedule?.trigger ?? {};
  const noReading = () => ({ state: "unknown", evidence: "Couldn't check: today's count sources were unavailable." });
  if (!day) return noReading();
  const receipt = evidence.workflows?.[schedule?.id] ?? evidence.runs?.[trigger.duty] ?? evidence.worker?.[id];
  const due = dueOn(schedule?.slots, day);
  const onDay = (label) => launchd.activity?.[label]?.has(day);
  // A log keeps only its last write. One written since says nothing about `day`: never proof that day's run happened.
  const wroteSince = (label) => [...(launchd.activity?.[label] ?? [])].some((wrote) => wrote > day);
  // Its own log exists to be judged and holds no write on or after a day it was due: the job did not run.
  const silent = (labels) => due === true && labels.some((label) => launchd.logged?.has(label)) && !labels.some((label) => onDay(label) || wroteSince(label));
  const silence = () => ({ state: "missing", evidence: `${day}: a run was due, but the job's own log was not written that day or since.` });
  if (job.kind === "plumbing") {
    if (receipt?.source > 0) return receipt.handled > 0
      ? { state: "verified", evidence: `${day}: a successful run was recorded.` }
      : { state: "missing", evidence: `${day}: runs were recorded, but none finished successfully.` };
    if ((job.label ? [job.label] : trigger.launchd ?? []).some(onDay)) {
      return { state: "verified", evidence: `${day}: the job wrote to its dedicated launchd log.` };
    }
    if (due === false) return { state: "nothing_due", evidence: `${day}: no run was scheduled.` };
    if (due && (trigger.clock === "worker" && evidence.workflows || trigger.duty && evidence.runs || receipt)) {
      return { state: "missing", evidence: `${day}: a run was due, but its run ledger has no receipt.` };
    }
    if (silent(job.label ? [job.label] : trigger.launchd ?? [])) return silence();
    if ((job.label ? [job.label] : trigger.launchd ?? []).some(wroteSince)) return { state: "no_proof", evidence: `${day}: its log was written again since, so it can't show that day's run.` };
    // The ledgers were read and none of them covers this job: a standing gap, counted as "no proof yet", never a new
    // warning each morning. A ledger that could NOT be read is still "couldn't check".
    if (evidence.runs && evidence.workflows && evidence.worker) return { state: "no_proof", evidence: `${day}: nothing records its runs yet.` };
    return { state: "unknown", evidence: `${day}: couldn't check for a dated run receipt.` };
  }

  // Nobody has wired a count for this job, so its items can't be judged on any day. That is a standing gap, not
  // today's fault: say what its run record shows and keep it in the "no proof yet" total (21 Dec 2026: 40 such
  // jobs were a "couldn't check" warning every morning). A run that failed is still said.
  if (job.source?.count === "unavailable" || job.handled?.count === "unavailable") {
    if (receipt?.source > 0 && !receipt.handled) return { state: "missing", evidence: `${day}: runs were recorded, but none finished successfully.` };
    if (receipt?.handled > 0 || (trigger.launchd ?? []).some(onDay)) return { state: "no_proof", ran: true, evidence: `${day}: it ran; what it handled isn't counted yet.` };
    if (due === false) return { state: "nothing_due", evidence: `${day}: no run was scheduled.` };
    if (due && evidence.workflows && isContainerEvent(trigger.event)) return { state: "missing", evidence: `${day}: a cloud run was due and none was started.` };
    if (silent(trigger.launchd ?? [])) return silence();
    if (!evidence.runs || !evidence.workflows) return { state: "unknown", evidence: `${day}: couldn't read the run ledgers.` };
    return { state: "no_proof", evidence: `${day}: nothing records its runs or what it handled yet.` };
  }
  const batch = job.source?.count === "duty-input" ? dutyBatch(schedule?.slots, trigger.duty, day, evidence) : null;
  const source = readCount(job.source, trigger.duty, evidence, batch);
  const handled = readCount(job.handled, trigger.duty, evidence, batch);
  // A batch that could not be read cannot say nothing is owed: a late finish may be waiting to be counted.
  const unread = job.source?.count === "duty-input" && !batch;
  if (due === false && !unread && !receipt?.source && !handled && !batch?.source) return { state: "nothing_due", evidence: `${day}: no run was scheduled.` };
  if (!Number.isSafeInteger(source) || !Number.isSafeInteger(handled) || source < 0 || handled < 0) {
    const absent = [
      source === null && (job.source.evidence ?? "the source count"),
      handled === null && (job.handled.evidence ?? "the handled count"),
    ].filter(Boolean);
    return { state: "unknown", evidence: `${day}: couldn't check ${absent.join(" or ") || "the source and handled counts"}.` };
  }
  const counted = `${day}: handled ${handled} of ${source} source items${batch?.filed ? ` (filed ${batch.filed})` : ""}`;
  if (handled < source) {
    const work = { owed: source, done: handled };
    // Held for AI plan room is a wait, not a miss, until the job has been owed it longer than one run to the next.
    const { waiting } = batch ?? {};
    return waiting && startOfDay(Date.parse(`${day}T18:00:00Z`) + 86_400_000) - waiting.since <= maxQuietMs(schedule?.slots)
      ? { state: "nothing_due", evidence: `${counted}; the rest is waiting for AI plan room.`, work: { ...work, until: waiting.until } }
      : { state: "missing", evidence: `${counted}.`, work };
  }
  // A mail count of zero is a reading (the mailboxes were listed and held nothing); a duty input of zero is not.
  // Its owner is switched off on the business map (Noelle), so no task being filed is what "off" means.
  if (source === 0 && statusOf(job.owner) === "off") return { state: "nothing_due", evidence: `${day}: ${job.owner} is switched off, so nothing was due.` };
  if (source === 0 && due && job.source.count !== "mail-listed") return { state: "unknown", evidence: `${day}: couldn't check coverage; a duty was due, but no input task was filed.` };
  return source === 0
    ? { state: "nothing_due", evidence: `${day}: the source had no items to handle.`, work: { owed: 0, done: 0 } }
    : { state: "verified", evidence: `${counted}.`, work: { owed: source, done: handled } };
}

/** Reuse Simone's report row states and evidence so the existing alert path handles misses. */
export function workerChecks(schedule, inputs, launchd) {
  const schedules = new Map(schedule.rows.map((r) => [r.id, r]));
  const duties = new Map(inputs.duties.map((d) => [d.id, d]));
  return Object.entries(schedule.workerJobs ?? {}).flatMap(([id, job]) => {
    if (job.oneShot || job.source?.count === "existing") return [];
    const row = schedules.get(job.schedule ?? id);
    const trigger = row?.trigger ?? {};
    const label = job.label ?? trigger.launchd?.[0];
    const paused = isPausedRow(row) || duties.get(trigger.duty)?.paused || (label && launchd.disabled?.has(label));
    return [{
      kind: "schedule",
      id: `worker-check:${id}`,
      name: `${job.owner} · ${row?.name ?? job.call ?? label ?? id}`,
      aim: job.kind === "plumbing" ? "Confirm a scheduled run." : "Compare source items with handled items.",
      coverage: paused ? "paused" : "listed",
      ...(paused ? { state: "nothing_due", evidence: "The job is paused." } : check(job, row, id, inputs.workerEvidence, launchd)),
    }];
  });
}
