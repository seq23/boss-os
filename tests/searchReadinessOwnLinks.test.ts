import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applies, CHECKS } from "../src/shared/boss/searchReadiness/audit.mjs";

// g1 and the repair prompt, after the 23 Dec 2026 ruling: links between our own sites carry nofollow.
const own = "guides-one.example";
const sister = "guides-two.example";
const run = (anchor: string) => (CHECKS as any).links_followed({
  host: own,
  portfolio: [own, sister],
  pages: [{ url: `https://${own}/a/`, status: 200, html: `<html><body>${anchor}</body></html>`, headers: {}, fromSitemap: true }],
});
const link = (url: string, rel?: string) => `<a href="${url}"${rel ? ` rel="${rel}"` : ""}>read this</a>`;

describe("g1: links between our own sites", () => {
  it("passes nofollow on a link to another of our domains", () => {
    expect(run(link(`https://${sister}/x/`, "nofollow noopener")).status).toBe("pass");
  });

  it("passes the same link with no rel at all", () => {
    expect(run(link(`https://${sister}/x/`)).status).toBe("pass");
  });

  it.each(["sponsored", "ugc", "sponsored nofollow"])("still fails rel=%s on a link to another of our domains", (rel) => {
    const r = run(link(`https://${sister}/x/`, rel));
    expect(r.status).toBe("fail");
    expect(r.detail).toContain(sister);
  });

  it("still does not judge same-site links or links to outside sites", () => {
    expect(run(link(`https://${own}/b/`, "sponsored") + link("https://outside.example/y/", "nofollow ugc")).status).toBe("pass");
  });

  it("tells the repairer never to strip nofollow from these links", () => {
    const prompt = readFileSync("scripts/ops/ahrefs-audit-fix-prompt.md", "utf8");
    expect(prompt).toContain("Never strip nofollow from a link between our own sites");
    const checklist = JSON.parse(readFileSync("src/shared/boss/searchReadiness/checklist.json", "utf8"));
    const g1 = JSON.stringify(checklist).match(/"id":"g1".*?"applies_to"/)![0];
    expect(g1).toContain("leave it in place");
  });

  // 25 Dec 2026: the three publications link our own sites with normal links.
  it("tells the repairer never to add nofollow on the three publications", () => {
    const prompt = readFileSync("scripts/ops/ahrefs-audit-fix-prompt.md", "utf8");
    const rule = prompt.split("\n\n").find((p) => p.includes("The three publications link our own sites with normal links"))!;
    for (const d of ["founderoperatorlibrary.com", "memphisvendorlibrary.com", "professionalresourcelibrary.com"]) expect(rule).toContain(d);
    expect(rule).toContain("Never add one there");
  });
});

describe("g4: the ownership line, after the 25 Dec 2026 ruling", () => {
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  const g4 = read("src/shared/boss/searchReadiness/checklist.json").items.find((i: any) => i.id === "g4");
  const sites = read("src/shared/boss/searchReadiness/sites.json").grid_repos;

  it("never asks the three publications for it", () => {
    const publications = sites.filter((s: any) => s.repo === "authority-backlink-network");
    expect(publications).toHaveLength(3);
    for (const s of publications) expect(applies(g4, s), s.domain).toBe(false);
  });

  it("still asks a companion site", () => {
    expect(applies(g4, { kind: "guide", roles: ["companion"] })).toBe(true);
  });
});
