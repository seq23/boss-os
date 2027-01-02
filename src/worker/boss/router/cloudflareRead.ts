/**
 * THE MONTH'S CLOUDFLARE CHARGES, READ BY THE WORKER (2 Jan 2027). The stored total came only from her Mac's daily
 * risk-watch run, so optional Cloudflare work, the agent container too, stopped 48 hours after her Mac did.
 *
 * Same read and same sums as risk-watch (scripts/ops/lib/cloudflare-month.mjs, one copy), stored through the same
 * door (putCloudflareMonth): a month that is not read whole stores nothing unless what was read is already at the
 * cap, so the total goes stale and that work stops. Nothing unread is ever $0.
 *
 * One difference from her Mac: the Worker holds no AI Search token, so AI Search's month end is projected from the
 * days so far, a site paused since included. That can only read high.
 */
import { cloudflareCycle } from "../../../shared/models/ledger.mjs";
import { readCloudflareMonth } from "../../../../scripts/ops/lib/cloudflare-month.mjs";
import { cloudflareMonth, putCloudflareMonth } from "./modelLedger";

/** A total this old is read again, well before it is too old to be believed (CLOUDFLARE_READING_FRESH_MS). */
export const CLOUDFLARE_REREAD_MS = 20 * 3_600_000;

export interface CloudflareReadEnv {
  DB: D1Database;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_ANALYTICS_READ_TOKEN?: string;
  CF2_ACCOUNT_ID?: string;
  CF2_WORKERS_AI_TOKEN?: string;
}

export type CloudflareRead =
  | { read: false; why: string }
  | { read: true; stored: boolean; usedCents: number; projectedCents: number; unread: string[]; why: string[] };

export async function readCloudflareSpend(env: CloudflareReadEnv, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<CloudflareRead> {
  const token = env.CLOUDFLARE_ANALYTICS_READ_TOKEN, id = env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !id) return { read: false, why: "CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_ANALYTICS_READ_TOKEN is not on the Worker" };
  const held = await cloudflareMonth(env.DB, now);
  if (held && now - held.readAt < CLOUDFLARE_REREAD_MS) return { read: false, why: "the month was read in the last 20 hours" };
  const month = await readCloudflareMonth({
    main: { id, token },
    cf2: { id: env.CF2_ACCOUNT_ID, token: env.CF2_WORKERS_AI_TOKEN },
  }, cloudflareCycle(now), fetchImpl);
  const { stored } = await putCloudflareMonth(env.DB, month, now);
  return { read: true, stored, usedCents: month.usedCents, projectedCents: month.projectedCents, unread: month.unread, why: month.why };
}
