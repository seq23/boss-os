/**
 * The one door a TikTok video goes through to Buffer, and the one place a business's TikTok is turned off
 * (combined plan A1, A2, A3, A9 to A16; 1 Jan 2027).
 *
 * Three promises. A video goes to one account, once: the ledger row is reserved before Buffer is asked, and a create
 * nothing proved is looked for in Buffer and never sent again; if it cannot be found it is stopped and rings once.
 * Off means off: the queue is emptied and read back, and "off" is only written when Buffer showed nothing left and
 * no create is still unproven. Anything unreadable is refused or "could not check".
 */
import type { Env } from "../env";
import MAP from "../../../shared/boss/growth/tiktokAccounts.json";
import { getSetting, setSetting } from "../lib/settings";
import { noelleStop } from "../lib/noelleRunning";
import { raiseAlertCard } from "../alarms/alertCards";
import { channelsOf, createPost, deletePost, listPosts, live, readPost, uploadVideo, type BufferPost, type Fetch } from "./tiktokBuffer";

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
const LOOK_MS = 24 * 3600_000;
const QUEUED = ["scheduled", "needs_approval"];
const ANYWHERE = ["draft", "needs_approval", "scheduled", "sending", "sent"];
/** Rows where Buffer was, or may have been, asked and nothing proved the answer. */
const UNPROVEN = `state IN ('reserved', 'unknown')`;

export interface Switch {
  want: "on" | "off"; since: number; state: "on" | "off" | "turning_off" | "could_not_check";
  checkedAt: number; left: number; sending: string[]; why: string | null; alerted: boolean;
  /** The state in the words a screen shows. */
  says: string;
}

const parse = <T>(raw: string | null): T | null => { try { return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } };
const switchKey = (business: string) => `tiktok_switch:${business}`;
export const readSwitch = async (db: D1Database, business: string) => parse<Switch>(await getSetting(db, switchKey(business)));

/** On only when the row says so in so many words and Noelle may act (her switch and Boss OS). Unreadable is off. */
export async function isOn(env: Env, business: string): Promise<boolean> {
  try {
    return (await readSwitch(env.DB, business))?.want === "on" && !(await noelleStop(env));
  } catch {
    return false;
  }
}

function keyFor(env: Env, name: string | null): string | null {
  if (name === "BUFFER_ACCESS_TOKEN" || name === "BUFFER_BRANDS_ACCESS_TOKEN") return env[name] || null;
  const key = parse<Record<string, string>>(env.BUFFER_TIKTOK_KEYS ?? null)?.[name ?? ""];
  return typeof key === "string" && key ? key : null;
}

type Channel = { key: string; id: string; org: string } | { why: string };

/** The account's own channel, by the id on file. A channel is never guessed: a key may show somebody else's. */
async function channelFor(env: Env, a: Account, f: Fetch): Promise<Channel> {
  if (!a.channelId) return { why: `${a.code} has no TikTok channel id on file` };
  const key = keyFor(env, a.bufferAccount);
  if (!key) return { why: `no Buffer key for ${a.code}'s Buffer account` };
  const seen = await channelsOf(f, key);
  if (!seen.ok) return { why: seen.why };
  const found = seen.value.find((c) => c.service === "tiktok" && c.id === a.channelId);
  return found ? { key, id: found.id, org: found.org } : { why: `Buffer does not show ${a.code}'s TikTok channel` };
}

// ---------------------------------------------------------------- the load

export interface LoadRecord { account: string; script: string; caption: string; madeWithAi: boolean; format: string; dueAt?: string; manual?: boolean }
/** What the loader script needs to email the one ask to browse a new account (scripts/ops/lib/tiktok-browse.mjs). */
export interface BrowseAsk { account: string; business: string; language: string; topic: string }
export interface Loaded { result: "scheduled" | "already" | "manual" | "refused" | "unknown"; why?: string; bufferId?: string | null; ask?: BrowseAsk }

interface Row { id: string; account: string; business: string; script: string; video_sha: string; caption: string; due_at: number | null; state: string; buffer_id: string | null; alerted_at: number | null; created_at: number; updated_at: number }

const no = (why: string): Loaded => ({ result: "refused", why });
const unsure = (why: string): Loaded => ({ result: "unknown", why });
const unproven = (row: Row) => row.state === "reserved" || row.state === "unknown";

