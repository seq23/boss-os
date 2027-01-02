/**
 * The one door a TikTok video goes through to Buffer, and the one place a business's TikTok is turned off
 * (combined plan A1, A2, A3, A9 to A16; 1 Jan 2027).
 *
 * Three promises. A video goes to one account, once: the ledger row is reserved before Buffer is asked and a lost
 * answer is looked up in Buffer, never retried blind. Off means off: the queue is emptied and read back, and "off"
 * is only written when Buffer showed nothing left. Anything unreadable is refused or "could not check".
 */
import type { Env } from "../env";
import MAP from "../../../shared/boss/growth/tiktokAccounts.json";
import { getSetting, setSetting } from "../lib/settings";
import { asked } from "../switches/stopRead";
import { raiseAlertCard } from "../alarms/alertCards";
import { sendDeveloperAlert } from "../mail/alertSend";
import { ownerEmail } from "../../../shared/boss/mail/ownerLayout.mjs";
import { channelsOf, createPost, deletePost, listPosts, readPost, uploadVideo, type Fetch } from "./tiktokBuffer";

export interface Account {
  code: string; business: string; language: string; state: string; posting: string;
  bufferAccount: string | null; channelId: string | null; hold?: string | null; stream?: string;
}
const accounts = () => MAP.accounts as unknown as Account[];
const ownershipLine = (business: string) => (MAP.ownership as Record<string, string>)[business] ?? null;
const browseTopic = (a: Account) => {
  const t = MAP.browseTopics as Record<string, string>;
  return (a.stream && t[a.stream]) || t[a.business] || "what the business is about";
};
export const businesses = () => [...new Set(accounts().map((a) => a.business))];

const MADE_WITH_AI = "Made with AI";
const AHEAD_MS = 48 * 3600_000;
const IN_FLIGHT_MS = 2 * 60_000;
const PROVE_OFF_MS = 10 * 60_000;
const QUEUED = ["scheduled", "needs_approval"];

export interface Switch {
  want: "on" | "off"; since: number; state: "on" | "off" | "turning_off" | "could_not_check";
  checkedAt: number; left: number; sending: string[]; why: string | null; alerted: boolean;
}

const parse = <T>(raw: string | null): T | null => { try { return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } };
const switchKey = (business: string) => `tiktok_switch:${business}`;
export const readSwitch = async (db: D1Database, business: string) => parse<Switch>(await getSetting(db, switchKey(business)));

/** On only when the row says so in so many words and nothing stops everything. Unreadable is off. */
export async function isOn(db: D1Database, business: string): Promise<boolean> {
  try {
    return (await readSwitch(db, business))?.want === "on" && (await asked(db)).everything === null;
  } catch {
    return false;
  }
}

function keyFor(env: Env, name: string | null): string | null {
  if (name === "BUFFER_ACCESS_TOKEN" || name === "BUFFER_BRANDS_ACCESS_TOKEN") return env[name] || null;
  const key = parse<Record<string, string>>(env.BUFFER_TIKTOK_KEYS ?? null)?.[name ?? ""];
  return typeof key === "string" && key ? key : null;
}

/** The account's channel as Buffer shows it to its key. With no channel id on file, only an unshared key's single TikTok channel counts. */
async function channelFor(env: Env, a: Account, f: Fetch): Promise<{ key: string; id: string; org: string } | { why: string }> {
  const key = keyFor(env, a.bufferAccount);
  if (!key) return { why: `no Buffer key for ${a.code}'s Buffer account` };
  const seen = await channelsOf(f, key);
  if (!seen.ok) return { why: seen.why };
  const tiktok = seen.value.filter((c) => c.service === "tiktok");
  const alone = accounts().filter((x) => x.bufferAccount === a.bufferAccount).length === 1;
  const found = a.channelId ? tiktok.find((c) => c.id === a.channelId) : alone && tiktok.length === 1 ? tiktok[0] : undefined;
  return found ? { key, id: found.id, org: found.org } : { why: `Buffer does not show ${a.code}'s TikTok channel` };
}

// ---------------------------------------------------------------- the load

export interface LoadRecord { account: string; script: string; caption: string; madeWithAi: boolean; format: string; dueAt?: string; manual?: boolean }
export interface Loaded { result: "scheduled" | "already" | "manual" | "refused" | "unknown"; why?: string; bufferId?: string | null }

interface Row { id: string; account: string; business: string; script: string; video_sha: string; caption: string; state: string; buffer_id: string | null; created_at: number; updated_at: number }

const no = (why: string): Loaded => ({ result: "refused", why });
const unsure = (why: string): Loaded => ({ result: "unknown", why });

