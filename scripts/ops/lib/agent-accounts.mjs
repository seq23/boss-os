/**
 * EACH AGENT'S SIGNED-IN BROWSER (her ask 9 Dec 2026: "fix the browser shit show"). Simone and Noelle each have their
 * own persistent Chrome profile (browser.mjs openProfile, ~/.boss-os/browser/<profile>/) that she signs into ONCE,
 * in a headed window with one tab per account (`npm run browser:signin -- simone|noelle`). After that their runs use
 * the profile in a real, headed Chrome that is minimized at once (browser.mjs agentProfiles: Google revokes a headless one). The accounts are src/shared/boss/agentBrowser.json.
 *
 * Signed in is judged by structure only: the site's own sign-in cookie is in the profile AND the account's page did not
 * land on a sign-in URL. A signed-out account is a named stop that carries its sign-in link. Nobody but her types a
 * password or a code; a CAPTCHA, a card or a terms box stops the agent (simone-browser.mjs actionStop).
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import CONFIG from "../../../src/shared/boss/agentBrowser.json" with { type: "json" };

export const AGENT_NAMES = Object.freeze(Object.keys(CONFIG.agents));
export const PROOF_LOG = () => join(homedir(), "Library", "Logs", "agent-browser.log");

/** { profile, accounts } for simone or noelle; anything else throws (never another agent's profile). */
export function agentBrowser(agent) {
  const name = String(agent ?? "").toLowerCase();
  if (!Object.hasOwn(CONFIG.agents, name)) throw new Error(`NAMED STOP [NO_SUCH_AGENT] "${String(agent).slice(0, 40)}" has no browser; one of ${AGENT_NAMES.join(", ")}`);
  return CONFIG.agents[name];
}

/** The account a URL belongs to (its host is one of the account's hosts), or null. */
export function accountFor(agent, url) {
  let host;
  try { host = new URL(String(url)).hostname.toLowerCase(); } catch { return null; }
  return agentBrowser(agent).accounts.find((a) => a.hosts.includes(host)) ?? null;
}

/** Whether an account is signed in, from the page it landed on and the profile's cookies. Pure. */
export function judgeAccount(account, { url, cookies = [] }) {
  if (new RegExp(account.signedOut, "i").test(String(url ?? ""))) return { state: "signed_out", why: "the page went to a sign-in" };
  const c = account.authCookie;
  const found = cookies.find((k) => k.name === c.name && (k.domain === c.domain || k.domain.endsWith(`.${c.domain}`)) && (!c.value || k.value === c.value)
    && (k.expires === -1 || k.expires === undefined || k.expires * 1000 > Date.now()));
  return found ? { state: "signed_in", why: `${c.name} cookie present` } : { state: "signed_out", why: `no ${c.name} sign-in cookie` };
}

/** The named stop for a signed-out account: its link and the one command that opens her sign-in window. */
export function signedOutStop(agent, account) {
  return `NAMED STOP [ACCOUNT_SIGNED_OUT] ${agent}'s ${account.label} is signed out. Sequoia signs in once: npm run browser:signin -- ${agent} (opens ${account.signIn})`;
}

export const stateFile = (agent) => join(homedir(), ".boss-os", "browser", `${agentBrowser(agent).profile}.accounts.json`);
export function readStates(agent) {
  try { return JSON.parse(readFileSync(stateFile(agent), "utf8")); } catch { return null; }
}

async function settle(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
}

/** Visit every account headless, judge it, record the states. Returns the rows; an unreachable page is "unknown". */
export async function checkAccounts(agent, { openProfile }) {
  const { profile, accounts } = agentBrowser(agent);
  const { context } = await openProfile(profile);
  const rows = [];
  try {
    for (const account of accounts) {
      const page = await context.newPage(); // a page of its own: one site's failed load never interrupts the next
      try {
        await settle(page, account.home);
        rows.push({ id: account.id, ...judgeAccount(account, { url: page.url(), cookies: await context.cookies() }) });
      } catch (e) {
        // The page would not load: with no sign-in cookie in the profile at all it is signed out for certain;
        // with one, the state is unknown (never "signed in" on a page nobody saw).
        const verdict = judgeAccount(account, { url: "", cookies: await context.cookies().catch(() => []) });
        rows.push(verdict.state === "signed_out" ? { id: account.id, ...verdict }
          : { id: account.id, state: "unknown", why: `not read: ${String(e?.message ?? e).split("\n")[0].slice(0, 120)}` });
      } finally { await page.close().catch(() => {}); }
    }
  } finally { await context.close().catch(() => {}); }
  const file = stateFile(agent);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ agent, at: new Date().toISOString(), accounts: rows }, null, 2), { mode: 0o600 });
  return rows;
}

