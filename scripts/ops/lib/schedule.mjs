/**
 * THE SCHEDULE'S GUARD (owner approved the rebalanced week, 1 Nov 2026: "a Schedule page in Boss OS,
 * next to the Email Map ... it stays true on its own").
 *
 * src/shared/boss/schedule/manifest.json is the one list the Schedule page renders. This module keeps
 * it true, the same way scripts/ops/lib/email-map.mjs keeps the Email Map true:
 *
 *   - every Boss OS duty, every launchd job on her Mac, and every GitHub Actions / Cloudflare cron in
 *     her repos has a row (client repos excepted: they are never listed in Boss OS);
 *   - every row's slots equal what the real trigger fires, in Central time.
 *
 * Read by tests/schedule.test.ts (CI: the installer's plists, the duties the migrations build, this
 * repo's own crons) and by scripts/ops/schedule-check.mjs (`npm run schedule:check`, on her Mac: the
 * live duties, the plists launchd actually holds, and the crons on every repo's default branch).
 *
 * ─── A SLOT ──────────────────────────────────────────────────────────────────────────────────────
 * One string, Central time:
 *   "mon 07:15"            weekly          "mon,wed,fri 05:30"   those days
 *   "daily 06:15"          every day       "day1 09:30"          the 1st of each month
 *   "hourly :23"           every hour at :23
 *   "daily 06:00-22:40/20m"  every 20 minutes from 06:00 to 22:40 (four or more evenly spaced times)
 *   "every 300s"           launchd StartInterval;  "every 15m" a cron/interval;  "always" KeepAlive
 *   "woken"                no time of its own: another system starts it (repository_dispatch; trigger.woken)
 * Days are written in the order mon..sun; a set of all seven is "daily".
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { centralToLocalOffset } from "../plist-central.mjs";
import { BUSINESS_MAP, pausedBy } from "../../../src/shared/boss/businessMap.mjs";
import { categoryProblems, isClientRepo, repoDir } from "./email-map.mjs";
import { CENTRAL, zoneOffsetMs } from "../../../src/shared/boss/schedule/clock.mjs";
import { isContainerEvent } from "../../../src/shared/boss/schedule/runner.mjs";

export const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

// ─── Canonical slots ──────────────────────────────────────────────────────────────────────────

/**
 * Events → canonical slot strings. An event is `{ dow?: 0-6, dom?: 1-31, mins?: minute-of-day }`,
 * or `{ hourlyAt: m }`, `{ every: "300s" }`, `{ always: true }`. Pure.
 */
export function canonical(events) {
  const out = new Set();
  const byTime = new Map(); // mins → Set(dow)
  const monthly = new Map(); // mins → Set(dom)
  for (const e of events) {
    if (e.always) out.add("always");
    else if (e.every) out.add(`every ${e.every}`);
    else if (e.hourlyAt != null) out.add(`hourly :${pad(e.hourlyAt)}`);
    else if (e.dom != null) { if (!monthly.has(e.mins)) monthly.set(e.mins, new Set()); monthly.get(e.mins).add(e.dom); }
    else { if (!byTime.has(e.mins)) byTime.set(e.mins, new Set()); for (const d of e.dow == null ? [0, 1, 2, 3, 4, 5, 6] : [e.dow]) byTime.get(e.mins).add(d); }
  }
  for (const [mins, doms] of monthly) out.add(`${[...doms].sort((a, b) => a - b).map((d) => `day${d}`).join(",")} ${hhmm(mins)}`);
  // Group times that share the same day set, then compress evenly spaced runs of four or more.
  const groups = new Map(); // dayKey → [mins]
  for (const [mins, dows] of byTime) {
    const key = dows.size === 7 ? "daily" : ORDER.filter((n) => dows.has(DAY_NAMES.indexOf(n))).join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mins);
  }
  for (const [key, list] of groups) {
    const t = [...new Set(list)].sort((a, b) => a - b);
    const step = t.length >= 4 ? t[1] - t[0] : 0;
    if (step > 0 && t.every((m, i) => i === 0 || m - t[i - 1] === step)) out.add(`${key} ${hhmm(t[0])}-${hhmm(t[t.length - 1])}/${step}m`);
    else for (const m of t) out.add(`${key} ${hhmm(m)}`);
  }
  return [...out].sort();
}

export const sameSlots = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// ─── launchd ─────────────────────────────────────────────────────────────────────────────────

/** The StartCalendarInterval / StartInterval / KeepAlive of one plist's text, as events. `shift` is subtracted from each Hour (Mac zone → Central). */
export function plistEvents(text, shift = 0) {
  const ev = [];
  if (/<key>KeepAlive<\/key>\s*<(true|dict)/.test(text)) ev.push({ always: true });
  const si = /<key>StartInterval<\/key>\s*<integer>(\d+)<\/integer>/.exec(text);
  if (si) ev.push({ every: `${si[1]}s` });
  const at = text.indexOf("<key>StartCalendarInterval</key>");
  if (at === -1) return ev;
  const rest = text.slice(at + "<key>StartCalendarInterval</key>".length);
  const isArray = /^\s*<array>/.test(rest);
  const block = isArray ? rest.slice(0, rest.indexOf("</array>")) : rest.slice(0, rest.indexOf("</dict>") + 7);
  for (const m of block.matchAll(/<dict>([\s\S]*?)<\/dict>/g)) {
    const get = (k) => { const r = new RegExp(`<key>${k}</key>\\s*<integer>(\\d+)</integer>`).exec(m[1]); return r ? Number(r[1]) : null; };
    const [wd, day, hour, minute] = [get("Weekday"), get("Day"), get("Hour"), get("Minute") ?? 0];
    if (hour == null) { ev.push({ hourlyAt: minute }); continue; }
    let h = hour - shift;
    let dShift = 0;
    if (h < 0) { h += 24; dShift = -1; } else if (h >= 24) { h -= 24; dShift = 1; }
    const e = { mins: h * 60 + minute };
    if (wd != null) e.dow = (((wd % 7) + dShift) + 7) % 7;
    if (day != null) e.dom = Math.max(1, day + dShift);
    ev.push(e);
  }
  return ev;
}

