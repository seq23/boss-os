#!/usr/bin/env node
/**
 * The Search for Agents money guard, run in the cloud jobs runner (15 Dec 2026, moved off the Mac plist
 * com.seq.agent-search-guard). A line-for-line port of `agent-search guard` in seq-bin (the bash original
 * keeps `status`, `enable` and `disable`, which stay on the Mac).
 *
 * WHAT IT DOES, daily 10:30 CT. Reads the account's AI Search usage over the trailing 31 days. At 80% of any
 * free monthly allowance (800 of 1,000 semantic queries, 800 of 1,000 full-text queries, 4M of 5M ingestion
 * tokens) it pauses every `search-for-agents-*` AI Search instance and switches the trial zone's
 * `search_for_agents` setting off, each READ BACK, and writes a Notices line. When it cannot read the usage on
 * two days running it does the same. A guard that cannot read never says "under the limit".
 *
 * Secrets: CLOUDFLARE_AI_SEARCH_TOKEN and CLOUDFLARE_ACCOUNT_ID, from the runner's row (never on a command
 * line, never printed). State: ~/.boss-os/agent-search (R2, trigger.state): `guard-fails` (one line per UTC day
 * the read failed since the last good read) and `notice-<key>` (a Notices line is written once per key).
 *
 * Exit codes (container-job.sh reads every nonzero as a failed slot, so only a guard that did NOT guard fails):
 *   0  usage read; under the limit, or over and everything it owns is now off (the Notices line says which)
 *   1  usage unreadable today (COULDNT-CHECK), after switching off when it is the second day running
 *   2  NAMED STOP: something could not be switched off or read back, other instances still run, or the
 *      Notices line could not be written
 * The bash original exited 3 for "switched off now"; here that is exit 0 because the switch-off worked.
 *
 * Test seams: runGuard({ fetchImpl, env, stateDir, today, notice, say }). Tests: tests/agentSearchGuard.test.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

export const TRIAL_ZONE = "weddingseatingchartmaker.com"; // the one zone (least traffic of the grid sites with real pages, 27 Nov 2026)
export const QUERY_LIMIT = 800;   // 80% of the 1,000 free monthly queries (semantic and full-text each)
export const FREE_QUERIES = 1000;
export const TOKEN_LIMIT = 4_000_000; // 80% of the 5M free monthly ingestion tokens
const API = "https://api.cloudflare.com/client/v4";
const INSTANCE_PREFIX = "search-for-agents-";

const USAGE_QUERY =
  "query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){" +
  "sem:aiSearchSemanticQueriesAdaptiveGroups(limit:10000,filter:{date_geq:$s,date_leq:$e}){count} " +
  "ft:aiSearchFulltextQueriesAdaptiveGroups(limit:10000,filter:{date_geq:$s,date_leq:$e}){count} " +
  "ing:aiSearchIngestionTokensAdaptiveGroups(limit:10000,filter:{date_geq:$s,date_leq:$e}){sum{tokens}}}}}";

const sum = (a) => a.reduce((t, n) => t + (Number(n) || 0), 0);

/** The UTC date `days` before a YYYY-MM-DD date. Pure. */
export function daysBefore(day, days) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * One Cloudflare API call. Resolves { ok, body }; ok only for HTTP 2xx with `"success": true`. A network
 * error, a timeout or a body that is not JSON is ok:false, never a value.
 */