const setRow = (db: D1Database, id: string, state: string, now: number, bufferId: string | null = null, note: string | null = null) =>
  db.prepare(`UPDATE tiktok_loads SET state = ?, buffer_id = COALESCE(?, buffer_id), note = ?, updated_at = ? WHERE id = ?`).bind(state, bufferId, note, now, id).run();

/** Every rule a video must pass before Buffer is touched. Each refusal names its reason. */
async function gate(env: Env, r: LoadRecord, now: number, f: Fetch): Promise<{ account: Account; due: number | null } | { why: string }> {
  if (!r || typeof r.account !== "string" || typeof r.script !== "string" || typeof r.caption !== "string" || typeof r.format !== "string") return { why: "Send account, script, caption, format, madeWithAi and dueAt" };
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(r.script) || !/^[a-z0-9][a-z0-9-]{2,59}$/.test(r.format)) return { why: "The script number or format name is not one" };
  if (typeof r.madeWithAi !== "boolean") return { why: "Say whether the video was made with AI" };
  const a = accounts().find((x) => x.code === r.account);
  if (!a) return { why: `${r.account} is not on the account map` };
  if (a.state !== "live" || a.posting === "paused" || a.posting === "not opened") return { why: `${a.code} is not open for posting (${a.state}, ${a.posting})` };
  if (a.hold) return { why: `${a.code} is held: ${a.hold}` };
  if (!(await isOn(env.DB, a.business))) return { why: `TikTok is off for ${a.business}` };
  const owner = ownershipLine(a.business);
  if (!owner || !r.caption.trim().startsWith(owner)) return { why: owner ? `The caption must start with "${owner}"` : `No ownership line is written for ${a.business}` };
  if (r.madeWithAi && r.caption.trim().split("\n").pop()?.trim() !== MADE_WITH_AI) return { why: `A video made with AI ends its caption with "${MADE_WITH_AI}"` };
  if ((await getSetting(env.DB, `tiktok_yes:${a.business}:${r.format}`)) === null) {
    await setSetting(env.DB, `tiktok_ask:${a.business}:${r.format}`, JSON.stringify({ account: a.code, script: r.script, at: now }));
    return { why: `Sequoia has not approved a first "${r.format}" video for ${a.business}` };
  }
  if ((await getSetting(env.DB, `tiktok_browsed:${a.code}`)) === null) {
    await browseMail(env, a, now, f);
    return { why: `${a.code} needs its 2 to 3 minutes of human browsing before a first post` };
  }
  if (r.manual === true) return { account: a, due: null };
  const due = Date.parse(r.dueAt ?? "");
  if (!Number.isFinite(due) || due <= now || due > now + AHEAD_MS) return { why: "dueAt must be in the next 48 hours" };
  return { account: a, due };
}

export async function load(env: Env, r: LoadRecord, video: ArrayBuffer, now = Date.now(), f: Fetch = (u, i) => fetch(u, i)): Promise<Loaded> {
  const g = await gate(env, r, now, f);
  if ("why" in g) return no(g.why);
  const a = g.account;
  if (!video.byteLength) return no("The video file is empty");
  const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", video))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const caption = r.caption.trim();

  const byVideo = await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE video_sha = ?`).bind(sha).first<Row>();
  if (byVideo && (byVideo.account !== a.code || byVideo.business !== a.business)) return no(`This video already belongs to ${byVideo.account}: one video goes to one account`);
  const byScript = await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE business = ? AND script = ?`).bind(a.business, r.script).first<Row>();
  if (byScript && byScript.id !== byVideo?.id && (byScript.account !== a.code || !["failed", "deleted"].includes(byScript.state) || byVideo)) return no(`Script ${r.script} was already loaded for ${byScript.account}`);
  const row = byVideo ?? byScript;

  if (row && (row.state === "scheduled" || row.state === "manual")) return { result: "already", bufferId: row.buffer_id };
  if (row && row.state === "reserved" && now - row.updated_at < IN_FLIGHT_MS) return unsure("This video is being loaded right now. Try again in a few minutes");

  if (r.manual === true) {
    if (row && row.state !== "failed" && row.state !== "deleted") return unsure("Buffer was asked to take this video and its answer is not known. Do not post it by hand");
    return (await reserve(env, row, a, r, sha, caption, null, "manual", now)) ? { result: "manual" } : unsure("This video is being loaded right now");
  }

  const channel = await channelFor(env, a, f);
  if ("why" in channel) return no(channel.why);

  // A lost answer: look in Buffer before anything is sent again.
  if (row && (row.state === "reserved" || row.state === "unknown")) {
    const posts = await listPosts(f, channel.key, channel.org, channel.id, ["draft", "needs_approval", "scheduled", "sending", "sent"]);
    if (!posts.ok) return unsure(`Buffer could not be read to see whether this video is there: ${posts.why}`);
    const taken = new Set((await env.DB.prepare(`SELECT buffer_id FROM tiktok_loads WHERE buffer_id IS NOT NULL`).all<{ buffer_id: string }>()).results.map((x) => x.buffer_id));
    const ours = posts.value.find((p) => p.text.trim() === row.caption && !taken.has(p.id) && !(Date.parse(p.createdAt ?? "") < row.created_at - 5 * 60_000));
    if (ours) {
      await setRow(env.DB, row.id, "scheduled", now, ours.id, "found in Buffer after a lost answer");
      return { result: "already", bufferId: ours.id };
    }
  }

  const asset = await uploadVideo(f, channel.key, channel.org, `${a.business}-${r.script}.mp4`, video);
  if (!asset.ok) return no(asset.why);
  const id = await reserve(env, row, a, r, sha, caption, g.due, "reserved", now);
  if (!id) return unsure("This video is being loaded right now");
  if (!(await isOn(env.DB, a.business))) {
    await setRow(env.DB, id, "failed", now, null, "switched off before it was sent");
    return no(`TikTok is off for ${a.business}`);
  }

  const made = await createPost(f, channel.key, { channelId: channel.id, caption, assetId: asset.value, dueAt: new Date(g.due!).toISOString(), madeWithAi: r.madeWithAi });
  if (!made.ok) {
    await setRow(env.DB, id, made.unsure ? "unknown" : "failed", now, null, made.why);
    return made.unsure ? unsure(made.why) : no(made.why);
  }
  await setRow(env.DB, id, "scheduled", now, made.value);
  // Switched off while Buffer was taking it: take it back.
  if (!(await isOn(env.DB, a.business))) {
    const gone = await deletePost(f, channel.key, made.value);
    if (gone.ok) await setRow(env.DB, id, "deleted", now, null, "switched off while loading");
    else await writeSwitch(env.DB, a.business, { want: "off", since: now, state: "turning_off", checkedAt: now, left: 1, sending: [], why: gone.why, alerted: false });
    return no(`TikTok was switched off while this loaded${gone.ok ? "" : "; Buffer still holds it and it is being removed"}`);
  }
  const back = await readPost(f, channel.key, made.value);
  return { result: "scheduled", bufferId: made.value, why: back.ok ? undefined : "Buffer took it but could not be read back" };
}