/** A row a switch-off already marked deleted stays deleted, whatever the load that was running says afterwards. */
const setRow = (db: D1Database, id: string, state: string, bufferId: string | null = null, note: string | null = null) =>
  db.prepare(`UPDATE tiktok_loads SET state = ?, buffer_id = COALESCE(?, buffer_id), note = ?, updated_at = ? WHERE id = ? AND state != 'deleted'`).bind(state, bufferId, note, Date.now(), id).run();

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The post in Buffer that is this row's: its words, spacing aside. `orByTime` also takes the only post due at the
 * row's very instant, which is safe for adopting (nothing is sent) and never used to free a row.
 */
function postOf(row: Row, posts: BufferPost[], orByTime: boolean): BufferPost | undefined {
  const since = posts.filter((p) => !(Date.parse(p.createdAt ?? "") < row.created_at - 5 * 60_000));
  const words = since.find((p) => squash(p.text) === squash(row.caption));
  if (words || !orByTime) return words;
  const sameTime = since.filter((p) => Date.parse(p.dueAt ?? "") === row.due_at);
  return sameTime.length === 1 ? sameTime[0] : undefined;
}

/** A create nothing proved. Look and adopt what is found; otherwise it stays stopped and rings once. Never sends. */
async function resolve(env: Env, row: Row, channel: Channel, f: Fetch, now: number): Promise<Loaded> {
  let why = "Buffer does not show it, and that does not prove it is not there";
  if ("why" in channel) why = channel.why;
  else {
    const posts = await listPosts(f, channel.key, channel.org, channel.id, ANYWHERE);
    if (!posts.ok) why = `Buffer could not be read to see whether this video is there: ${posts.why}`;
    else {
      const taken = new Set((await env.DB.prepare(`SELECT buffer_id FROM tiktok_loads WHERE buffer_id IS NOT NULL AND id != ?`).bind(row.id).all<{ buffer_id: string }>()).results.map((x) => x.buffer_id));
      const ours = postOf(row, posts.value.filter((p) => !taken.has(p.id)), true);
      if (ours) {
        await setRow(env.DB, row.id, "scheduled", ours.id, "found in Buffer after a lost answer");
        return { result: "already", bufferId: ours.id };
      }
    }
  }
  // updated_at keeps the moment the answer was lost: Buffer gets the in-flight window to list it before anyone is rung.
  await env.DB.prepare(`UPDATE tiktok_loads SET state = 'unknown', note = ? WHERE id = ? AND ${UNPROVEN}`).bind(why, row.id).run();
  if (row.alerted_at === null && now - row.updated_at >= IN_FLIGHT_MS) {
    await raiseAlertCard(env, { kind: "tiktok-lost", key: `tiktok-lost:${row.id}`, subject: `TikTok ${row.script} for ${row.account} may or may not be in Buffer. It is stopped` }, now);
    await env.DB.prepare(`UPDATE tiktok_loads SET alerted_at = ? WHERE id = ?`).bind(now, row.id).run();
  }
  return unsure(`${why}. It is stopped and is never sent again by itself. Do not post it by hand before looking in Buffer`);
}

/** Every rule a video must pass before Buffer is touched. Each refusal names its reason. */
async function gate(env: Env, r: LoadRecord, now: number): Promise<{ account: Account; due: number | null } | { why: string; ask?: BrowseAsk }> {
  if (!r || typeof r.account !== "string" || typeof r.script !== "string" || typeof r.caption !== "string" || typeof r.format !== "string") return { why: "Send account, script, caption, format, madeWithAi and dueAt" };
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(r.script) || !/^[a-z0-9][a-z0-9-]{2,59}$/.test(r.format)) return { why: "The script number or format name is not one" };
  if (typeof r.madeWithAi !== "boolean") return { why: "Say whether the video was made with AI" };
  const a = accounts().find((x) => x.code === r.account);
  if (!a) return { why: `${r.account} is not on the account map` };
  if (a.state !== "live" || a.posting === "paused" || a.posting === "not opened") return { why: `${a.code} is not open for posting (${a.state}, ${a.posting})` };
  if (a.hold) return { why: `${a.code} is held: ${a.hold}` };
  if (!(await isOn(env, a.business))) return { why: `TikTok is off for ${a.business}` };
  const owner = ownershipLine(a.business);
  if (!owner || !r.caption.trim().startsWith(owner)) return { why: owner ? `The caption must start with "${owner}"` : `No ownership line is written for ${a.business}` };
  if (r.madeWithAi && r.caption.trim().split("\n").pop()?.trim() !== MADE_WITH_AI) return { why: `A video made with AI ends its caption with "${MADE_WITH_AI}"` };
  if ((await getSetting(env.DB, `tiktok_yes:${a.business}:${r.format}`)) === null) {
    await setSetting(env.DB, `tiktok_ask:${a.business}:${r.format}`, JSON.stringify({ account: a.code, script: r.script, at: now }));
    return { why: `Sequoia has not approved a first "${r.format}" video for ${a.business}` };
  }
  if ((await getSetting(env.DB, `tiktok_browsed:${a.code}`)) === null) {
    const sent = (await getSetting(env.DB, `tiktok_browse_mail:${a.code}`)) !== null;
    return { why: `${a.code} needs its 2 to 3 minutes of human browsing before a first post`, ...(sent ? {} : { ask: { account: a.code, business: a.business, language: a.language, topic: browseTopic(a) } }) };
  }
  if (r.manual === true) return { account: a, due: null };
  const due = Date.parse(r.dueAt ?? "");
  if (!Number.isFinite(due) || due <= now || due > now + AHEAD_MS) return { why: "dueAt must be in the next 48 hours" };
  return { account: a, due };
}

