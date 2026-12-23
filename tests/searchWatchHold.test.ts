import { describe, expect, it } from "vitest";
import { applyHold } from "../src/shared/boss/searchWatch/hold.mjs";
import { setPublishing } from "../src/worker/boss/routes/searchWatch";
import SITES from "../src/shared/boss/searchReadiness/sites.json";

const file = (extra: object = {}) => `${JSON.stringify({ site: "keepmyproof.com", mode: "normal", cap: { daily: 1 }, ...extra }, null, 2)}\n`;
const run = (text: string, action: string, date: string, domain = "keepmyproof.com") => applyHold(text, domain, { action, date });
const read = (r: { text?: string | null }) => JSON.parse(r.text!);

describe("the pause on a site's own switch", () => {
  it("pauses with the date, the reason and the way back, and touches nothing else", () => {
    const c = read(run(file(), "hold", "2026-12-22"));
    expect(c).toMatchObject({ mode: "off", cap: { daily: 1 }, search_watch_hold: { since: "2026-12-22", previous_mode: "normal" } });
    expect(c.mode_reason).toBe('Paused by Boss OS on 2026-12-22: search watch. To publish again, set "mode" to "normal" and delete "search_watch_hold".');
    expect(run(run(file(), "hold", "2026-12-22").text!, "hold", "2026-12-23")).toEqual({ done: true, why: "already paused", text: null });
  });
  it("never marks a site already off by hand, so never switches it on", () => {
    const off = file({ mode: "off" });
    expect(run(off, "hold", "2026-12-22")).toEqual({ done: false, why: "already switched off by hand" });
    for (const action of ["ease", "release", "undo"]) expect(run(off, action, "2027-03-01")).toEqual({ done: false, why: "not paused by Boss OS" });
  });
  it("comes back slowly: slow on recovery, the old mode only 14 days later", () => {
    const held = run(file(), "hold", "2026-12-22").text!;
    expect(run(held, "release", "2027-03-01")).toEqual({ done: false, why: "not eased yet" });
    const eased = run(held, "ease", "2027-01-10");
    expect(read(eased)).toMatchObject({ mode: "slow", search_watch_hold: { eased: "2027-01-10" } });
    expect(run(eased.text!, "release", "2027-01-23")).toEqual({ done: false, why: "still in the slow weeks" });
    expect(run(eased.text!, "release", "2027-01-24").text).toBe(file());
    // A second fall in the slow weeks pauses again and still remembers the first mode.
    expect(read(run(eased.text!, "hold", "2027-01-12"))).toMatchObject({ mode: "off", search_watch_hold: { since: "2026-12-22", previous_mode: "normal" } });
  });
  it("a mode a person changed while we held it stays as they set it", () => {
    const theirs = read(run(file(), "hold", "2026-12-22"));
    theirs.mode = "slow";
    const after = run(`${JSON.stringify(theirs, null, 2)}\n`, "ease", "2027-01-10");
    expect(after.why).toBe("changed by hand, left as it is");
    expect(read(after)).toEqual({ site: "keepmyproof.com", mode: "slow", cap: { daily: 1 } });
  });
  it("puts back a missing mode and an old reason, and the owner can undo in one step", () => {
    const bare = `${JSON.stringify({ site: "keepmyproof.com", mode_reason: "mine" }, null, 2)}\n`;
    expect(run(run(bare, "hold", "2026-12-22").text!, "undo", "2026-12-23").text).toBe(bare);
  });
  it("refuses a file for another site, unreadable settings and an unknown action", () => {
    expect(run(file(), "hold", "2026-12-22", "other.test")).toEqual({ done: false, why: "no_switch" });
    expect(run("not json", "hold", "2026-12-22").done).toBe(false);
    expect(run(file(), "delete", "2026-12-22").done).toBe(false);
  });
});

const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const b64 = (s: string) => Buffer.from(s).toString("base64");
function github(answers: { get?: number; put?: number; down?: boolean; text?: string } = {}) {
  const calls: { method: string; url: string; body?: any }[] = [];
  const fetchImpl = (async (url: any, init: any = {}) => {
    calls.push({ method: init.method ?? "GET", url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
    if (answers.down) throw new Error("down");
    if (init.method === "PUT") return res({}, answers.put ?? 200);
    return res({ content: b64(answers.text ?? file()), sha: "abc" }, answers.get ?? 200);
  }) as typeof fetch;
  return { calls, fetchImpl };
}
const env = { GITHUB_SEQ23_PAT: "k" } as any;
const ask = (domain: string, g = github(), e = env) => setPublishing(e, { domain, action: "hold", date: "2026-12-22" }, g.fetchImpl);

describe("the one file the Worker may write", () => {
  it("writes that site's settings file, with the version it read", async () => {
    const g = github();
    expect(await ask("keepmyproof.com", g)).toEqual({ done: true, why: "paused" });
    expect(g.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(g.calls[1]!.url).toBe("https://api.github.com/repos/seq23/keepmyproof/contents/search-loop.config.json");
    expect(g.calls[1]!.body.sha).toBe("abc");
    expect(JSON.parse(Buffer.from(g.calls[1]!.body.content, "base64").toString()).mode).toBe("off");
  });
  it("writes fixed words into the repo, whatever reason a caller sends", async () => {
    const g = github();
    await setPublishing(env, { domain: "keepmyproof.com", action: "hold", date: "2026-12-22", reason: "its Google views fell from 855 a day to 1" } as any, g.fetchImpl);
    const written = JSON.parse(Buffer.from(g.calls[1]!.body.content, "base64").toString());
    expect(written.mode_reason).toBe('Paused by Boss OS on 2026-12-22: search watch. To publish again, set "mode" to "normal" and delete "search_watch_hold".');
    expect(JSON.stringify(g.calls[1]!.body.message) + Buffer.from(g.calls[1]!.body.content, "base64").toString()).not.toMatch(/855|a day to/);
  });
  it("asks GitHub nothing for a hands-off, unknown or dropped site", async () => {
    for (const d of ["wekeepyouspry.com", "virtualagency-os.com", "nobody.test"]) {
      const g = github();
      expect((await ask(d, g)).done).toBe(false);
      expect(g.calls).toEqual([]);
    }
  });
  it("asks GitHub nothing for any client's or friend's site, whatever is asked", async () => {
    const theirs = SITES.grid_repos.filter((s) => s.category === "client");
    expect(theirs.length).toBeGreaterThan(0);
    for (const { domain } of theirs) {
      const g = github();
      expect(await ask(domain, g)).toEqual({ done: false, why: "not a site Boss OS may act on" });
      expect(g.calls).toEqual([]);
    }
  });
  it("every failure is said and nothing is called done", async () => {
    expect(await ask("keepmyproof.com", github({ down: true }))).toEqual({ done: false, why: "GitHub could not be reached" });
    expect(await ask("keepmyproof.com", github({ get: 404 }))).toEqual({ done: false, why: "no_switch" });
    expect(await ask("keepmyproof.com", github({ get: 403 }))).toEqual({ done: false, why: "GitHub refused the read (403)" });
    expect(await ask("keepmyproof.com", github({ put: 409 }))).toEqual({ done: false, why: "GitHub refused the change (409)" });
    expect(await ask("keepmyproof.com", github(), {} as any)).toEqual({ done: false, why: "no GitHub key" });
  });
});