async function cf(fetchImpl, token, method, pathname, json) {
  try {
    const res = await fetchImpl(`${API}${pathname}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { ok: res.status >= 200 && res.status < 300 && body?.success === true, body };
  } catch {
    return { ok: false, body: null };
  }
}

/**
 * Read the account's trailing-31-day usage: { sem, ft, tok } or null when it cannot be read as a whole
 * (errors, not exactly one account, or any of the three datasets missing; an empty dataset is a real zero).
 */
export async function readUsage({ fetchImpl, token, account, today }) {
  try {
    const res = await fetchImpl(`${API}/graphql`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: USAGE_QUERY, variables: { a: account, s: daysBefore(today, 30), e: today } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status < 200 || res.status >= 300) return null;
    const out = JSON.parse(await res.text());
    if (Array.isArray(out?.errors) && out.errors.length > 0) return null;
    const accts = out?.data?.viewer?.accounts;
    if (!Array.isArray(accts) || accts.length !== 1) return null;
    const a = accts[0];
    if (!Array.isArray(a?.sem) || !Array.isArray(a?.ft) || !Array.isArray(a?.ing)) return null;
    return { sem: sum(a.sem.map((g) => g?.count)), ft: sum(a.ft.map((g) => g?.count)), tok: sum(a.ing.map((g) => g?.sum?.tokens)) };
  } catch {
    return null;
  }
}

/** The guard. Resolves the exit code and prints through `say`. */
export async function runGuard({
  fetchImpl = fetch,
  env = process.env,
  stateDir = path.join(os.homedir(), ".boss-os", "agent-search"),
  today = new Date().toISOString().slice(0, 10),
  notice = null,
  say = (s) => console.log(s),
} = {}) {
  const token = env.CLOUDFLARE_AI_SEARCH_TOKEN ?? "";
  const account = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  fs.mkdirSync(stateDir, { recursive: true });
  const failsFile = path.join(stateDir, "guard-fails");

  const writeNotice = notice ?? (async (key, text) => {
    const { addMorningLines } = await import("../../src/shared/boss/mail/morning.mjs");
    addMorningLines("notices", { lines: [{ text, key, links: [] }] });
  });
  // One Notices line per key, ever (the marker is part of the carried state). A line that cannot be written is a NAMED STOP.
  const note = async (key, text) => {
    const marker = path.join(stateDir, `notice-${key.replace(/[^A-Za-z0-9._-]/g, "_")}`);
    if (fs.existsSync(marker)) return true;
    try { await writeNotice(key, text); } catch {
      say(`NAMED STOP [NOTICE_UNWRITTEN] the Notices line ${key} could not be written: ${text}`);
      return false;
    }
    fs.writeFileSync(marker, "");
    say(`Notices: ${text}`);
    return true;
  };

  const zoneId = async () => {
    const r = await cf(fetchImpl, token, "GET", `/zones?name=${encodeURIComponent(TRIAL_ZONE)}`);
    return r.ok ? (r.body?.result?.[0]?.id ?? "") : "";
  };
  const setting = async (id) => {
    const r = await cf(fetchImpl, token, "GET", `/zones/${id}/settings/search_for_agents`);
    const v = r.ok ? r.body?.result?.value : null;
    return v === "on" || v === "off" ? v : "";
  };
  const setOff = async (id) => {
    const r = await cf(fetchImpl, token, "PATCH", `/zones/${id}/settings/search_for_agents`, { value: "off" });
    return r.ok && (await setting(id)) === "off";
  };
  // Every AI Search instance: [{ id, paused, site }], or null when unreadable (an error, a refused call, or more
  // instances than one page holds: a partial list is never "all paused").
  const instances = async () => {
    const r = await cf(fetchImpl, token, "GET", `/accounts/${account}/ai-search/instances?per_page=100`);
    const list = r.body?.result;
    if (!r.ok || !Array.isArray(list)) return null;
    if ((r.body?.result_info?.total_count ?? 0) > list.length) return null;
    return list.map((i) => ({ id: String(i.id), paused: i.paused === true, site: i.search_for_agents?.zone_name ?? i.source ?? i.id }));
  };
  const pause = (id) => cf(fetchImpl, token, "PUT", `/accounts/${account}/ai-search/instances/${id}`, { paused: true });

  // Returns the exit code. `over` is true when the usage was read over the limit.
  const switchOff = async (why, over) => {
    let pausedNow = [];
    let stuck = "";
    let others = [];
    let sfa = 0;
    let zoneWasOff = false;
    let zoneOk = false;
    // A. every search-for-agents-* instance: paused, then read back; any other running instance is only named
    const lst = token && account ? await instances() : null;
    if (lst) {
      for (const i of lst) {
        if (i.id.startsWith(INSTANCE_PREFIX)) {
          sfa += 1;
          if (!i.paused) { await pause(i.id); pausedNow.push(i.site); }
        } else if (!i.paused) others.push(`${i.site}(${i.id})`);
      }
      if (pausedNow.length) {
        const again = await instances();
        stuck = again
          ? again.filter((i) => i.id.startsWith(INSTANCE_PREFIX) && !i.paused).map((i) => ` ${i.site}`).join("")
          : " (the instance list could not be read back after the pause)";
      }
    } else stuck = " (the AI Search instance list could not be read)";
    // B. the trial zone's own switch
    const id = token ? await zoneId() : "";
    if (id) {
      if (over && (await setting(id)) === "off") { zoneWasOff = true; zoneOk = true; }
      else if (await setOff(id)) zoneOk = true;
    }
    const sitesNow = pausedNow.map((s) => ` ${s}`).join("");
    const othersText = others.map((s) => ` ${s}`).join("");
    if (stuck || !zoneOk) {
      say(`NAMED STOP [GUARD_COULDNT_SWITCH_OFF] ${why}; still running:${stuck}${zoneOk ? "" : ` ${TRIAL_ZONE} (zone setting)`}`);
      await note(`agent-search:stuck:${today}`, `Search for Agents money guard could NOT switch everything off (${why}). Still running:${stuck}${zoneOk ? "" : ` ${TRIAL_ZONE}`}. Pause by hand: Cloudflare dashboard, AI Search (each search-for-agents instance), and ${TRIAL_ZONE}, Overview, Search for Agents.`);
      return 2;
    }
    if (pausedNow.length || !zoneWasOff) {
      say(`GUARD SWITCHED-OFF ${why}:${zoneWasOff ? "" : ` ${TRIAL_ZONE} zone setting;`}${pausedNow.length ? ` paused search-for-agents instances:${sitesNow}` : ""}${others.length ? `; NOT ours, still running:${othersText}` : ""}`);
      const ok = await note(`agent-search:off:${today}`, `Search for Agents switched OFF by its money guard: ${why}.${pausedNow.length ? ` Paused AI Search instances (one per site):${sitesNow}.` : ""}${others.length ? ` Other AI Search instances still running, not run by this guard:${othersText}.` : ""} Turn it back on only after a look: agent-search enable ${TRIAL_ZONE}.`);
      return ok ? 0 : 2;
    }
    // Over the limit with nothing of ours running: the trailing 31 days still hold the use from before the pause, or
    // another instance is using it. Say which, never "switched off".
    if (others.length) {
      say(`NAMED STOP [USAGE_NOT_FROM_TRIAL] ${why}; every search-for-agents instance (${sfa}) and ${TRIAL_ZONE} are off; still running, not this guard's:${othersText}`);
      await note(`agent-search:elsewhere:${today}`, `AI Search use on the Cloudflare account is over the money guard's limit (${why}). Every search-for-agents instance (${sfa}) and ${TRIAL_ZONE} are already off; these other AI Search instances still run and this guard does not pause them:${othersText}. See Cloudflare, AI Search.`);
      return 2;
    }
    say(`GUARD ALL-OFF ${why}: every search-for-agents instance (${sfa}) and ${TRIAL_ZONE} are already off; the count is the trailing 31 days, so it falls as the older days leave the window`);
    const ok = await note(`agent-search:all-off:${today.slice(0, 7)}`, `AI Search use on the Cloudflare account is over the money guard's limit (${why}) for the trailing 31 days, from before the pause; every search-for-agents instance (${sfa}) and ${TRIAL_ZONE} are paused now, and nothing else runs. Nothing to do; this line is said once a month.`);
    return ok ? 0 : 2;
  };

  const u = token && account ? await readUsage({ fetchImpl, token, account, today }) : null;
  if (u) {
    fs.rmSync(failsFile, { force: true });
    // The census line stays short: container-job.sh reads `OUTPUT <n> <up to 80 characters>`; the numbers go on the next line.
    say(owedLines(1, "usage read"));
    say(`OUTPUT 1 usage read (trailing 31 days to ${today})`);
    say(`usage: ${u.sem} semantic, ${u.ft} full-text queries, ${u.tok} ingestion tokens`);
    if (u.sem >= QUERY_LIMIT || u.ft >= QUERY_LIMIT || u.tok >= TOKEN_LIMIT) {
      return switchOff(`usage ${u.sem} semantic / ${u.ft} full-text queries (limit ${QUERY_LIMIT} of ${FREE_QUERIES} free), ${u.tok} tokens (limit ${TOKEN_LIMIT})`, true);
    }
    say(`GUARD UNDER ${TRIAL_ZONE}: ${u.sem}/${QUERY_LIMIT} semantic, ${u.ft}/${QUERY_LIMIT} full-text, ${u.tok}/${TOKEN_LIMIT} tokens`);
    return 0;
  }
  const days = new Set(fs.existsSync(failsFile) ? fs.readFileSync(failsFile, "utf8").split("\n").filter(Boolean) : []);
  days.add(today);
  fs.writeFileSync(failsFile, [...days].join("\n") + "\n");
  const why = !token ? "vault CLOUDFLARE_AI_SEARCH_TOKEN is missing (NAMED STOP [ACCOUNT])" : !account ? "CLOUDFLARE_ACCOUNT_ID is missing (NAMED STOP [ACCOUNT])" : "the AI Search usage could not be read";
  say(owedLines(1, "usage read"));
  say(`OUTPUT 0 usage read: COULDNT-CHECK (day ${days.size} running)`);
  say(`why: ${why}`);
  if (days.size >= 2) await switchOff(`${why} on ${days.size} days running`, false);
  await note(`agent-search:unread:${today}`, `Search for Agents money guard could not check usage today (${why}). It switches ${TRIAL_ZONE} off if it still cannot tomorrow.`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const stateDir = process.env.AGENT_SEARCH_STATE || path.join(os.homedir(), ".boss-os", "agent-search");
  runGuard({ stateDir }).then((rc) => process.exit(rc), (e) => {
    console.log(`NAMED STOP [GUARD_CRASHED] ${String(e?.message ?? e).slice(0, 200)}`);
    process.exit(2);
  });
}
