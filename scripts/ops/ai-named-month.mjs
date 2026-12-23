#!/usr/bin/env node
/**
 * THE MONTHLY WERE-WE-NAMED CHECK (her row z7y3hm, due 22 Dec 2026; the 22 Dec 2026 report: "the monthly were-we-named
 * check, which was due 22 Dec"). Why it was missed: the row was only a note. The weekly AI answers read ran on 22 Dec
 * and stored every site's week, but no job ever turned those weeks into the month's answer, so nothing was due to run.
 *
 * WHAT IT IS. Once a calendar month (Central), for each of the eight selling sites in aiAnswers.mjs AI_SITES: did ChatGPT,
 * Gemini or Google AI Overviews name the site for any of its buyer questions in its newest read week? Verdicts per site:
 *   named      at least one buyer question's answer named the site
 *   not named  the week was read, every answer came back, and none named it
 *   not read   no fresh week, or no answer at all: never "not named" (a failed read is unknown, never a zero)
 * It reads the weeks the weekly job already stored (GET /api/boss/growth/ai-named, the same aiCard as the Growth page),
 * so it asks no engine and spends nothing: $0, no model, no API.
 *
 * RECORD. $AI_NAMED_DIR (default ~/Work/ai-named) /<YYYY-MM>.json and .md. A month with any site "not read" is
 * `partial`: the next weekly run rewrites it, until every site is read or the month ends. A complete month is never
 * rewritten. Nothing read at all writes nothing and is NAMED STOP [NAMED_CHECK_NOTHING_READ] (exit 9).
 *
 * WHERE IT RUNS. The last step of scripts/ops/ai-visibility.sh (Tuesday 12:00 Central duty), after the week is posted.
 * It does not change that duty's exit code (a failure here must not re-run the paid reading session); its failure is a
 * NAMED STOP in the log and an Open Loops row (intake stop AI_NAMED_CHECK), cleared by the next good run.
 * Run under the vault: `npm run vault:run -- node scripts/ops/ai-named-month.mjs [--month YYYY-MM]`.
 * Exit: 0 recorded or already recorded; 2 the weeks could not be read; 9 nothing read.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AI_SITES, ENGINES, ENGINE_LABEL } from "../../src/shared/boss/growth/aiAnswers.mjs";

export const NAMED_STOP = "AI_NAMED_CHECK";
const REPO = "seq23/boss-os";

/** The Central calendar month of a moment, as YYYY-MM. */
export function monthOf(now = Date.now()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).formatToParts(new Date(now));
  return `${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}`;
}

const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);

/** One site's verdict from its aiCard. Anything unreadable is "not read", never "not named". */
export function verdictOf(host, card) {
  const base = { host, business: AI_SITES[host]?.business ?? null };
  if (!card || card.state !== "read") return { ...base, verdict: "not read", why: card?.why ?? "no card", week: card?.week ?? null };
  const answered = num(card.answered), named = num(card.mentioned), prompts = num(card.prompts);
  if (!answered || named === null || !prompts) return { ...base, verdict: "not read", why: "the week has no readable answers", week: card.week ?? null };
  if (named > prompts) return { ...base, verdict: "not read", why: `the week counts ${named} named of ${prompts} questions, which cannot be`, week: card.week ?? null };
  const engines = {};
  for (const k of ENGINES) {
    const e = (card.engines ?? []).find((x) => x.engine === k);
    engines[k] = e && num(e.answered) > 0 && num(e.mentioned) !== null ? { answered: e.answered, named: e.mentioned, cited: num(e.cited) } : null;
  }
  return {
    ...base, verdict: named > 0 ? "named" : "not named", week: card.week, read_on: card.day ?? null,
    prompts, answered, named, cited: num(card.cited), recommended: card.recommended ? num(card.recommended.n) : null, engines,
  };
}

/** The month's record from the route's sites. A host the route did not return is "not read" (a missing site is never skipped). */
export function buildMonth(sites, month, now = Date.now()) {
  if (!Array.isArray(sites)) throw Object.assign(new Error("NAMED STOP [NAMED_CHECK_UNREAD] the answers route returned no list of sites; nothing was recorded."), { code: 2 });
  const by = new Map(sites.map((s) => [s?.host, s]));
  const rows = Object.keys(AI_SITES).map((host) => verdictOf(host, by.get(host)));
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  return {
    month, checked_at: new Date(now).toISOString(), partial: count("not read") > 0,
    summary: { named: count("named"), not_named: count("not named"), not_read: count("not read"), sites: rows.length },
    sites: rows,
  };
}

