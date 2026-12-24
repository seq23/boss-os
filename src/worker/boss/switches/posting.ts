/**
 * THE PUBLIC READ A SENDER MAKES (24 Dec 2026): `GET /api/public/posting/<name>`, no sign-in.
 *
 * It answers only yes or no and the held days, for a fixed list of names (shared/boss/switches/posting.mjs).
 * Nothing a caller sends is stored. A database that cannot be read answers 500, which every sender reads as
 * "hold": there is no default of "post".
 *
 * Docs: https://developers.cloudflare.com/d1/worker-api/
 */
import { nextWindows, postingAnswer, POSTERS, readWindows } from "../../../shared/boss/switches/posting.mjs";
import { getSetting, setSetting } from "../lib/settings";
import { asked } from "./stopRead";

/** The settings row holding the stop windows, per class. */
export const WINDOWS_KEY = "posting_held";
export const POSTING_PREFIX = "/api/public/posting/";

/** Bring the stored windows up to what she has asked. Writes only when something changed. */
export async function syncHeld(db: D1Database, now: number) {
  const want = await asked(db);
  const raw = await getSetting(db, WINDOWS_KEY);
  const windows = nextWindows(readWindows(raw), want, now);
  const next = JSON.stringify(windows);
  if (next !== (raw ?? "{}")) await setSetting(db, WINDOWS_KEY, next);
  return { want, windows };
}

const answer = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handlePosting(db: D1Database, pathname: string, now = Date.now()): Promise<Response> {
  const name = pathname.slice(POSTING_PREFIX.length);
  if (!Object.hasOwn(POSTERS, name)) return answer({ error: "not_found" }, 404);
  try {
    const { want, windows } = await syncHeld(db, now);
    return answer(postingAnswer(name, want, windows), 200);
  } catch (err) {
    console.error(`posting_switch_unreadable: ${name}: ${err instanceof Error ? err.message : String(err)}`);
    return answer({ error: "unreadable" }, 500);
  }
}