/** Every launchd job the installer writes: `{ label: slots }`, hours as written (Central). Pure. */
export function installerJobs(sh) {
  const vars = {};
  for (const m of sh.matchAll(/^([A-Z0-9_]*LABEL)="([^"]+)"/gm)) vars[m[1]] = m[2];
  const jobs = {};
  // Heredoc stanzas: <key>Label</key><string>$X_LABEL</string> ... </plist>
  for (const m of sh.matchAll(/<key>Label<\/key><string>\$([A-Z0-9_]*LABEL)<\/string>([\s\S]*?)<\/plist>/g)) {
    const label = vars[m[1]];
    if (label) jobs[label] = canonical(plistEvents(m[2]));
  }
  // install_l_job <label> "<cmd>" '<dicts>' <logs>
  for (const m of sh.matchAll(/^install_l_job (\S+) "[^"]*" '([^']*)'/gm)) {
    jobs[m[1]] = canonical(plistEvents(`<key>StartCalendarInterval</key><array>${m[2]}</array>`));
  }
  return jobs;
}

/** The labels this Mac's launchd holds that the Schedule must carry (her own families only). */
export const LAUNCHD_FAMILIES = /^(com\.seq\.|com\.howweknow\.|ventures\.westpeek\.|xyz\.topbarz\.)/;

/** Every plist of her families in a LaunchAgents-like folder, as XML text (binary plists converted): `{ label: text }`. */
export function installedPlists(dir = path.join(homedir(), "Library", "LaunchAgents"), families = LAUNCHD_FAMILIES) {
  const out = {};
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    if (!f.endsWith(".plist")) continue;
    const label = f.slice(0, -".plist".length);
    if (!families.test(label)) continue;
    let text;
    try { text = execFileSync("plutil", ["-convert", "xml1", "-o", "-", path.join(dir, f)], { encoding: "utf8" }); } catch { text = readFileSync(path.join(dir, f), "utf8"); }
    out[label] = text.replace(/<key>(\w+)<\/key>\s*\n\s*</g, "<key>$1</key><");
  }
  return out;
}

/** Every plist installed on this Mac: `{ label: slots }` in Central (each Hour moved back from the Mac's zone). */
export function installedJobs(dir = path.join(homedir(), "Library", "LaunchAgents"), shift = centralToLocalOffset()) {
  return Object.fromEntries(Object.entries(installedPlists(dir)).map(([label, text]) => [label, canonical(plistEvents(text, shift))]));
}

// ─── Duties ──────────────────────────────────────────────────────────────────────────────────

/** A standing_duties row → its slots. Pure. */
export function dutySlots(d) {
  const mins = Number(d.local_hour) * 60 + Number(d.local_minute ?? 0);
  if (d.cadence === "monthly") return canonical([{ dom: 1, mins }]);
  let days = null;
  try { days = d.weekdays ? JSON.parse(d.weekdays) : null; } catch { days = null; }
  if (Array.isArray(days) && days.length) return canonical(days.map((dow) => ({ dow: Number(dow), mins })));
  if (d.cadence === "weekly") return canonical([{ dow: Number(d.weekday ?? 1), mins }]);
  return canonical([{ mins }]);
}

// ─── Crons (GitHub Actions, Cloudflare) ──────────────────────────────────────────────────────