export async function load(env: Env, r: LoadRecord, video: ArrayBuffer, now = Date.now(), f: Fetch = live): Promise<Loaded> {
  // Noelle's switch and Boss OS first, for every caller: with her off nothing is loaded, recorded or asked for.
  const stop = await noelleStop(env);
  if (stop) return no(`Noelle may not act (${stop}): nothing was loaded`);
  const g = await gate(env, r, now);
  if ("why" in g) return { ...no(g.why), ask: g.ask };
  const a = g.account;
  if (!video.byteLength) return no("The video file is empty");
  const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", video))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const caption = r.caption.trim();
  const script = r.script.toUpperCase();

  const byVideo = await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE video_sha = ?`).bind(sha).first<Row>();
  if (byVideo && (byVideo.account !== a.code || byVideo.business !== a.business)) return no(`This video already belongs to ${byVideo.account}: one video goes to one account`);
  const byScript = await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE business = ? AND script = ?`).bind(a.business, script).first<Row>();
  if (byScript && byScript.id !== byVideo?.id && (byScript.account !== a.code || !["failed", "deleted"].includes(byScript.state) || byVideo)) return no(`Script ${script} was already loaded for ${byScript.account}`);
  const row = byVideo ?? byScript;

  if (row && (row.state === "scheduled" || row.state === "manual")) return { result: "already", bufferId: row.buffer_id };
  if (row && row.state === "reserved" && now - row.updated_at < IN_FLIGHT_MS) return unsure("This video is being loaded right now. Try again in a few minutes");

  if (r.manual === true) {
    if (row && unproven(row)) return unsure("Buffer was asked to take this video and its answer is not known. Do not post it by hand");
    return (await reserve(env, row, a, r, script, sha, caption, null, "manual")) ? { result: "manual" } : unsure("This video is being loaded right now");
  }

  const channel = await channelFor(env, a, f);
  if (row && unproven(row)) return resolve(env, row, channel, f, now);
  if ("why" in channel) return no(channel.why);

  const asset = await uploadVideo(f, channel.key, channel.org, `${a.business}-${script}.mp4`, video);
  if (!asset.ok) return no(asset.why);
  const id = await reserve(env, row, a, r, script, sha, caption, g.due, "reserved");
  if (!id) return unsure("This video is being loaded right now");
  if (!(await isOn(env, a.business))) {
    await setRow(env.DB, id, "failed", null, "switched off before it was sent");
    return no(`TikTok is off for ${a.business}`);
  }

  const made = await createPost(f, channel.key, { channelId: channel.id, caption, assetId: asset.value, dueAt: new Date(g.due!).toISOString(), madeWithAi: r.madeWithAi });
  if (!made.ok) {
    await setRow(env.DB, id, made.unsure ? "unknown" : "failed", null, made.why);
    return made.unsure ? unsure(`${made.why}. Whether Buffer took it is not known, so it is never sent again by itself`) : no(made.why);
  }
  await setRow(env.DB, id, "scheduled", made.value);
  // Switched off while Buffer was taking it: take it back.
  if (!(await isOn(env, a.business))) {
    const gone = await deletePost(f, channel.key, made.value);
    if (gone.ok) await setRow(env.DB, id, "deleted", null, "switched off while loading");
    else await writeSwitch(env.DB, a.business, { want: "off", since: Date.now(), state: "turning_off", checkedAt: Date.now(), left: 1, sending: [], why: gone.why, alerted: false, says: says("turning_off", 1) });
    return no(`TikTok was switched off while this loaded${gone.ok ? "" : "; Buffer still holds it and the next check removes it"}`);
  }
  const back = await readPost(f, channel.key, made.value);
  if (back.ok && back.value.status === "error") {
    await setRow(env.DB, id, "unknown", null, "Buffer shows an error on this post");
    return unsure("Buffer took it and then showed an error on it. It is stopped and is not sent again by itself");
  }
  return { result: "scheduled", bufferId: made.value, why: back.ok ? undefined : "Buffer took it but could not be read back" };
}