/** The sign-in cookies in a profile, read from Chrome's own Cookies file (a copy: names, hosts, expiry; never a value). */
export function profileCookies(dir, { copyDir = tmpdir() } = {}) {
  const src = join(dir, "Default", "Cookies");
  if (!existsSync(src)) return [];
  const tmp = mkdtempSync(join(copyDir, "agent-cookies-"));
  try {
    copyFileSync(src, join(tmp, "Cookies"));
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite"); // lazily: only the sign-in window reads it
    const db = new DatabaseSync(join(tmp, "Cookies"), { readOnly: true });
    try {
      // expires_utc: microseconds since 1601; 0 is a session cookie.
      return db.prepare("SELECT host_key, name, CAST(expires_utc / 1000000 AS INTEGER) AS expires_s FROM cookies").all()
        .map((r) => ({ domain: String(r.host_key), name: String(r.name), expires: Number(r.expires_s) === 0 ? -1 : Number(r.expires_s) - 11644473600 }));
    } finally { db.close(); }
  } catch { return []; } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * Her one sign-in sitting: her own Google Chrome (no automation at all, so no site sees a robot) on the agent's
 * profile, a tab at each account's sign-in page not already signed in. Every 30 s the profile's cookie names are read;
 * when every opened account has its sign-in cookie the window closes itself, or when she quits it, or at the time
 * limit. Then every account is checked in the minimized window. Nothing is typed into any page by this code.
 */
/** A first tab that says whose window this is: her three sign-ins of 15 Dec 2026 went into her own Chrome
 * because the agent's window looked the same. */
export function labelTab(agent) {
  const who = `${agent.toUpperCase()}'S WINDOW`;
  return `data:text/html,${encodeURIComponent(`<title>${who} - sign in here</title><body style="margin:0;background:#ffd60a;font:700 40px system-ui;display:grid;place-items:center;height:100vh">${who}: sign in on the next tab(s) in THIS window</body>`)}`;
}
export async function signinWindow(agent, { openProfile, profileDir, waitMs = 4 * 60 * 60_000, launch = spawn, pollMs = 30_000 }) {
  const { profile, accounts } = agentBrowser(agent);
  const dir = profileDir(profile);
  const before = readStates(agent);
  const done = new Set((before?.accounts ?? []).filter((r) => r.state === "signed_in").map((r) => r.id));
  const todo = accounts.filter((a) => !done.has(a.id));
  if (!todo.length) return { opened: [], rows: before.accounts };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const chrome = launch(CHROME, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--new-window", labelTab(agent), ...todo.map((a) => a.signIn)], { stdio: "ignore" });
  let exited = false;
  chrome.on?.("exit", () => { exited = true; });
  console.log(`BROWSER: SIGNIN_OPEN — ${agent}'s Chrome window is open with ${todo.length} tab(s): ${todo.map((a) => a.id).join(", ")}. Sign in on each; the window closes itself when all are signed in (or quit it with Cmd-Q).`);
  const deadline = Date.now() + waitMs;
  while (!exited && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    const cookies = profileCookies(dir);
    const left = todo.filter((a) => judgeAccount(a, { url: "", cookies }).state !== "signed_in");
    if (!left.length) break;
  }
  if (!exited) {
    chrome.kill?.("SIGTERM");
    await new Promise((r) => { if (exited) r(); else { chrome.on?.("exit", r); setTimeout(r, 15_000); } });
  }
  return { opened: todo.map((a) => a.id), rows: await checkAccounts(agent, { openProfile }) };
}

/** One real signed-in read: open the account's page headless, judge it, screenshot it, log one line naming the account. */
export async function proveAccount(agent, accountId, { openProfile, now = new Date() }) {
  const { profile, accounts } = agentBrowser(agent);
  const account = accounts.find((a) => a.id === accountId);
  if (!account) throw new Error(`NAMED STOP [NO_SUCH_ACCOUNT] ${agent} has no account "${String(accountId).slice(0, 40)}"`);
  const { context } = await openProfile(profile);
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await settle(page, account.proof);
    const verdict = judgeAccount(account, { url: page.url(), cookies: await context.cookies() });
    const dir = join(homedir(), ".boss-os", "browser", "proof");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const shot = join(dir, `${agent}-${account.id}-${now.toISOString().replace(/[:.]/g, "-")}.png`);
    await page.screenshot({ path: shot });
    const title = (await page.title().catch(() => "")).replace(/\s+/g, " ").slice(0, 80);
    const line = `${now.toISOString()} PROOF ${agent} ${account.id} ${verdict.state} (${verdict.why}) url=${new URL(page.url()).origin}${new URL(page.url()).pathname} title="${title}" shot=${shot}`;
    mkdirSync(dirname(PROOF_LOG()), { recursive: true });
    appendFileSync(PROOF_LOG(), `${line}\n`);
    return { ...verdict, shot, line, account };
  } finally { await context.close().catch(() => {}); }
}