function expand(field, lo, hi) {
  const out = new Set();
  for (const part of field.split(",")) {
    const [range, stepS] = part.split("/");
    const step = stepS ? Number(stepS) : 1;
    let [a, b] = range === "*" ? [lo, hi] : range.split("-").map(Number);
    if (b == null) b = stepS ? hi : a;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return [...out];
}

/** One UTC cron → events in Central, at the offset in force at `now` (CST = -6, CDT = -5). Pure. */
export function cronEvents(cron, utcOffsetHours = chicagoOffset()) {
  const tz = /^CRON_TZ=(\S+)\s+/.exec(cron.trim());
  if (tz) {
    if (tz[1] !== "America/Chicago") return [];
    cron = cron.trim().slice(tz[0].length);
    utcOffsetHours = 0;
  }
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return [];
  const [mi, ho, dom, , dow] = f;
  if (mi === "*" && ho === "*") return [{ every: "1m" }];
  if (/^\*\/\d+$/.test(mi) && ho === "*") return [{ every: `${mi.split("/")[1]}m` }];
  const minutes = expand(mi, 0, 59);
  if (ho === "*" && minutes.length === 1 && dom === "*" && dow === "*") return [{ hourlyAt: (minutes[0]) }];
  const hours = expand(ho, 0, 23);
  const days = dow === "*" ? null : expand(dow.replace(/7/g, "0"), 0, 6);
  const doms = dom === "*" ? null : expand(dom, 1, 31);
  const ev = [];
  for (const h of hours) for (const m of minutes) {
    let ct = h * 60 + m + utcOffsetHours * 60;
    let shift = 0;
    if (ct < 0) { ct += 1440; shift = -1; } else if (ct >= 1440) { ct -= 1440; shift = 1; }
    if (doms) for (const d of doms) ev.push({ dom: Math.max(1, d + shift), mins: ct });
    else if (days) for (const d of days) ev.push({ dow: (d + shift + 7) % 7, mins: ct });
    else ev.push({ mins: ct });
  }
  return ev;
}

/** Chicago's offset from UTC in hours at `now` (-6 or -5), read from Boss OS's one clock. */
export function chicagoOffset(now = new Date()) {
  return Math.round(zoneOffsetMs(now.getTime(), CENTRAL) / 3_600_000);
}

/**
 * DST PAIRS. A workflow that must fire at one Central time all year declares two UTC crons and a guard
 * step that lets only the one matching Chicago's offset run: `if [ "$SCHEDULE" = "<cron>" ] && [
 * "$offset" != "-0500" ]; then run=false` means <cron> runs only in summer (CDT). Returns the crons
 * that run only at each offset. Pure.
 *
 * The other way to write the guard (seq-bin security-scan, 23 Dec 2026): the step keeps the run only
 * when Chicago's clock shows the wanted hour, `hour=$(TZ=America/Chicago date +%H)` then
 * `[ "$hour" != "03" ]`. A cron counts as half of a pair only when its partner for the other offset
 * is in the same file, so a cron with no partner is never written off as skipped.
 */
export function gatedCrons(yaml) {
  const only = { "-5": [], "-6": [] };
  for (const m of yaml.matchAll(/"\$SCHEDULE"\s*=\s*"([^"]+)"\s*\]\s*&&\s*\[\s*"\$offset"\s*!=\s*"-0(500|600)"/g)) only[m[2] === "500" ? "-5" : "-6"].push(m[1].trim());
  const name = yaml.match(/(\w+)=\$\(TZ=America\/Chicago date \+%H\)/)?.[1];
  const hour = name && yaml.match(new RegExp(`"\\$${name}"\\s*!=\\s*"(\\d\\d)"`))?.[1];
  if (hour) {
    const utc = workflowCrons(yaml).map((cron) => ({ cron, at: cron.split(/\s+/)[1], rest: cron.split(/\s+/).filter((_, i) => i !== 1).join(" ") }));
    const lands = (c, offset) => /^\d+$/.test(c.at ?? "") && (Number(c.at) + offset + 24) % 24 === Number(hour);
    for (const [offset, other] of [[-5, -6], [-6, -5]]) {
      for (const c of utc) if (lands(c, offset) && utc.some((d) => d.rest === c.rest && lands(d, other))) only[String(offset)].push(c.cron);
    }
  }
  return only;
}

/** The crons of a file that really run at this offset (the other half of a DST pair is skipped). Pure. */
export function activeCrons({ crons, gated }, utcOffset = chicagoOffset()) {
  const off = gated?.[String(utcOffset === -5 ? -6 : -5)] ?? [];
  return crons.filter((c) => !off.includes(c));
}

/** The crons a workflow file declares. Pure. */
export function workflowCrons(yaml) {
  // GitHub reads a cron in UTC unless the entry carries `timezone:`; one in Chicago is written
  // "CRON_TZ=America/Chicago <cron>" here, so cronEvents reads it as Central with no DST shift.
  const lines = yaml.split("\n");
  const out = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)-\s*cron:\s*["']([^"']+)["']/.exec(line);
    if (!m) return;
    let tz = null;
    for (let j = i + 1; j < lines.length; j++) {
      const t = /^(\s*)timezone:\s*["']?([A-Za-z_/]+)["']?/.exec(lines[j]);
      if (t && t[1].length > m[1].length) { tz = t[2]; break; }
      if (/^\s*-\s/.test(lines[j]) || (lines[j].trim() && /^(\s*)/.exec(lines[j])[1].length <= m[1].length)) break;
    }
    out.push(tz ? `CRON_TZ=${tz} ${m[2].trim()}` : m[2].trim());
  });
  return out;
}

