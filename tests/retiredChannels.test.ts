/**
 * A RETIRED CHANNEL IS RETIRED EVERYWHERE (11 Dec 2026). Blogger was retired for KeepMyProof on 10 Dec (Social Map
 * status "dead"), but the Scorecard still counted posts on two blogs (a floor one blog could never meet) and the
 * Schedule still named it, so the next day was red. The Social Map is the one place a channel's status lives: a
 * Scorecard or Schedule row that names a business's dead channel fails here, unless the row says it was retired.
 * A dead entry that shares its platform with a live entry of the same business (an old YouTube handle) is skipped.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "shared", "boss");
const read = (p: string) => JSON.parse(readFileSync(path.join(root, p), "utf8"));
type Row = { business?: string; platform?: string; status?: string };
const base = (p = "") => p.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();

export function retiredMentions(social: { rows: Row[] }, rows: unknown[]): string[] {
  const out: string[] = [];
  for (const dead of social.rows.filter((r) => r.status === "dead" && r.business && r.platform)) {
    const plat = base(dead.platform), biz = String(dead.business).toLowerCase();
    if (social.rows.some((r) => r !== dead && r.business === dead.business && r.status !== "dead" && base(r.platform) === plat)) continue;
    const names = [biz, biz.replace(/-/g, ""), biz.replace(/-/g, " ")];
    for (const row of rows) {
      const text = JSON.stringify(row).toLowerCase();
      if (names.some((n) => text.includes(n)) && text.includes(plat) && !/retired/.test(text))
        out.push(`${(row as { id?: string }).id || "a row"} names ${dead.platform} for ${dead.business}, which the Social Map marks dead`);
    }
  }
  return out;
}

describe("retired channels", () => {
  const social = read("socialMap/manifest.json");
  const rows = [...read("scorecard/manifest.json").rows, ...read("schedule/manifest.json").rows];
  it("no Scorecard or Schedule row names a dead channel as if it still ran", () => {
    expect(retiredMentions(social, rows)).toEqual([]);
  });
  it("negative proof: the pre-fix Scorecard row (two blogs, Blogger named) is caught", () => {
    const old = { id: "keepmyproof-syndication", initiative: "KeepMyProof guides on Blogger and WordPress.com" };
    expect(retiredMentions(social, [old])).toHaveLength(1);
    expect(retiredMentions(social, [{ ...old, initiative: "KeepMyProof guides on WordPress.com (Blogger retired 10 Dec 2026)" }])).toEqual([]);
  });
});