/** Takes the video's row, or nothing when someone else took it first. */
async function reserve(env: Env, row: Row | null, a: Account, r: LoadRecord, sha: string, caption: string, due: number | null, state: string, now: number): Promise<string | null> {
  if (row) {
    const fresh = row.state === "failed" || row.state === "deleted";
    const done = await env.DB.prepare(`UPDATE OR IGNORE tiktok_loads SET video_sha = ?, script = ?, format = ?, caption = ?, made_with_ai = ?, due_at = ?, state = ?, buffer_id = NULL, note = NULL, created_at = ?, updated_at = ? WHERE id = ? AND state = ? AND updated_at = ?`)
      .bind(sha, r.script, r.format, caption, r.madeWithAi ? 1 : 0, due, state, fresh ? now : row.created_at, now, row.id, row.state, row.updated_at).run();
    return done.meta.changes === 1 ? row.id : null;
  }
  const id = crypto.randomUUID();
  const done = await env.DB.prepare(`INSERT OR IGNORE INTO tiktok_loads (id, account, business, script, video_sha, format, caption, made_with_ai, due_at, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, a.code, a.business, r.script, sha, r.format, caption, r.madeWithAi ? 1 : 0, due, state, now, now).run();
  return done.meta.changes === 1 ? id : null;
}

// ---------------------------------------------------------------- the switch

const writeSwitch = (db: D1Database, business: string, s: Switch) => setSetting(db, switchKey(business), JSON.stringify(s));

/** On. Only ever called for her own sign-in (the route holds that). */
export async function turnOn(env: Env, business: string, now = Date.now()): Promise<Switch> {
  const s: Switch = { want: "on", since: now, state: "on", checkedAt: now, left: 0, sending: [], why: null, alerted: false };
  await writeSwitch(env.DB, business, s);
  return s;
}

/** Off is written first, so nothing new loads while the queue is being emptied. */
export async function turnOff(env: Env, business: string, now = Date.now(), f: Fetch = (u, i) => fetch(u, i)): Promise<Switch> {
  const s: Switch = { want: "off", since: now, state: "turning_off", checkedAt: now, left: 0, sending: [], why: null, alerted: false };
  await writeSwitch(env.DB, business, s);
  return sweep(env, business, s, now, f);
}

/** Empties the business's queue and reads it back. "off" only when every channel was read and showed nothing. */
async function sweep(env: Env, business: string, s: Switch, now: number, f: Fetch): Promise<Switch> {
  let left = 0;
  const sending: string[] = [];
  const whys: string[] = [];
  let unread = false;
  for (const a of accounts().filter((x) => x.business === business && x.state === "live" && x.bufferAccount)) {
    const channel = await channelFor(env, a, f);
    if ("why" in channel) { unread = true; whys.push(channel.why); continue; }
    const list = () => listPosts(f, channel.key, channel.org, channel.id, [...QUEUED, "sending"]);
    const before = await list();
    if (!before.ok) { unread = true; whys.push(before.why); continue; }
    for (const p of before.value.filter((x) => QUEUED.includes(x.status))) {
      const gone = await deletePost(f, channel.key, p.id);
      if (gone.ok) await env.DB.prepare(`UPDATE tiktok_loads SET state = 'deleted', note = 'switched off', updated_at = ? WHERE buffer_id = ?`).bind(now, p.id).run();
      else whys.push(gone.why);
    }
    const after = await list();
    if (!after.ok) { unread = true; whys.push(after.why); continue; }
    left += after.value.filter((x) => QUEUED.includes(x.status)).length;
    sending.push(...after.value.filter((x) => x.status === "sending").map((x) => `${a.code}: ${x.text.split("\n")[0]!.slice(0, 80)}`));
  }
  const inFlight = await env.DB.prepare(`SELECT COUNT(*) AS n FROM tiktok_loads WHERE business = ? AND state = 'reserved' AND updated_at > ?`).bind(business, now - IN_FLIGHT_MS).first<{ n: number }>();
  const state: Switch["state"] = unread ? "could_not_check" : left || sending.length || inFlight?.n ? "turning_off" : "off";
  const next: Switch = { ...s, state, checkedAt: now, left, sending, why: whys[0] ?? null };
  if (state !== "off" && !next.alerted && now - next.since >= PROVE_OFF_MS) {
    await raiseAlertCard(env, { kind: "tiktok-queue", key: `tiktok-queue:${business}:${next.since}`, subject: `TikTok for ${business} is not proven off` }, now);
    next.alerted = true;
  }
  // A switch flipped while this ran keeps its newer row.
  if ((await readSwitch(env.DB, business))?.since === s.since) await writeSwitch(env.DB, business, next);
  return next;
}

// ---------------------------------------------------------------- the tick and her two marks

async function browseMail(env: Env, a: Account, now: number, f: Fetch): Promise<void> {
  const mailed = `tiktok_browse_mail:${a.code}`;
  if ((await getSetting(env.DB, mailed)) !== null) return;
  const subject = `2 to 3 minutes of browsing for TikTok account ${a.code} (${a.business})`;
  try {
    await sendDeveloperAlert(env, ownerEmail({
      who: "Noelle", layout: "note", subject,
      why: "A new TikTok account needs a person to browse before it posts for the first time.",
      act: `Open ${a.code}'s cloud phone in Multilogin, browse ${browseTopic(a)} for 2 to 3 minutes, then mark ${a.code} done on the TikTok screen in Boss OS.`,
      happened: `${a.code} (${a.business}, ${a.language}) is connected and has not been browsed yet. It will not post until it is marked done.`,
    }), { where: "tiktok_browse", employee: "emp_chief" }, f as typeof fetch, now);
    await setSetting(env.DB, mailed, String(now));
  } catch (err) {
    console.error(`tiktok browsing email for ${a.code} not sent`, err instanceof Error ? err.message : err);
  }
}