export function renderMd(rec) {
  const L = [`# Were we named? ${rec.month}${rec.partial ? " (partial: some sites not read, the next weekly run rewrites it)" : ""}`, "",
    `Checked ${rec.checked_at}. ${rec.summary.named} named, ${rec.summary.not_named} not named, ${rec.summary.not_read} not read, of ${rec.summary.sites} sites. Source: the weekly OpenSEO read of ChatGPT, Gemini and Google AI Overviews (no new spend).`, "",
    "| Site | Verdict | Week | Named / questions | Cited | " + ENGINES.map((k) => ENGINE_LABEL[k]).join(" | ") + " |", "|---|---|---|---|---|" + ENGINES.map(() => "---").join("|") + "|"];
  for (const r of rec.sites) {
    if (r.verdict === "not read") { L.push(`| ${r.host} | not read: ${r.why} | ${r.week ?? "-"} | - | - | ${ENGINES.map(() => "-").join(" | ")} |`); continue; }
    L.push(`| ${r.host} | ${r.verdict} | ${r.week} | ${r.named} / ${r.prompts} | ${r.cited ?? "not read"} | ${ENGINES.map((k) => (r.engines[k] ? `${r.engines[k].named} of ${r.engines[k].answered}` : "not read")).join(" | ")} |`);
  }
  return L.join("\n") + "\n";
}

function readRecord(dir, month) {
  try { return JSON.parse(readFileSync(join(dir, `${month}.json`), "utf8")); } catch { return null; }
}

function writeAtomic(path, text) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/**
 * The whole step. `api` is the Boss OS client (duty-kit bossApi). Returns { code, line }. Never throws on a read failure:
 * it is the named stop, an Open Loops row, and a non-zero code for the caller to print.
 */
export async function runMonth({ api, now = Date.now(), dir = process.env.AI_NAMED_DIR || join(homedir(), "Work", "ai-named"), month = monthOf(now), log = console.log } = {}) {
  const intake = (body) => api.post("/open-loops/intake", { repo: REPO, stop: NAMED_STOP, ...body });
  const fail = async (code, line, next) => {
    log(line);
    await intake({ business: "spry", owner: "claude", title: `The monthly were-we-named check for ${month} was not recorded`, finish_line: `${dir}/${month}.json exists and every site is named, not named, or read again next week`, next_step: next }).catch((e) => log(`note: the stop row could not be opened (${String(e?.message ?? e).slice(0, 120)})`));
    return { code, line };
  };
  const have = readRecord(dir, month);
  if (have && have.partial === false && have.sites?.length === Object.keys(AI_SITES).length) {
    const line = `NAMED-CHECK ${month} already recorded: ${have.summary.named} named, ${have.summary.not_named} not named (${join(dir, `${month}.json`)})`;
    log(line);
    return { code: 0, line };
  }
  let sites;
  try { sites = (await api.get("/growth/ai-named"))?.sites; } catch (e) {
    return fail(2, `NAMED STOP [NAMED_CHECK_UNREAD] the stored AI answers weeks could not be read (${String(e?.message ?? e).slice(0, 140)}); nothing was recorded and the next weekly run retries.`, "Check the weekly AI answers read posted its week, then run the check again");
  }
  let rec;
  try { rec = buildMonth(sites, month, now); } catch (e) { return fail(e.code ?? 2, e.message, "Check GET /api/boss/growth/ai-named returns the sites"); }
  if (rec.summary.not_read === rec.summary.sites) {
    return fail(9, `NAMED STOP [NAMED_CHECK_NOTHING_READ] no selling site has a fresh read week, so no one can be called named or not named; nothing was recorded (${rec.sites.map((s) => `${s.host}: ${s.why}`).join("; ").slice(0, 300)}).`, "Find why the weekly AI answers read stored no week (its log in ~/Library/Logs/ai-visibility)");
  }
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, `${month}.json`), JSON.stringify(rec, null, 2) + "\n");
  writeAtomic(join(dir, `${month}.md`), renderMd(rec));
  await intake({ cleared: true }).catch((e) => log(`note: the stop row could not be cleared (${String(e?.message ?? e).slice(0, 120)}); the next run retries`));
  const line = `NAMED-CHECK ${month}${rec.partial ? " (partial)" : ""}: ${rec.summary.named} named, ${rec.summary.not_named} not named, ${rec.summary.not_read} not read of ${rec.summary.sites} sites -> ${join(dir, `${month}.json`)}`;
  log(line);
  for (const r of rec.sites) log(`  ${r.host}: ${r.verdict}${r.verdict === "not read" ? ` (${r.why})` : ` (${r.named} of ${r.prompts} questions, week ${r.week})`}`);
  return { code: 0, line };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mi = process.argv.indexOf("--month");
  const month = mi > 0 ? process.argv[mi + 1] : undefined;
  if (month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) { console.error("NAMED STOP [BAD_MONTH] --month takes YYYY-MM."); process.exit(2); }
  const { bossApi } = await import("./lib/duty-kit.mjs");
  let api;
  try { api = await bossApi(); } catch (e) { console.error(String(e?.message ?? e)); process.exit(2); }
  const { code } = await runMonth({ api, month });
  process.exit(code);
}