/** Takes the video's row, or nothing when someone else took it first. Stamped with the clock now, not the load's start. */
async function reserve(env: Env, row: Row | null, a: Account, r: LoadRecord, script: string, sha: string, caption: string, due: number | null, state: string): Promise<string | null> {
  const at = Date.now();
  if (row) {
    const done = await env.DB.prepare(`UPDATE OR IGNORE tiktok_loads SET video_sha = ?, script = ?, format = ?, caption = ?, made_with_ai = ?, due_at = ?, state = ?, buffer_id = NULL, note = NULL, alerted_at = NULL, created_at = ?, updated_at = ? WHERE id = ? AND state = ? AND updated_at = ?`)
      .bind(sha, script, r.format, caption, r.madeWithAi ? 1 : 0, due, state, at, at, row.id, row.state, row.updated_at).run();
    return done.meta.changes === 1 ? row.id : null;
  }
  const id = crypto.randomUUID();
  const done = await env.DB.prepare(`INSERT OR IGNORE INTO tiktok_loads (id, account, business, script, video_sha, format, caption, made_with_ai, due_at, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, a.code, a.business, script, sha, r.format, caption, r.madeWithAi ? 1 : 0, due, state, at, at).run();
  return done.meta.changes === 1 ? id : null;
}

// ---------------------------------------------------------------- the switch

const says = (state: Switch["state"], left: number) => (state === "turning_off" ? `turning off, ${left} still queued` : state === "could_not_check" ? "could not check" : state);
const writeSwitch = (db: D1Database, business: string, s: Switch) => setSetting(db, switchKey(business), JSON.stringify(s));

/** On. Only ever called for her own sign-in (the route holds that). */
export async function turnOn(env: Env, business: string, now = Date.now()): Promise<Switch> {
  const s: Switch = { want: "on", since: now, state: "on", checkedAt: now, left: 0, sending: [], why: null, alerted: false, says: "on" };
  await writeSwitch(env.DB, business, s);
  return s;
}

/** Off is written first, so nothing new loads while the queue is being emptied. */
export async function turnOff(env: Env, business: string, now = Date.now(), f: Fetch = live): Promise<Switch> {
  const s: Switch = { want: "off", since: now, state: "turning_off", checkedAt: now, left: 0, sending: [], why: null, alerted: false, says: says("turning_off", 0) };
  await writeSwitch(env.DB, business, s);
  return sweep(env, business, s, now, f);
}

/** For a backup restore (routes/vault.ts): no business stays on, and each one switched off here is swept by the tick. */
export const offAfterRestore = (db: D1Database, now: number) =>
  db.prepare(`UPDATE settings SET value = json_set(value, '$.want', 'off', '$.state', 'turning_off', '$.since', ?1, '$.alerted', json('false'), '$.says', 'turning off, queue not read yet'), updated_at = ?1
    WHERE substr(key, 1, 14) = 'tiktok_switch:' AND json_valid(value) AND json_extract(value, '$.want') = 'on'`).bind(now);

/**
 * Empties the business's queue and reads it back. "off" only when every channel was read and showed nothing, and no
 * create whose time has not passed is still unproven. The ledger follows what was read back, never a delete's answer.
 */
async function sweep(env: Env, business: string, s: Switch, now: number, f: Fetch): Promise<Switch> {
  let queuedLeft = 0;
  const sending: string[] = [];
  const whys: string[] = [];
  /** Unproven rows whose post was seen in the queue, so one video is never counted twice. */
  const seen = new Set<string>();
  let unread = false;
  const rows = (await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE business = ? AND state IN ('scheduled', 'reserved', 'unknown')`).bind(business).all<Row>()).results;
  const holds = new Set(rows.map((x) => x.account));
  for (const a of accounts().filter((x) => x.business === business && x.bufferAccount && (x.state === "live" || holds.has(x.code)))) {
    const channel = await channelFor(env, a, f);
    if ("why" in channel) { unread = true; whys.push(channel.why); continue; }
    const list = () => listPosts(f, channel.key, channel.org, channel.id, [...QUEUED, "sending"]);
    const before = await list();
    if (!before.ok) { unread = true; whys.push(before.why); continue; }
    const queued = before.value.filter((x) => QUEUED.includes(x.status));
    for (const p of queued) {
      const gone = await deletePost(f, channel.key, p.id);
      if (!gone.ok) whys.push(gone.why);
    }
    const after = await list();
    if (!after.ok) { unread = true; whys.push(after.why); continue; }
    const there = new Set(after.value.map((x) => x.id));
    for (const p of queued.filter((x) => !there.has(x.id) && !(Date.parse(x.dueAt ?? "") <= now))) {
      const row = rows.find((x) => x.buffer_id === p.id) ?? rows.find((x) => x.account === a.code && unproven(x) && postOf(x, [p], false));
      if (!row) continue;
      row.state = "deleted";
      await env.DB.prepare(`UPDATE tiktok_loads SET state = 'deleted', buffer_id = ?, note = 'switched off', updated_at = ? WHERE id = ?`).bind(p.id, now, row.id).run();
    }
    const still = after.value.filter((x) => QUEUED.includes(x.status));
    queuedLeft += still.length;
    for (const row of rows) if (row.account === a.code && unproven(row) && postOf(row, still, false)) seen.add(row.id);
    sending.push(...after.value.filter((x) => x.status === "sending").map((x) => `${a.code}: ${x.text.split("\n")[0]!.slice(0, 80)}`));
  }
  const open = (await env.DB.prepare(`SELECT id FROM tiktok_loads WHERE business = ? AND ${UNPROVEN} AND due_at > ?`).bind(business, now - PROVE_OFF_MS).all<{ id: string }>()).results;
  const left = queuedLeft + open.filter((x) => !seen.has(x.id)).length;
  const state: Switch["state"] = unread ? "could_not_check" : left || sending.length ? "turning_off" : "off";
  const next: Switch = { ...s, state, checkedAt: now, left, sending, why: whys[0] ?? null, says: says(state, left) };
  // An unproven create rings as its own card (resolve); a business Boss never loaded for has nothing to ring about.
  const stuck = queuedLeft > 0 || sending.length > 0 || (unread && holds.size > 0);
  if (stuck && !next.alerted && now - next.since >= PROVE_OFF_MS) {
    await raiseAlertCard(env, { kind: "tiktok-queue", key: `tiktok-queue:${business}:${next.since}`, subject: `TikTok for ${business} is not proven off` }, now);
    next.alerted = true;
  }
  // A switch flipped while this ran keeps its newer row.
  if ((await readSwitch(env.DB, business))?.since === s.since) await writeSwitch(env.DB, business, next);
  return next;
}