/** The crons a wrangler.toml / wrangler.jsonc declares, per env (top level is ""). Pure, best effort. */
export function wranglerCrons(text) {
  const out = [];
  for (const m of text.matchAll(/crons["']?\s*[=:]\s*\[([^\]]*)\]/g)) for (const c of m[1].matchAll(/["']([^"']+)["']/g)) out.push(c[1].trim());
  return out;
}

// ─── The manifest ────────────────────────────────────────────────────────────────────────────

export function readSchedule(root) {
  return JSON.parse(readFileSync(path.join(root, "src/shared/boss/schedule/manifest.json"), "utf8"));
}

const SLOT_RE = /^(always|woken|every \d+[sm]|hourly :\d\d|(daily|(mon|tue|wed|thu|fri|sat|sun)(,(mon|tue|wed|thu|fri|sat|sun))*|day\d{1,2}(,day\d{1,2})*) \d\d:\d\d(-\d\d:\d\d\/\d+m)?)$/;

/** The shape every row must have; a row the page cannot show fully is a problem by name. */
export function shapeProblems(m) {
  const keys = new Set(m.businesses.map((b) => b.key));
  const systems = new Set(Object.keys(m.systems));
  const ids = new Set();
  const out = [];
  for (const r of m.rows) {
    if (ids.has(r.id)) out.push(`${r.id}: duplicate id`);
    ids.add(r.id);
    for (const f of ["id", "name", "what", "business", "system"]) if (typeof r[f] !== "string" || !r[f].trim()) out.push(`${r.id ?? "(no id)"}: ${f} is empty`);
    if (!keys.has(r.business)) out.push(`${r.id}: business ${r.business} is not one of the page's businesses`);
    if (!systems.has(r.system)) out.push(`${r.id}: system ${r.system} is not a known place`);
    if (typeof r.emails !== "boolean" || typeof r.heavy !== "boolean") out.push(`${r.id}: emails and heavy must be true or false`);
    if (!Array.isArray(r.slots) || r.slots.length === 0) out.push(`${r.id}: no slots (when does it run?)`);
    for (const s of r.slots ?? []) if (!SLOT_RE.test(s)) out.push(`${r.id}: slot "${s}" is not a slot`);
    const t = r.trigger ?? {};
    if (!t.duty && !t.launchd && !t.repo && !t.wpos) out.push(`${r.id}: names no trigger (duty, launchd, repo file or West Peek OS job)`);
    if (t.repo && (!t.file || !Array.isArray(t.crons) || (!t.woken && !t.crons.length))) out.push(`${r.id}: a repo trigger needs its file and its crons`);
    if (Boolean(t.woken) !== (r.slots ?? []).includes("woken") || (t.woken && (t.crons?.length || r.slots?.length !== 1))) out.push(`${r.id}: a woken job has the one slot "woken", trigger.woken and no crons`);
  }
  return out;
}

/** Every repo a schedule row or scan names sits in one of her repo categories (the Repos map). */
export function scheduleCategoryProblems(m, scanned = [], cats) {
  const asMap = { rows: m.rows.map((r) => ({ ...r, code: r.trigger?.repo ? [{ repo: r.trigger.repo }] : [] })) };
  return cats === undefined ? categoryProblems(asMap, scanned) : categoryProblems(asMap, scanned, cats);
}

/** Rows naming a duty, by duty id. */
export const rowsByDuty = (m) => new Map(m.rows.filter((r) => r.trigger?.duty).map((r) => [r.trigger.duty, r]));
/** Rows naming a launchd label, by label (a row may carry several labels). */
export function rowsByLabel(m) {
  const out = new Map();
  for (const r of m.rows) for (const l of [].concat(r.trigger?.launchd ?? [])) out.set(l, r);
  return out;
}

/** The slots a launchd label must fire: the row's `tick` (a daily tick on a weekly duty) when given, else its slots. */
export const labelSlots = (r, label) => r.trigger?.ticks?.[label] ?? r.slots;

/** Duties (rows from D1 or the API) against the manifest. */
export function dutyProblems(m, duties) {
  const by = rowsByDuty(m);
  const out = [];
  for (const d of duties) {
    if (d.removed_at || d.removed) continue;
    const r = by.get(d.id);
    if (!r) { out.push(`duty ${d.id} (${d.name}) runs and no Schedule row names it`); continue; }
    const real = dutySlots(d);
    if (!sameSlots(real, r.slots)) out.push(`${r.id}: the duty ${d.id} runs ${real.join(" + ")}, the Schedule says ${r.slots.join(" + ")}`);
  }
  const live = new Set(duties.filter((d) => !(d.removed_at || d.removed)).map((d) => d.id));
  for (const [id, r] of by) if (!live.has(id)) out.push(`${r.id}: names duty ${id}, which does not exist (or was removed)`);
  return out;
}

/** launchd jobs (`{ label: slots }`) against the manifest. `retired` labels may exist without rows. */
export function launchdProblems(m, jobs) {
  const by = rowsByLabel(m);
  const out = [];
  for (const [label, slots] of Object.entries(jobs)) {
    const r = by.get(label);
    if (!r) { out.push(`launchd ${label} fires ${slots.join(" + ") || "(nothing)"} and no Schedule row names it`); continue; }
    const want = labelSlots(r, label);
    if (!sameSlots(slots, want)) out.push(`${r.id}: launchd ${label} really fires ${slots.join(" + ")} Central, the Schedule says ${want.join(" + ")}`);
  }
  return out;
}

/** The labels rows name that this set of jobs does not hold. */
export const missingLabels = (m, jobs) => [...rowsByLabel(m).keys()].filter((l) => !(l in jobs));

export const PAUSED_LIST = path.join(homedir(), ".config", "paused-jobs.tsv");

/** Read the Mac's paused list, or return null if it cannot be read. */
export function readPausedList(file = PAUSED_LIST) {
  try { return parsePausedList(readFileSync(file, "utf8")); }
  catch { return null; }
}

/**
 * ~/.config/paused-jobs.tsv (the one paused list, ~/bin/paused-jobs) → Map<label, { until, why }>. Pure.
 * null text (the file could not be read) → null, so the caller says so instead of passing.
 */
export function parsePausedList(text) {
  if (text == null) return null;
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const [label, until, ...why] = line.split("\t");
    if (label && until) out.set(label.trim(), { until: until.trim(), why: why.join(" ").trim() });
  }
  return out;
}

/**
 * Rows' launchd labels against what is installed and the one paused list (11 Dec 2026: 25 held jobs
 * read as "not installed", because the check never read the list apply-pauses keeps). A held label is
 * meant to be absent, and its row must say paused (why); a missing label nobody held is a problem; a
 * row that says paused while its job is installed and not held is showing her the wrong state.
 * A job nobody ever installed has no hold to read: its row says `notInstalled` beside its paused
 * reason, and the flag becomes a problem the day the job is installed (24 Dec 2026).
 */
export function launchdPausedProblems(m, jobs, held) {
  const out = [];
  for (const [label, r] of rowsByLabel(m)) {
    const h = held?.get(label);
    const installed = label in jobs;
    const never = r.notInstalled === true;
    if (never && installed) out.push(`${r.id}: the Schedule says never installed, but launchd ${label} is installed on this Mac; remove notInstalled from the row`);
    if (!installed && h) { if (!r.paused) out.push(`${r.id}: launchd ${label} is held on the paused list (${h.until}: ${h.why || "no reason given"}), but the Schedule page shows it running; give the row paused (why)`); continue; }
    if (!installed && never && r.paused) continue;
    if (!installed) { out.push(`launchd ${label} is on the Schedule and not installed on this Mac${held ? "" : " (the paused list could not be read)"}`); continue; }
    if (r.paused && !h && [].concat(r.trigger.launchd).every((l) => l in jobs && !held?.get(l))) out.push(`${r.id}: the Schedule page shows it paused, but launchd ${label} is installed and on no paused list`);
  }
  return out;
}

/**
 * The labels rows name whose plist IS installed but launchd does not hold: a file alone never fires.
 * 23 Nov 2026: com.seq.boss-ai-visibility's plist was on disk and never loaded, and this check read
 * only the files, so it passed. `launchctlList` is `launchctl list` output; `disabledText` is
 * `launchctl print-disabled gui/<uid>` (her pauses are disabled on purpose and are not named).
 * A list that could not be read is null and every installed label is unknown, never "loaded".
 */
export function unloadedLabels(m, jobs, launchctlList, disabledText = "") {
  const labels = [...rowsByLabel(m).keys()].filter((l) => l in jobs);
  if (launchctlList == null) return labels.map((l) => ({ label: l, state: "unknown" }));
  const loaded = new Set(String(launchctlList).split("\n").map((line) => line.trim().split(/\s+/)[2]).filter(Boolean));
  const disabled = new Set([...String(disabledText).matchAll(/"([^"]+)" => (?:disabled|true)/g)].map((x) => x[1]));
  return labels.filter((l) => !loaded.has(l) && !disabled.has(l)).map((l) => ({ label: l, state: "not loaded" }));
}

/**
 * Crons of one repo (`[{ file, crons, dispatch? }]`) against the manifest: every scheduled file has a
 * row whose crons are exactly the file's, and every row's slots are among what those crons really fire now.
 *
 * BOSS OS'S OWN CLOCK (21 Nov 2026). A row with `trigger.clock: "worker"` is fired by the Worker's
 * five-minute cron (src/shared/boss/schedule/clock.mjs), not by GitHub's best-effort schedule. Its
 * crons are the manifest's own, held to its slots the same way; its workflow must listen for the
 * repository_dispatch `trigger.event` (`dispatch`) and carry NO `schedule:` of its own — two clocks
 * would run the job twice, and a workflow that does not listen would never run at all.
 */
export function cronProblems(m, repo, files, utcOffset = chicagoOffset()) {
  const rows = m.rows.filter((r) => r.trigger?.repo === repo);
  const clocked = rows.filter((r) => r.trigger.clock === "worker");
  const out = [];
  for (const r of rows) if (r.trigger.clock != null && r.trigger.clock !== "worker") out.push(`${r.id}: trigger.clock "${r.trigger.clock}" is not a clock (only "worker")`);
  for (const { file, crons } of files) {
    if (!crons.length) continue;
    const mine = rows.filter((r) => r.trigger.file === file);
    if (!mine.length) { out.push(`${repo}: ${file} runs on ${crons.join(" | ")} and no Schedule row names it`); continue; }
    for (const r of mine.filter((x) => x.trigger.clock === "worker")) out.push(`${r.id}: ${repo}/${file} still has a schedule: of its own, but Boss OS's clock fires it (two clocks)`);
    const ghRows = mine.filter((x) => x.trigger.clock !== "worker");
    if (!ghRows.length) continue;
    const named = new Set(ghRows.flatMap((r) => r.trigger.crons));
    for (const c of crons) if (!named.has(c)) out.push(`${repo}: ${file} cron "${c}" is on no Schedule row`);
    const f = files.find((x) => x.file === file);
    for (const r of ghRows) {
      for (const c of r.trigger.crons) if (!crons.includes(c)) out.push(`${r.id}: cron "${c}" is no longer in ${repo}/${file}`);
      const live = activeCrons({ crons: r.trigger.crons, gated: f.gated }, utcOffset);
      const real = canonical(live.flatMap((c) => cronEvents(c, utcOffset)));
      const want = labelSlots(r, file); // a duty row keeps the duty's own slot; its file's ticks are under trigger.ticks
      if (!sameSlots(real, want)) out.push(`${r.id}: says ${want.join(" + ")}, but its crons fire ${real.join(" + ")} Central now`);
    }
  }
  for (const r of clocked) {
    if (!isContainerEvent(r.trigger.event)) {
      const f = files.find((x) => x.file === r.trigger.file);
      if (!f || !(f.dispatch ?? []).includes(r.trigger.event)) out.push(`${r.id}: Boss OS's clock fires "${r.trigger.event}", and ${repo}/${r.trigger.file} does not listen for it (repository_dispatch types)`);
    }
    const real = canonical(r.trigger.crons.flatMap((c) => cronEvents(c, utcOffset)));
    const want = labelSlots(r, r.trigger.file);
    if (!sameSlots(real, want)) out.push(`${r.id}: says ${want.join(" + ")}, but its crons fire ${real.join(" + ")} Central now`);
  }
  const scheduled = new Set(files.filter((f) => f.crons.length).map((f) => f.file));
  const woken = new Set(files.filter((f) => f.dispatch?.length).map((f) => f.file));
  for (const r of rows) if (r.trigger.woken && !r.paused && !woken.has(r.trigger.file)) out.push(`${r.id}: ${repo}/${r.trigger.file} no longer listens for a wake-up call (or is gone/disabled)`);
  for (const r of rows) if (!r.trigger.woken && r.trigger.clock !== "worker" && !r.paused && !scheduled.has(r.trigger.file)) out.push(`${r.id}: ${repo}/${r.trigger.file} has no schedule any more (or is gone/disabled)`);
  return out;
}

/**
 * PAUSED ON THE PAGE = SWITCHED OFF ON GITHUB (4 Dec 2026: her pauses were made with `gh workflow disable`, and the
 * Schedule page still showed those jobs running). A row's `paused` (why, in words) must agree with the workflow's live
 * state: a paused row whose workflow is switched on, or a switched-off workflow whose row is not paused, is a problem.
 * `disabled` is the repo's switched-off workflow paths (disabledWorkflows); null = not read, which is a problem of its
 * own, never "all running". `files` is what repoCronFiles read: a paused workflow that is still switched on but has no
 * timer left (its `schedule:` removed, 22 Dec 2026) does not run, so it agrees; with no `files` it is flagged. Pure.
 */
export function pausedProblems(m, repo, disabled, files = null, map = BUSINESS_MAP) {
  const rows = m.rows.filter((r) => r.trigger?.repo === repo && /^\.github\/workflows\//.test(r.trigger.file ?? ""));
  if (!rows.length) return [];
  if (!disabled) return [`${repo}: which workflows are switched off could not be read from GitHub, so ${rows.length} row(s)' paused state is unchecked`];
  const timed = files ? new Set(files.filter((f) => f.crons.length).map((f) => f.file)) : null;
  const out = [];
  for (const r of rows) {
    const off = disabled.has(r.trigger.file);
    const stillRuns = r.trigger.clock === "worker" || !timed || timed.has(r.trigger.file);
    // The business map is read beside the row's own note: deleting a note to match what runs (23 Dec 2026) must not pass.
    const ruled = pausedBy("workflows", r.id, map);
    if ((r.paused || ruled) && !off && stillRuns) out.push(`${r.id}: ${ruled ? `the business map has ${ruled.label} ${ruled.status}` : "the Schedule page shows it paused"}, but ${repo}/${r.trigger.file} is switched on on GitHub. Switch it off there; do not delete the note`);
    if (!r.paused && off) out.push(`${r.id}: ${repo}/${r.trigger.file} is switched off on GitHub, but the Schedule page shows it running; give the row paused (why)`);
  }
  return out;
}

/** The repository_dispatch types a workflow listens for (`types: [a, b]` or a `- a` list). Pure. */
export function workflowDispatchTypes(yaml) {
  const m = /^([ \t]*)repository_dispatch:[ \t]*\r?\n((?:\1[ \t]+.*(?:\r?\n|$))*)/m.exec(String(yaml ?? ""));
  if (!m) return [];
  const block = m[2];
  const inline = /types:\s*\[([^\]]*)\]/.exec(block);
  if (inline) return inline[1].split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  return [...block.matchAll(/^\s*-\s*["']?([A-Za-z0-9_.-]+)["']?\s*$/gm)].map((x) => x[1]);
}

/** One workflow's entry for cronProblems, or null when it has neither a schedule nor a dispatch type. Pure. */
export function workflowEntry(file, text) {
  const crons = /^\s*schedule:/m.test(text) ? [...new Set(workflowCrons(text))] : [];
  const dispatch = workflowDispatchTypes(text);
  return crons.length || dispatch.length ? { file, crons, gated: gatedCrons(text), dispatch } : null;
}

/** A wrangler file that runs a Worker of hers: never a test fixture, nor a template handed to someone else to fill in. Pure. */
export const isDeployedWrangler = (file) => /(^|\/)wrangler\.(toml|jsonc?)$/.test(file) && !/(^|\/)(node_modules|[^/]*fixtures?|templates?)\//.test(file);

/** One repo's scheduled files on its default branch (workflows that are not disabled, wrangler configs). */
export function repoCronFiles(repo, root, { fetch = true, disabled = new Set() } = {}) {
  const dir = scheduleRepoDir(repo, root);
  if (!dir) return null;
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
  if (fetch) { try { git("fetch", "-q", "origin"); } catch { /* offline: read what is here */ } }
  let ref = "origin/main";
  try { ref = git("symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD").trim(); } catch { /* default */ }
  const files = git("ls-tree", "-r", "--name-only", ref).split("\n").filter(Boolean);
  return cronEntries(files, (f) => git("show", `${ref}:${f}`), disabled);
}

/** The scheduled entries among a repo's files. `read(file)` gives a file's text and throws when it cannot. */
function cronEntries(files, read, disabled) {
  const out = [];
  for (const f of files) {
    const wf = /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f);
    const wr = isDeployedWrangler(f);
    if (!wf && !wr) continue;
    if (wf && disabled.has(f)) continue;
    const text = read(f);
    if (wf) { const e = workflowEntry(f, text); if (e) out.push(e); continue; }
    const crons = wranglerCrons(text);
    // Every Worker the file deploys (its environments too), so the live crons can be asked for. Bindings are upper case.
    const workers = [...new Set([...text.matchAll(/^[ \t]*["']?name["']?[ \t]*[=:][ \t]*["']([a-z0-9-]+)["']/gm)].map((m) => m[1]))];
    if (crons.length) out.push({ file: f, crons: [...new Set(crons)], gated: { "-5": [], "-6": [] }, ...(workers.length ? { workers } : {}) });
  }
  return out;
}

/** Workflows GitHub has switched off in a repo (paths). null when gh cannot answer: unknown, never "none off". */
export function disabledWorkflows(owner, repo, { api = ghApiRetrying } = {}) {
  try {
    const j = api(`repos/${owner}/${repo}/actions/workflows?per_page=100`);
    if (!Array.isArray(j?.workflows)) return null;
    return new Set(j.workflows.filter((w) => w.state !== "active").map((w) => w.path));
  } catch { return null; }
}

/**
 * Her repos that could carry a schedule: every non-archived repo of the owner, except a Friends &
 * clients repo (its jobs stay in its own repo) that no Schedule row names (`keep`: e.g. the creator
 * studios, whose jobs Boss OS handles).
 */
export function candidateRepos(owner, keep = []) {
  const j = JSON.parse(execFileSync("gh", ["repo", "list", owner, "--limit", "300", "--json", "name,isArchived"], { encoding: "utf8" }));
  return j.filter((r) => !r.isArchived).map((r) => r.name).filter((n) => keep.includes(n) || !isClientRepo(n));
}

/** Where a repo's checkout is on her Mac (seq-bin is ~/bin), or null. */
export function scheduleRepoDir(repo, root) {
  if (repo === "seq-bin") return existsSync(path.join(homedir(), "bin", ".git")) ? path.join(homedir(), "bin") : null;
  return repoDir(repo, root);
}

/**
 * `gh api` that waits out GitHub's rate limit (a burst of reads trips the secondary limit even with
 * the hourly budget left; 1 Nov 2026 the check crashed on it): up to two 60-second waits, then throws.
 */
export function ghApiRetrying(p, { run = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 << 20 }), waitMs = 60_000, tries = 3 } = {}) {
  for (let i = 1; ; i++) {
    try { return JSON.parse(run(["api", p])); } catch (e) {
      const said = `${e?.stdout ?? ""}${e?.stderr ?? ""}${e?.message ?? ""}`;
      if (i >= tries || !/rate limit/i.test(said)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
}

/**
 * A repo with no checkout here: the same files repoCronFiles reads, from its default branch through the GitHub API.
 * Anything not read throws (23 Dec 2026: an unreadable workflow used to be skipped, so the check passed on it, and
 * wrangler crons were never read at all).
 */
export function repoCronFilesApi(owner, repo, { api = ghApiRetrying, disabled = disabledWorkflows(owner, repo, { api }) } = {}) {
  if (!disabled) throw new Error("which workflows are switched off could not be read");
  const tree = api(`repos/${owner}/${repo}/git/trees/HEAD?recursive=1`);
  if (!Array.isArray(tree?.tree) || tree.truncated) throw new Error("GitHub did not list every file");
  const read = (f) => {
    const got = api(`repos/${owner}/${repo}/contents/${f}`);
    if (typeof got?.content !== "string") throw new Error(`${f} came back with no content`);
    return Buffer.from(got.content, "base64").toString("utf8");
  };
  return cronEntries(tree.tree.filter((e) => e.type === "blob").map((e) => e.path), read, disabled);
}

/**
 * Each repo's live files and paused rows against the manifest. `disabledOf(repo)` and `filesOf(repo, disabled)` read
 * GitHub. A repo that cannot be read is "could not check": its rows are never called on or off.
 */
export function repoProblems(m, repos, { disabledOf, filesOf, offset }) {
  const problems = [];
  let files = 0;
  for (const repo of repos) {
    const disabled = disabledOf(repo);
    if (!disabled) { problems.push(`${repo}: could not check (GitHub did not say which workflows are switched off), so none of its rows is known to be on or off`); continue; }
    let list;
    try { list = filesOf(repo, disabled); }
    catch (e) { problems.push(`${repo}: could not check (its files could not be read: ${String(e?.message ?? e).split("\n")[0].slice(0, 120)})`); continue; }
    files += list.length;
    problems.push(...pausedProblems(m, repo, disabled, list), ...cronProblems(m, repo, list, offset));
  }
  return { problems, files };
}

/**
 * Rows whose repo the listing did not return. On GitHub the run's token reads public repos only, so a private repo is
 * a note that says its rows were not checked; a public one that is missing (or any one on the Mac) is a problem.
 * `isPublic(repo)` answers logged out.
 */
export async function unseenRepoProblems(m, repos, { onGithub = false, isPublic } = {}) {
  const problems = [];
  const notes = [];
  const unseen = [...new Set(m.rows.map((r) => r.trigger?.repo).filter((n) => n && !repos.includes(n)))];
  for (const repo of unseen) {
    const rows = m.rows.filter((r) => r.trigger?.repo === repo);
    if (onGithub && !(await isPublic(repo))) notes.push(`NOT CHECKED ${repo}: private or gone, and this run reads public repos only (${rows.length} row(s))`);
    else problems.push(...rows.map((r) => `${r.id}: repo ${repo} is not one of hers any more (archived, renamed or a client's)`));
  }
  return { problems, notes };
}

// ─── The approved week (what the page shows) against the rows ───────────────────────────────

/** "5:30", "6:00pm", "10pm", "7:00–8:00", "Before 6am" → `{ from, to }` minutes (inclusive), or null. Pure. */
export function displayWindow(t) {
  const one = (s, pmHint = false) => {
    const m = /^(\d{1,2})(?::(\d\d))?\s*(am|pm)?$/i.exec(s.trim());
    if (!m) return null;
    let h = Number(m[1]);
    const pm = (m[3] ?? "").toLowerCase() === "pm" || (pmHint && h < 12);
    if (pm && h < 12) h += 12;
    if ((m[3] ?? "").toLowerCase() === "am" && h === 12) h = 0;
    return { mins: h * 60 + Number(m[2] ?? 0), exactMinute: m[2] != null };
  };
  const before = /^before\s+(.+)$/i.exec(t.trim());
  if (before) { const b = one(before[1]); return b ? { from: 0, to: b.mins - 1 } : null; }
  const range = t.split(/\s*[–-]\s*/);
  if (range.length === 2) {
    const a = one(range[0]); const b = one(range[1]);
    return a && b ? { from: a.mins, to: b.mins + (b.exactMinute ? 0 : 59) } : null;
  }
  const a = one(t);
  if (!a) return null;
  return a.exactMinute ? { from: a.mins, to: a.mins } : { from: a.mins, to: a.mins + 59 };
}

/** The (day, minute) pairs a slot fires on in a week (monthly, hourly and interval slots fire on none here). */
export function slotTimes(slot) {
  const m = /^(daily|[a-z,]+) (\d\d):(\d\d)(?:-(\d\d):(\d\d)\/(\d+)m)?$/.exec(slot);
  if (!m || /^day\d/.test(m[1])) return [];
  const days = m[1] === "daily" ? ORDER : m[1].split(",");
  const start = Number(m[2]) * 60 + Number(m[3]);
  const times = [start];
  if (m[4]) for (let t = start + Number(m[6]); t <= Number(m[4]) * 60 + Number(m[5]); t += Number(m[6])) times.push(t);
  return days.flatMap((d) => times.map((t) => ({ day: d, mins: t })));
}

/**
 * Every line of the approved week names rows that really run on that day inside its stated time.
 * Returns `{ problems, pending }`: a pending line (jobs in another repo still moving) is listed, not failed.
 */
export function weekProblems(m) {
  const byId = new Map(m.rows.map((r) => [r.id, r]));
  const problems = [];
  const pending = [];
  for (const day of m.week ?? []) {
    for (const it of day.items) {
      if (!m.tags?.[it.tag]) problems.push(`${day.label} ${it.time}: tag ${it.tag} is not one of the page's tags`);
      if (typeof it.text !== "string" || !it.text.trim()) problems.push(`${day.label} ${it.time}: no words`);
      const win = displayWindow(it.time);
      if (!win) { problems.push(`${day.label}: "${it.time}" is not a time the page can check`); continue; }
      if (it.pending) { pending.push(`${day.label} ${it.time} — ${it.text.slice(0, 70)}`); continue; }
      if (!it.refs?.length) { problems.push(`${day.label} ${it.time}: names no job (and is not marked pending)`); continue; }
      for (const id of it.refs) {
        const r = byId.get(id);
        if (!r) { problems.push(`${day.label} ${it.time}: names ${id}, which is not a row`); continue; }
        const hits = r.slots.flatMap(slotTimes).filter((s) => s.day === day.day && s.mins >= win.from && s.mins <= win.to);
        if (!hits.length) problems.push(`${day.label} ${it.time} "${it.text.slice(0, 50)}": ${id} does not run then (it runs ${r.slots.join(" + ")})`);
      }
    }
  }
  return { problems, pending };
}

// ─── Output floors (owner, 5 Nov 2026: stop "green but did nothing") ─────────────────────────────

/**
 * Every row says what it produces. A producing job names `metric`, a whole `floor` above 0 and `runs`
 * (low runs in a row before Kendra's alarm); a job that only checks declares `floor: 0` with the
 * `reason`. Zero rows examined is a problem: the guard would see nothing. Pure.
 */
export function outputProblems(m) {
  const rows = m?.rows ?? [];
  if (rows.length === 0) return ["the Schedule has no rows, so no output floor could be checked"];
  const out = [];
  for (const r of rows) {
    const o = r.output;
    if (!o || typeof o !== "object") { out.push(`${r.id}: names no output (a metric and floor, or floor 0 with a reason)`); continue; }
    if (!Number.isInteger(o.floor) || o.floor < 0) { out.push(`${r.id}: output floor must be a whole number, 0 or more`); continue; }
    if (o.floor > 0) {
      if (typeof o.metric !== "string" || !o.metric.trim()) out.push(`${r.id}: produces something (floor ${o.floor}) but names no metric`);
      if (!Number.isInteger(o.runs) || o.runs < 1) out.push(`${r.id}: output runs (low runs in a row before the alarm) must be 1 or more`);
    } else if (typeof o.reason !== "string" || o.reason.trim().length < 20) {
      out.push(`${r.id}: floor 0 needs the reason it only checks, in a sentence`);
    }
  }
  return out;
}

/** Apply the migration's full floor declarations and later metric-only renames in order. Pure. */
export function migrationFloors(sql) {
  const out = new Map();
  const re = /UPDATE standing_duties SET output_metric = (NULL|'(?:[^']|'')*')(?:, output_floor = (\d+), output_runs = (\d+), output_reason = (NULL|'(?:[^']|'')*'),[^;]*?)? WHERE id = '([a-z0-9_]+)';/g;
  const str = (v) => (v === "NULL" ? null : v.slice(1, -1).replace(/''/g, "'"));
  for (const [, metric, floor, runs, reason, id] of String(sql ?? "").matchAll(re)) {
    const rule = floor === undefined ? out.get(id) : { floor: Number(floor), runs: Number(runs), reason: str(reason) };
    if (rule) out.set(id, { ...rule, metric: str(metric) });
  }
  return out;
}

/** Each duty row's `output` against the floors the migration wrote: one value, two places, kept equal. Pure. */
export function dutyFloorProblems(m, floors) {
  if (!floors || floors.size === 0) return ["no migration writes a duty's output floor, so the duties' floors could not be compared"];
  const out = [];
  for (const r of m.rows ?? []) {
    const d = r.trigger?.duty;
    if (!d) continue;
    const f = floors.get(d);
    if (!f) { out.push(`${r.id}: duty ${d} has no floor in the migration`); continue; }
    const o = r.output ?? {};
    if (o.floor !== f.floor) out.push(`${r.id}: Schedule floor ${o.floor}, the duty's floor ${f.floor}`);
    else if (f.floor > 0 && (o.metric !== f.metric || o.runs !== f.runs)) out.push(`${r.id}: Schedule says ${o.runs}× "${o.metric}", the duty ${f.runs}× "${f.metric}"`);
  }
  return out;
}