/** Runs on the Worker's existing schedule: finishes switches that are not proven off, and asks for browsing. */
export async function tiktokTick(env: Env, now = Date.now(), f: Fetch = (u, i) => fetch(u, i)): Promise<void> {
  const stopped = (await asked(env.DB)).everything !== null;
  for (const business of businesses()) {
    try {
      const s = await readSwitch(env.DB, business);
      if (s?.want === "on" && stopped) await turnOff(env, business, now, f);
      else if (s?.want === "off" && s.state !== "off") await sweep(env, business, s, now, f);
    } catch (err) {
      console.error(`tiktok switch for ${business} not checked`, err instanceof Error ? err.message : err);
    }
  }
  for (const a of accounts().filter((x) => x.state === "live" && x.channelId && !x.hold && x.posting !== "paused")) {
    if ((await getSetting(env.DB, `tiktok_browsed:${a.code}`)) === null) await browseMail(env, a, now, f);
  }
}

export const markBrowsed = async (env: Env, code: string, now = Date.now()) => {
  if (!accounts().some((a) => a.code === code)) return false;
  await setSetting(env.DB, `tiktok_browsed:${code}`, String(now));
  return true;
};

export const approveFormat = async (env: Env, business: string, format: string, now = Date.now()) => {
  if (!businesses().includes(business) || !/^[a-z0-9][a-z0-9-]{2,59}$/.test(format)) return false;
  await setSetting(env.DB, `tiktok_yes:${business}:${format}`, JSON.stringify({ at: now }));
  return true;
};
