/**
 * THE PLAYBOOK CHECK (`npm run growth:check`, Noelle phase 1, 4 Dec 2026). CI has no brain access (a public
 * repo, no secrets), so this runs the check on TEST COPIES built from the real business map: every business
 * and unit the map marks `playbook` gets an invented entry. The real brains are checked on her Mac after
 * each hourly brains pull. Each behaviour is proven negatively: a missing playbook, a missing field, a
 * playbook that contradicts the map, an account the Social Map lacks, and an unread brain all fail.
 */
import { describe, expect, it } from "vitest";
import { checkPlaybooks, APP_KEYS, NO_BACKLINKS, SEARCH_ONLY_EXEMPT, isFriendsOrClient } from "../scripts/ops/growth-check.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { growthHomes, PLAYBOOK_FIELDS } from "../src/shared/boss/growth/roster.mjs";
import SOCIAL from "../src/shared/boss/socialMap/manifest.json" with { type: "json" };

/** Every test entry lists backlinks (her 5 Dec 2026 ruling); an app adds a short-video channel (rule a). */
const DEFAULT_CHANNELS = "search-pages [guide] · backlinks [guide]";
const APP_CHANNELS = `${DEFAULT_CHANNELS} · youtube-howweknow [short]`;
const entry = (label: string, key: string, { channels = DEFAULT_CHANNELS, paused = "no" } = {}) => [
  `### ${label}`, `- key: ${key}`, `- strategy: TEST strategy`, `- customer: TEST customer`, `- offer: TEST offer`, `- channels: ${channels}`,
  `- current bet: TEST bet`, `- good looks like: TEST good`, `- kill rule: TEST kill`, `- limits: R-AI-02`, `- season: none dated`,
  `- learned: newest first`, `- sequoia's notes: none yet`, `- languages: en`, `- paused: ${paused}`, "",
].join("\n");

/** Test copies of every growth brain, from the real map: one entry per playbook unit, one per playbook business. */
function testBrains(map: any = BUSINESS_MAP) {
  const out: Record<string, string[]> = {};
  for (const slug of growthHomes(map).keys()) out[slug] = [];
  for (const b of map.businesses) {
    if (b.playbook && !(b.units ?? []).some((u: any) => u.playbook && (u.brain ?? b.brain) === b.brain)) out[b.brain]!.push(entry(b.label, b.key, b.status === "live" ? {} : { paused: `TEST ${b.status}` }));
    for (const u of b.units ?? []) if (u.playbook) out[u.brain ?? b.brain]!.push(entry(u.label, u.key, { ...(APP_KEYS.includes(u.key) ? { channels: APP_CHANNELS } : {}), ...(u.status === "live" ? {} : { paused: `TEST ${u.status}` }) }));
  }
  return Object.fromEntries(Object.entries(out).map(([slug, es]) => [slug, `# ${slug}\n\n## Company\nTEST\n\n## Growth\n${es.join("\n")}\n## Settled decisions\n- none\n`]));
}
const reader = (brains: Record<string, string | null>) => (slug: string) => brains[slug] ?? null;

