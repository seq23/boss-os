/**
 * ONE FLIPPER FOR "OFF" (On and off, step 2, 23 Dec 2026).
 *
 * Her words: "i feel like the other session wp xmas blitz 1 can just do 1-4 and u do the rest".
 *
 * Only two kinds of switch already have a safe, reversible off, and only those are reached:
 *   duty:<id>        a Boss OS duty, paused by pauseDuty (versioned, audited, resume starts from the next proper time)
 *   launchd:<label>  a job on her Mac, paused by ~/bin/pause-job (one list, unloaded, undone by --resume)
 * Everything else a job can be started from (a GitHub timer, a Cloudflare cron, a Buffer queue, a pin feed,
 * West Peek OS, the Worker's own clock) has NO switch here. Such a part is NAMED ("cannot"), never shown as
 * stopped, and the read-back (model.mjs) keeps saying "on" while it is open.
 *
 * Several askers can hold one job off (her, "Noelle off", "Stop everything"). The job comes back only when the
 * last one lets go, and never if it was seen off when the first one asked. Pure: the Worker and the tests share it.
 */
import { BY_HAND, JOBS, classesFor } from "./cover.mjs";
import { PIN_FEEDS, POSTER_CHECKS, POSTERS } from "./posting.mjs";
import { categoriesFromMap } from "../repos/categories.mjs";
import REPOS from "../maps/repos.json" with { type: "json" };
import { pageHolderName } from "./pages.mjs";

/** Friends' repos are see only (panel ruling, 23 Dec 2026): a stop never switches their jobs. A map that cannot
 *  be read leaves EVERY repo see only, which the page then says. */
const CATEGORIES = categoriesFromMap(REPOS);
export const seeOnly = (repo) => (CATEGORIES.problem ? true : CATEGORIES.friends.includes(repo));

/** GitHub jobs that are never switched from here (panel ruling: never receipts, security or backups): the
 *  database backup, the keep-alives that stop a database going to sleep, the key check, and every job a
 *  customer is waiting on. Two of those also carry reminders a person is owed (the senior-living lead clock:
 *  seat release and family follow-ups; the lifecycle mail: the trial-ending reminder), so the whole job stays.
 *  Named by Schedule row, never by a word match. */
export const NEVER_WORKFLOWS = Object.freeze([
  "wkys-db-backup", "aplayer-mode-supabase-keep-alive", "dailystory-supabase-keep-alive", "wpp-llm-credential-check",
  "local-guides-generator-senior-tick", "dailystory-lifecycle-emails",
  ...JOBS.customer,
]);

/** Mac jobs that are never paused (the same set as ~/bin/paused-jobs NEVER_PAUSE): every land and every resume needs them. */
export const NEVER_PAUSE = Object.freeze(["com.seq.post-land-check", "com.seq.resume-paused"]);

/** The job that reports and applies these switches: switching it off would leave nothing to switch anything back on. */
export const SELF_LABEL = "com.seq.boss-switch-report";
const NEVER_FROM_HERE = Object.freeze([...NEVER_PAUSE, SELF_LABEL]);

/** Starts the why of every pause this page makes, so the Mac only ever resumes what it paused itself. */
export const MAC_WHY_PREFIX = "Boss OS switch";

export const HOLDERS = Object.freeze({ owner: "You", "stop:noelle": "Noelle off", "stop:everything": "Stop everything" });
export const isHolder = (h) => typeof h === "string" && Object.hasOwn(HOLDERS, h);
/** Who holds a switch, in her words: the three fixed holders, and the per-site page pauses (pages.mjs). */
export const holderName = (h) => HOLDERS[h] ?? pageHolderName(h) ?? h;

const isWorkflow = (file) => /^\.github\/workflows\//.test(file ?? "");

/**
 * What switching this Schedule row off can reach, and what it cannot.
 * `reach`: `{ key, kind: "duty"|"launchd", id }`. `cannot`: sentences, in her words.
 */
export function targetsOf(row) {
  const t = row.trigger ?? {};
  const reach = [];
  const cannot = [];
  if (row.system === "west-peek-os" || t.wpos) {
    cannot.push("It runs in West Peek OS, and this page has no switch there.");
    return { reach, cannot };
  }
  if (row.system === "cloudflare") {
    cannot.push("It runs on a Cloudflare timer, and this page has no switch there.");
    return { reach, cannot };
  }
  if (isWorkflow(t.file) && t.repo && seeOnly(t.repo)) {
    cannot.push("A friend's site: see only. This page never switches it.");
  } else if (isWorkflow(t.file) && t.repo && NEVER_WORKFLOWS.includes(row.id)) {
    cannot.push("A backup, keep-alive, key check or customer mail: this page never switches it.");
  } else if (isWorkflow(t.file) && t.repo) {
    // Her Mac switches it, with her own GitHub sign-in (scripts/ops/switch-report.mjs).
    const id = workflowId(t.repo, t.file);
    reach.push({ key: `workflow:${id}`, kind: "workflow", id });
  } else if (t.clock === "worker" && !t.duty) {
    cannot.push("Boss OS's own clock starts it, and it has no switch of its own.");
  }
  for (const label of t.launchd ?? []) {
    if (NEVER_FROM_HERE.includes(label)) cannot.push("Its Mac job is a safety job that is never switched off.");
    else reach.push({ key: `launchd:${label}`, kind: "launchd", id: label });
  }
  if (t.duty) reach.push({ key: `duty:${t.duty}`, kind: "duty", id: t.duty });
  return { reach, cannot };
}

