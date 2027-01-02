export interface CloudflareCents { usedCents: number; projectedCents: number }
export interface CloudflarePriced { byProduct: Record<string, CloudflareCents>; unread: string[] }
export interface CloudflareMonth extends CloudflareCents { byProduct: Record<string, CloudflareCents>; unread: string[]; why?: string[] }
export type CloudflareRows = Record<string, any[] | null>;
export interface CloudflareAccountKeys { id?: string; token?: string; aiSearchToken?: string }

export const NEVER_READ: string;
export function readCloudflareAccount(accountId: string | undefined, token: string | undefined, cycle: CloudflareBillCycle, fetchImpl?: typeof fetch): Promise<{ rows: CloudflareRows; why: Record<string, string> }>;
export function priceCloudflareAccount(rows: CloudflareRows, cycle: CloudflareBillCycle, opts?: { aiSearchRate?: number | null }): CloudflarePriced;
export function addCloudflareAccounts(priced: Record<string, CloudflarePriced>): CloudflareMonth;
export function readCloudflareMonth(accounts: Record<string, CloudflareAccountKeys>, cycle: CloudflareBillCycle, fetchImpl?: typeof fetch): Promise<CloudflareMonth & { why: string[]; raw: Record<string, CloudflareRows> }>;

import type { CloudflareBillCycle } from "../../../src/shared/models/ledger.mjs";