describe("growth:check on test copies of every growth brain", () => {
  it("passes when every business and unit on the map has a full playbook that agrees with the map", () => {
    const r = checkPlaybooks(reader(testBrains()));
    expect(r.lines).toEqual([]);
    expect(r.verdict).toBe("PASS");
    expect(r.read).toBe(growthHomes().size);
    expect(r.entries).toBeGreaterThanOrEqual(15);
    // Her 5 Dec 2026 channel rulings read every playbook (never pass on nothing read).
    expect(r.channelRulesHeld).toBe(r.entries);
  });

  it("a unit on the map with no playbook fails by name", () => {
    const b = testBrains();
    b.keepmyproof = b.keepmyproof!.replace(/### KeepMyProof[\s\S]*?- paused: no\n/, "");
    const r = checkPlaybooks(reader(b));
    expect(r.verdict).toBe("FAIL");
    expect(r.lines.join("\n")).toMatch(/KeepMyProof: no playbook \(no "- key: keepmyproof" entry in the keepmyproof brain/);
  });

  it("a playbook in another brain than the map says fails", () => {
    const b = testBrains();
    const kdp = /### KDP books[\s\S]*?- paused: [^\n]*\n/.exec(b.spry!)![0];
    b.spry = b.spry!.replace(kdp, ""); b.friends = b.friends!.replace("## Settled", `${kdp}\n## Settled`);
    expect(checkPlaybooks(reader(b)).lines).toContain("FAIL KDP books: its playbook is in the friends brain; the map says spry");
  });

  it("each of the 10 fields missing is a named fail", () => {
    for (const f of PLAYBOOK_FIELDS) {
      const b = testBrains();
      b.wkys = b.wkys!.replace(new RegExp(`^- ${f}:.*\\n`, "m"), "");
      const r = checkPlaybooks(reader(b));
      expect(r.verdict).toBe("FAIL");
      expect(r.lines).toContain(`FAIL wkys: We Keep You Spry: no ${f}`);
    }
  });

  it("a playbook that contradicts the map fails: \"paused: no\" for a parked unit, paused for a live one", () => {
    const parked = BUSINESS_MAP.businesses.flatMap((b: any) => b.units ?? []).find((u: any) => u.playbook && u.status !== "live");
    expect(parked).toBeTruthy();
    const b = testBrains();
    b.spry = b.spry!.replace(`- key: ${parked.key}\n`, `- key: ${parked.key}\n`).replace(new RegExp(`(- key: ${parked.key}\\n[\\s\\S]*?- paused: )TEST \\w+`), "$1no");
    expect(checkPlaybooks(reader(b)).lines).toContain(`FAIL ${parked.label}: the map says ${parked.status}, its playbook says "paused: no"`);
    const c = testBrains();
    c.keepmyproof = c.keepmyproof!.replace("- paused: no", "- paused: until she says");
    expect(checkPlaybooks(reader(c)).lines).toContain('FAIL KeepMyProof: the map says live, its playbook says paused ("until she says")');
  });

  it("an account channel needs its Social Map row for that business", () => {
    const b = testBrains();
    b.spry = b.spry!.replace(/(- key: local-girl-23\n[\s\S]*?- channels: )search-pages \[guide\] · backlinks \[guide\]/, "$1youtube [comparison-video]");
    const withRow = { ...SOCIAL, rows: [...SOCIAL.rows, { id: "lg23-youtube", business: "local-girl-23", platform: "YouTube" }] };
    expect(checkPlaybooks(reader(b), BUSINESS_MAP, withRow).lines).toEqual([]);
    const noRow = { ...SOCIAL, rows: SOCIAL.rows.filter((r: any) => r.business !== "local-girl-23") };
    expect(checkPlaybooks(reader(b), BUSINESS_MAP, noRow).lines).toEqual(["FAIL @Local_girl_23 (YouTube comparison channel): its playbook lists youtube, and the Social Map has no YouTube row for local-girl-23"]);
    // Not an account (search pages, store, KDP) needs no row. WKYS Threads from her own account is no longer an exception (5 Dec 2026).
    const t = testBrains();
    t.wkys = t.wkys!.replace(`- channels: ${DEFAULT_CHANNELS}`, `- channels: ${DEFAULT_CHANNELS} · threads [reply]`);
    expect(checkPlaybooks(reader(t)).lines).toEqual(["FAIL We Keep You Spry: its playbook lists threads, and the Social Map has no Threads row for we-keep-you-spry"]);
    t.wkys = t.wkys!.replace("threads [reply]", "instagram [post]");
    expect(checkPlaybooks(reader(t)).lines).toEqual(["FAIL We Keep You Spry: its playbook lists instagram, and the Social Map has no Instagram row for we-keep-you-spry"]);
  });

  it("a channel on the coder-girl persona's account needs the persona's row, never the business's own (5 Dec 2026 social plan)", () => {
    const persona = (ch: string) => `${ch} (support: the coder-girl persona's ${ch}, 5 Dec social plan)`;
    // The real Social Map carries the persona's TikTok (today's Dream Wedding TikTok, moved) and planned Instagram, Threads and X.
    const b = testBrains();
    b.wkys = setChannels(b.wkys!, "we-keep-you-spry", `${DEFAULT_CHANNELS} · ${persona("threads [post, reply]")} · ${persona("x [post, reply]")}`);
    b.keepmyproof = setChannels(b.keepmyproof!, "keepmyproof", `${APP_CHANNELS} · ${persona("tiktok [screen-video]")} · ${persona("instagram [carousel]")}`);
    expect(checkPlaybooks(reader(b)).lines).toEqual([]);
    // A quiet old app account does not satisfy a channel the plan moved to the persona.
    const p = testBrains();
    p["peace-be-still"] = setChannels(p["peace-be-still"]!, "peace-be-still", `${APP_CHANNELS} · ${persona("instagram [reel]")}`);
    const noPersonaIg = { ...SOCIAL, rows: SOCIAL.rows.filter((r: any) => !(r.business === "coder-girl" && r.platform === "Instagram")) };
    expect(noPersonaIg.rows.some((r: any) => r.business === "peace-be-still" && r.platform === "Instagram")).toBe(true);
    expect(checkPlaybooks(reader(p), BUSINESS_MAP, noPersonaIg).lines).toEqual(["FAIL Peace Be Still: its playbook lists instagram on the coder-girl persona's account, and the Social Map has no Instagram row for coder-girl"]);
    // The same channel without the persona note is the business's own account, and its own row counts.
    p["peace-be-still"] = p["peace-be-still"]!.replace(persona("instagram [reel]"), "instagram [reel]");
    expect(checkPlaybooks(reader(p), BUSINESS_MAP, noPersonaIg).lines).toEqual([]);
  });

  it("the Social Map's persona group: TikTok is the moved Dream Wedding row, Instagram, Threads and X are planned with no URL or handle", () => {
    const rows = SOCIAL.rows.filter((r: any) => r.business === "coder-girl");
    expect(SOCIAL.businesses.some((b: any) => b.key === "coder-girl")).toBe(true);
    expect(rows.map((r: any) => r.platform).sort()).toEqual(["Instagram", "Threads", "TikTok", "X"]);
    expect(rows.find((r: any) => r.platform === "TikTok")!.id).toBe("dw-tiktok");
    expect(rows.find((r: any) => r.platform === "TikTok")!.status).toBe("paused"); // social posting is off while Noelle is off (her 23 Dec 2026)
    for (const r of rows.filter((r: any) => r.platform !== "TikTok")) expect([r.status, r.url, r.handle], r.id).toEqual(["planned", null, null]);
    // The old app accounts keep their rows (paused, not removed, until she turns posting back on).
    for (const id of ["pbs-instagram", "ap-instagram", "dw-instagram"]) expect(SOCIAL.rows.some((r: any) => r.id === id), id).toBe(true);
  });

  it("an unread brain, or a map with no playbook, is UNREAD, never PASS", () => {
    const b: Record<string, string | null> = testBrains();
    b.spry = null;
    const r = checkPlaybooks(reader(b));
    expect(r.verdict).toBe("UNREAD");
    expect(r.lines[0]).toMatch(/GROWTH_BRAINS_UNREAD.*spry/);
    expect(checkPlaybooks(reader(testBrains()), { businesses: [] }).verdict).toBe("UNREAD");
    expect(checkPlaybooks(() => { throw new Error("disk"); }).verdict).toBe("UNREAD");
  });

  it("a brain with no Growth section, or a private mark in it, fails by name", () => {
    const b = testBrains();
    b.approvalprep = "# approvalprep\n\n## Company\nTEST\n";
    expect(checkPlaybooks(reader(b)).lines).toContain("FAIL approvalprep: the brain has no Growth section");
    const c = testBrains();
    c.approvalprep = c.approvalprep!.replace("- strategy: TEST strategy", "- strategy: TEST <!-- confidential -->x<!-- /confidential -->");
    expect(checkPlaybooks(reader(c)).lines.join("\n")).toMatch(/approvalprep: NAMED STOP \[PRIVATE_IN_GROWTH\]/);
  });
});

/** The entry `key` in a test brain, with its channels line set to `channels`. */
const setChannels = (md: string, key: string, channels: string) =>
  md.replace(new RegExp(`(- key: ${key}\\n[\\s\\S]*?- channels: )[^\\n]*`), `$1${channels}`);
const RULED = "her 5 Dec 2026 ruling";

describe("growth:check holds her 5 Dec 2026 channel rulings", () => {
  it("the app keys and exceptions are real playbook keys on the map (never guessed)", () => {
    const units = BUSINESS_MAP.businesses.flatMap((b: any) => b.units ?? []);
    for (const k of APP_KEYS) expect(units.find((u: any) => u.key === k)?.playbook, k).toBe(true);
    for (const k of Object.keys(NO_BACKLINKS).filter((k) => k !== "creator-studios")) {
      expect(BUSINESS_MAP.businesses.some((b: any) => b.key === k) || units.some((u: any) => u.key === k), k).toBe(true);
    }
    expect(BUSINESS_MAP.businesses.some((b: any) => b.key === Object.keys(SEARCH_ONLY_EXEMPT)[0])).toBe(true);
  });

  it("(a) an app with no short-video channel fails by name; a reel on tiktok, instagram or facebook-page, or a youtube-* short, passes", () => {
    for (const app of APP_KEYS) {
      const label = BUSINESS_MAP.businesses.flatMap((b: any) => b.units ?? []).find((u: any) => u.key === app)!.label;
      const b = testBrains();
      b[app] = setChannels(b[app]!, app, "search-pages [guide] · backlinks [guide] · youtube-howweknow [long-video] · email-list [signup-offer]");
      expect(checkPlaybooks(reader(b)).lines, app).toEqual([`FAIL ${label}: lists no short-video channel (tiktok, instagram or facebook-page [reel], or youtube-* [short]); ${RULED}: every consumer app gets the viral video channels`]);
    }
    const social = { ...SOCIAL, rows: [...SOCIAL.rows, ...["TikTok", "Instagram", "Facebook Page", "YouTube"].map((platform) => ({ id: `t-${platform}`, business: "peace-be-still", platform }))] };
    // A reel-less TikTok or Instagram is no short video (carousels and screen videos only).
    const pbs = testBrains();
    pbs["peace-be-still"] = setChannels(pbs["peace-be-still"]!, "peace-be-still", "backlinks [guide] · tiktok [carousel, screen-video] · instagram [carousel]");
    expect(checkPlaybooks(reader(pbs), BUSINESS_MAP, social).lines).toEqual([`FAIL Peace Be Still: lists no short-video channel (tiktok, instagram or facebook-page [reel], or youtube-* [short]); ${RULED}: every consumer app gets the viral video channels`]);
    for (const ok of ["tiktok [reel]", "instagram [picture-post, reel]", "facebook-page [reel]", "youtube-whisper [short]", "youtube [short]"]) {
      const b = testBrains();
      b["peace-be-still"] = setChannels(b["peace-be-still"]!, "peace-be-still", `backlinks [guide] · ${ok}`);
      expect(checkPlaybooks(reader(b), BUSINESS_MAP, social).lines, ok).toEqual([]);
    }
    // A business that is not an app needs no short video (WKYS lists search and backlinks only in the passing set).
    expect(checkPlaybooks(reader(testBrains())).verdict).toBe("PASS");
  });

  it("(b) a live growth business with no backlinks fails by name; the named exceptions and a paused entry do not", () => {
    const b = testBrains();
    b["porch-and-party"] = setChannels(b["porch-and-party"]!, "porch-and-party", "search-pages [guide]");
    const pnp = BUSINESS_MAP.businesses.find((x: any) => x.key === "porch-and-party")!.label;
    expect(checkPlaybooks(reader(b)).lines).toEqual([`FAIL ${pnp}: lists no backlinks channel; ${RULED}: every growth business gets backlinks where possible, except Time-2-Read`]);
    const c = testBrains();
    c["time-2-read"] = setChannels(c["time-2-read"]!, "time-2-read", "partner-outreach [email] · email-list [welcome]");
    c.spry = setChannels(setChannels(c.spry!, "kdp", "kdp [book]"), "how-we-know", "youtube [long-video]");
    expect(checkPlaybooks(reader(c)).lines).toEqual([]);
    // How We Know is paused on the map; a paused entry with nothing running is not held to backlinks even off the list.
    expect(NO_BACKLINKS["how-we-know"]).toBeTruthy();
  });

  it("(b) a paused entry off the exceptions list does not fail; the same entry live does", () => {
    const b = testBrains();
    b.friends = b.friends!.replace("## Settled", `${entry("Top Barz and Shirley Brown / WHA", "topbarz", { channels: "search-pages [guide]", paused: "nothing runs (her rules)" })}\n## Settled`);
    expect(checkPlaybooks(reader(b)).lines).toEqual([]);
    b.friends = b.friends!.replace("- paused: nothing runs (her rules)", "- paused: no");
    expect(checkPlaybooks(reader(b)).lines).toEqual([`FAIL Top Barz and Shirley Brown / WHA: lists no backlinks channel; ${RULED}: every growth business gets backlinks where possible, except Time-2-Read`]);
  });

  it("(c) a friends or client business listing any channel but search-pages and backlinks fails, naming the channel", () => {
    const b = testBrains();
    b.friends = b.friends!.replace("## Settled", `${entry("Horse Legal Guide", "horse", { channels: "search-pages [guide] · backlinks [guide] · instagram [reel] · email-list [signup-offer]" })}\n## Settled`);
    const social = { ...SOCIAL, rows: [...SOCIAL.rows, { id: "t-horse-ig", business: "horse", platform: "Instagram" }] };
    const tail = `; ${RULED}: friends' and client sites get search (search-pages, backlinks) only, Porch & Party is the one that is different`;
    expect(checkPlaybooks(reader(b), BUSINESS_MAP, social).lines).toEqual([`FAIL Horse Legal Guide: lists instagram${tail}`, `FAIL Horse Legal Guide: lists email-list${tail}`]);
    // A paused friends entry is held too (unpausing must not bring in a channel she ruled out).
    const p = testBrains();
    p.friends = p.friends!.replace("## Settled", `${entry("Top Barz and Shirley Brown / WHA", "topbarz", { channels: "search-pages [guide] · backlinks [guide] · tiktok [reel]", paused: "nothing runs" })}\n## Settled`);
    expect(checkPlaybooks(reader(p)).lines).toEqual([`FAIL Top Barz and Shirley Brown / WHA: lists tiktok${tail}`]);
    // WPP-llm: the map names it among the friends aliases though its playbook lives in the west-peek brain.
    const w = testBrains();
    w["west-peek"] = w["west-peek"]!.replace("## Settled", `${entry("WPP-llm", "wpp-llm", { channels: "search-pages [guide] · backlinks [guide] · linkedin [text-post]" })}\n## Settled`);
    const wSocial = { ...SOCIAL, rows: [...SOCIAL.rows, { id: "t-wpp-li", business: "wpp-llm", platform: "LinkedIn" }] };
    expect(checkPlaybooks(reader(w), BUSINESS_MAP, wSocial).lines).toEqual([`FAIL WPP-llm: lists linkedin${tail}`]);
  });

  it("(c) passes: search-pages and backlinks only, creator studios' \"none\", paused Top Barz as written, and Porch & Party's full set", () => {
    const b = testBrains();
    b.friends = b.friends!.replace("## Settled", [
      entry("Hicks Consulting", "hicks"),
      entry("Creator studios", "creator-studios", { channels: "none: each creator posts their own", paused: "runs its creators' own posting; Noelle reads the weekly recaps only" }),
      entry("Top Barz and Shirley Brown / WHA", "topbarz", { channels: "search-pages [guide] (the Top Barz Instagram is theirs to post, not ours) · backlinks [guide]", paused: "nothing runs (her rules: no search work; Top Barz's Instagram is by hand)" }),
      "## Settled"].join("\n"));
    b["porch-and-party"] = setChannels(b["porch-and-party"]!, "porch-and-party", "google-business-profile [weekly christmas post] · search-pages [guide] · facebook-groups (by hand) · backlinks [guide]");
    expect(checkPlaybooks(reader(b)).lines).toEqual([]);
    expect(SEARCH_ONLY_EXEMPT["porch-and-party"]).toMatch(/only one that is different/);
    // Porch & Party stays exempt even were its playbook read as a friends entry; a friends entry is not.
    expect(isFriendsOrClient({ key: "porch-and-party", label: "Porch & Party", home: "friends", tier: "search" })).toBe(false);
    expect(isFriendsOrClient({ key: "detox-denver", label: "Detox Denver", home: "friends", tier: "search" })).toBe(true);
  });

  it("a channel part that does not read fails by name, so no rule passes on a channel it never saw", () => {
    const b = testBrains();
    b.friends = b.friends!.replace("## Settled", `${entry("Horse Legal Guide", "horse", { channels: "search-pages [guide] · backlinks [guide] · Instagram reels!!" })}\n## Settled`);
    expect(checkPlaybooks(reader(b)).lines).toEqual(['FAIL Horse Legal Guide: the channel "Instagram reels!!" does not read (write "name [format, format] (note)"), so no channel rule can check it']);
  });

  it("Glory By Us is no growth business: a map and brains without it pass, and no rule names it", () => {
    const r = checkPlaybooks(reader(testBrains()));
    expect(r.verdict).toBe("PASS");
    // The map names Glory By Us only in friends' growthScope (backlinks only, read by channelInit): never as a business,
    // unit or alias, so nothing requires it to have a playbook.
    expect(JSON.stringify({ ...BUSINESS_MAP, businesses: BUSINESS_MAP.businesses.map(({ growthScope: _g, ...b }: { growthScope?: unknown }) => b) })).not.toMatch(/glory/i);
    expect(Object.keys(BUSINESS_MAP.businesses.find((b: { key: string }) => b.key === "friends").growthScope)).toContain("glory-by-us");
    expect([...APP_KEYS, ...Object.keys(NO_BACKLINKS), ...Object.keys(SEARCH_ONLY_EXEMPT)].join(" ")).not.toMatch(/glory/i);
  });
});