/** `repo/file.yml`: how one GitHub workflow is named in a want. */
export const workflowId = (repo, file) => `${repo}/${file.replace(/^\.github\/workflows\//, "")}`;

/** A key as it is written in switch_wants, split and checked: null for anything that is not a target. */
export function parseKey(key) {
  const m = /^(?:(duty|launchd):([A-Za-z0-9._-]{1,120})|(workflow):([A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,120}\.ya?ml))$/.exec(typeof key === "string" ? key : "");
  return m ? { kind: m[1] ?? m[3], id: m[2] ?? m[4] } : null;
}

/**
 * What to do with each switched thing, from its want rows.
 * `wants`: `[{ key, holder, was_on, lifted_at }]`. Returns per key `hold` (keep it off), `restore` (put it back)
 * or `drop` (nothing to put back: delete its rows).
 */
export function plan(wants) {
  const byKey = new Map();
  for (const w of wants) byKey.set(w.key, [...(byKey.get(w.key) ?? []), w]);
  const out = new Map();
  for (const [key, rows] of byKey) {
    if (rows.some((w) => w.lifted_at == null)) out.set(key, "hold");
    // A duty comes back only when every asker saw it on. A Mac job comes back unless an asker saw it off: asked
    // while the Mac was asleep it is "not seen", the Mac still pauses it on waking, and it must still come back.
    // Asking the Mac to put back a job this page never paused changes nothing there.
    else {
      // A workflow is switched by her Mac too, which records what it switched off and turns only that back on.
      const mac = parseKey(key)?.kind !== "duty";
      out.set(key, rows.every((w) => (mac ? w.was_on !== 0 : w.was_on === 1)) ? "restore" : "drop");
    }
  }
  return out;
}

/**
 * What to record for a new asker: what was true before ANY asker, never what an earlier asker left behind.
 * Rows still there mean the job is still ours to put back, so the new asker inherits their answer.
 */
export function wasOnFor(existing, seenOn) {
  if (existing.length) {
    if (existing.some((w) => w.was_on === 0)) return 0;
    return existing.every((w) => w.was_on === 1) ? 1 : null;
  }
  return seenOn === true ? 1 : seenOn === false ? 0 : null;
}

/** The words for one row's Off: what stays on first, then what is switched off. */
export function confirmFor(name, { reach, cannot }) {
  const stays = cannot.length ? cannot.join(" ") : "Nothing else starts it.";
  const off = reach.map((r) => (r.kind === "duty" ? "its Boss OS duty" : r.kind === "workflow" ? `its GitHub workflow (${r.id}), from your Mac within five minutes of it being awake` : `its Mac job (${r.id})`));
  return `Stays on: ${stays} Switched off: ${off.length ? off.join(" and ") : "nothing"}. ${name} comes back the way it was when you tap On.`;
}

/**
 * The words before "Stop everything" or "Noelle off": what stays on FIRST (search by her setting, what has no
 * switch here, what nobody can read), then what is switched off.
 */
export function stopConfirm({ command, keepsSearch, manifest }) {
  const classes = classesFor(command, keepsSearch);
  const covered = new Set(classes.flatMap((c) => JOBS[c]));
  const rows = manifest.rows.filter((r) => covered.has(r.id));
  const switched = [];
  const stays = [];
  if (command === "everything" && keepsSearch) stays.push("Search jobs (the pages and checks that bring in visitors) keep running, as you set.");
  const noSwitch = [];
  let onGitHub = 0;
  for (const r of rows) {
    const { reach, cannot } = targetsOf(r);
    if (reach.some((t) => t.kind === "workflow")) onGitHub++;
    if (reach.length) switched.push(r.name);
    if (cannot.length || !reach.length) noSwitch.push(r.name);
  }
  if (noSwitch.length) {
    stays.push(`${noSwitch.length} ${noSwitch.length === 1 ? "job runs" : "jobs run"} where this page has no switch yet and keep running (${noSwitch.slice(0, 4).join(", ")}${noSwitch.length > 4 ? `, and ${noSwitch.length - 4} more` : ""}).`);
  }
  if (onGitHub) stays.push(`${onGitHub} GitHub ${onGitHub === 1 ? "job is" : "jobs are"} switched off by your Mac within five minutes of it being awake, and keep running until then.`);
  for (const b of BY_HAND) if (classes.includes(b.cls)) stays.push(`${b.name} cannot be read or switched from here.`);
  // Senders on their own sites ask Boss OS before they release anything (posting.mjs).
  const told = POSTER_CHECKS.filter((p) => classes.includes(POSTERS[p.name])).map((p) => p.label);
  if (classes.includes(PIN_FEEDS.cls)) {
    told.unshift(...PIN_FEEDS.obey);
    stays.push(`${PIN_FEEDS.waiting.join(", ")} do not obey this stop yet and keep running.`);
  }
  const first = stays.length ? `Stays on: ${stays.join(" ")}` : "Stays on: nothing you listed.";
  const hold = told.length ? ` Told to hold at their own sites: ${told.join(", ")}.` : "";
  return `${first} Switched off: ${switched.length} ${switched.length === 1 ? "job" : "jobs"} (their Boss OS duties and Mac jobs).${hold} Each is shown as off only after it is read back. They come back the way they were when you resume.`;
}
