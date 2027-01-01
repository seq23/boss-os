#!/usr/bin/env node
/**
 * LOADS A ONE-OFF CAMPAIGN'S APPROVED LIST, once (catalog.ts `OneOff`). The CSV is private and stays
 * on her Mac: its rows go to Boss OS behind the passcode and only counts are printed.
 *
 *   npm run vault:run -- node scripts/ops/outreach-load.mjs <list.csv> <business_key>
 *
 * The CSV needs `email` and `organisation` columns; `group` and `page URL` are kept when present.
 * Loading sends nothing. Running it again adds only rows that are not there yet.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseCsv } from "./lp-prospects.mjs";

export function listRows(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error("NAMED STOP [LIST_EMPTY] the file has no rows.");
  if (!("email" in rows[0]) || !("organisation" in rows[0])) throw new Error("NAMED STOP [LIST_COLUMNS] the file needs email and organisation columns.");
  return rows.map((r) => ({ email: r.email, organisation: r.organisation, group: r.group ?? "", url: r["page URL"] ?? "" }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, key] = process.argv.slice(2);
  if (!file || !key) {
    console.error("NAMED STOP [USAGE] outreach-load.mjs <list.csv> <business_key>");
    process.exit(2);
  }
  try {
    const rows = listRows(readFileSync(file, "utf8"));
    const { bossApi } = await import("./lib/duty-kit.mjs");
    const api = await bossApi();
    console.log(JSON.stringify(await api.post(`/outreach/business/${encodeURIComponent(key)}/list`, { rows })));
  } catch (e) {
    console.error(String(e?.message ?? e));
    process.exit(1);
  }
}