// ---------------------------------------------------------------- the tick and her two marks

/** Runs on the Worker's five-minute tick: finishes switches not proven off, and looks again for unproven creates. */
export async function tiktokTick(env: Env, now = Date.now(), f: Fetch = live): Promise<void> {
  // Noelle off, or Boss OS stopped, turns every business off and empties its queue. A switch that could not be
  // read stops loading but deletes nothing: emptying a queue on one failed read cannot be undone.
  const stop = await noelleStop(env);
  const stopped = stop !== "" && stop !== "NOELLE_SWITCH_UNREAD";
  for (const business of businesses()) {
    try {
      const s = await readSwitch(env.DB, business);
      if (s?.want === "on" && stopped) await turnOff(env, business, now, f);
      else if (s?.want === "off" && s.state !== "off") await sweep(env, business, s, now, f);
    } catch (err) {
      console.error(`tiktok switch for ${business} not checked`, err instanceof Error ? err.message : err);
    }
  }
  const lost = (await env.DB.prepare(`SELECT * FROM tiktok_loads WHERE ${UNPROVEN} AND updated_at <= ? AND due_at > ?`).bind(now - IN_FLIGHT_MS, now - LOOK_MS).all<Row>()).results;
  for (const row of lost) {
    try {
      const a = accounts().find((x) => x.code === row.account);
      await resolve(env, row, a ? await channelFor(env, a, f) : { why: `${row.account} is not on the account map` }, f, now);
    } catch (err) {
      console.error(`tiktok row ${row.id} not looked for`, err instanceof Error ? err.message : err);
    }
  }
}

/** The once-only mark, set by the loader script after its email was accepted. */
export const markBrowseAsked = async (env: Env, code: string, now = Date.now()) => {
  if (!accounts().some((a) => a.code === code)) return false;
  await setSetting(env.DB, `tiktok_browse_mail:${code}`, String(now));
  return true;
};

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
