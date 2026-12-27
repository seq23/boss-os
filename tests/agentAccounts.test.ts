/** Each agent's signed-in browser (her ask 9 Dec 2026): the accounts list, the sign-in judge, the sign-in window, Noelle's web verb. */
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain .mjs
import { CHROME, accountFor, agentBrowser, judgeAccount, signinWindow, signedOutStop } from "../scripts/ops/lib/agent-accounts.mjs";
// @ts-expect-error plain .mjs
import { parseWeb } from "../scripts/ops/noelle-web.mjs";
// @ts-expect-error plain .mjs
import { VERBS, plan } from "../scripts/ops/noelle-broker.mjs";
// @ts-expect-error plain .mjs
import { FILE_ARGS } from "../scripts/ops/noelle-broker-client.mjs";

const later = Math.floor(Date.now() / 1000) + 3600;

describe("the accounts each agent signs into", () => {
  it("Simone's Google is look-only; Noelle signs into Flow, YouTube Studio and Pinterest and acts on them", () => {
    expect(agentBrowser("simone").accounts.map((a: { id: string }) => a.id)).toEqual(["google"]);
    expect(agentBrowser("simone").accounts[0]!.acts).toBeUndefined();
    expect(agentBrowser("noelle").accounts.map((a: { id: string; acts?: boolean }) => [a.id, a.acts])).toEqual([["google-flow", true], ["youtube-studio", true], ["pinterest", true]]);
    expect(accountFor("noelle", "https://flow.google.com/project/x")!.id).toBe("google-flow");
    expect(accountFor("noelle", "https://studio.youtube.com/")!.id).toBe("youtube-studio");
    for (const name of ["simone", "noelle"]) for (const a of agentBrowser(name).accounts) {
      expect(a.signIn, a.id).toMatch(/^https:\/\//);
      expect(a.hosts.length, a.id).toBeGreaterThan(0);
      expect(a.authCookie.name, a.id).toBeTruthy();
    }
    expect(accountFor("noelle", "https://www.reddit.com/r/x/")).toBeNull(); // she presses Post herself, in her own Chrome
    expect(() => agentBrowser("mallory")).toThrow(/NO_SUCH_AGENT/);
    expect(accountFor("simone", "https://calendar.google.com/calendar/r")!.id).toBe("google");
    expect(accountFor("noelle", "https://calendar.google.com/calendar/r")).toBeNull();
  });

  it("signed in only with the site's own cookie AND not on a sign-in page; expired or wrong value is out", () => {
    const g = agentBrowser("simone").accounts[0]!;
    const sid = { name: "SID", domain: ".google.com", value: "x", expires: later };
    expect(judgeAccount(g, { url: "https://calendar.google.com/calendar/r", cookies: [sid] }).state).toBe("signed_in");
    expect(judgeAccount(g, { url: "https://accounts.google.com/ServiceLogin?x", cookies: [sid] }).state).toBe("signed_out");
    expect(judgeAccount(g, { url: "https://calendar.google.com/calendar/r", cookies: [] }).state).toBe("signed_out");
    expect(judgeAccount(g, { url: "https://calendar.google.com/calendar/r", cookies: [{ ...sid, expires: 1000 }] }).state).toBe("signed_out");
    expect(judgeAccount(g, { url: "https://calendar.google.com/calendar/r", cookies: [{ ...sid, domain: ".notgoogle.com" }] }).state).toBe("signed_out");
    expect(signedOutStop("simone", g)).toMatch(/NAMED STOP \[ACCOUNT_SIGNED_OUT\].*npm run browser:signin -- simone/);
  });

  it("her sign-in window is plain Chrome on the agent's profile, one tab per account not yet signed in, and closes itself when all are in", async () => {
    const home = mkdtempSync(join(tmpdir(), "agent-signin-"));
    const was = process.env.HOME;
    process.env.HOME = home;
    try {
      const launched: { bin: string; args: string[] }[] = [];
      let killed = false;
      const launch = (bin: string, args: string[]) => { launched.push({ bin, args }); return { on: (_e: string, cb: () => void) => { if (killed) cb(); }, kill: () => { killed = true; } }; };
      const pages: string[] = [];
      const openProfile = async () => ({ context: {
        newPage: async () => ({ goto: async (u: string) => { pages.push(u); }, waitForLoadState: async () => {}, url: () => pages.at(-1), close: async () => {} }),
        cookies: async () => [], close: async () => {},
      } });
      const r = await signinWindow("simone", { openProfile, profileDir: (p: string) => join(home, p), waitMs: 50, pollMs: 10, launch } as never);
      expect(launched).toHaveLength(1);
      expect(launched[0]!.bin).toBe(CHROME);
      expect(launched[0]!.args).toContain(`--user-data-dir=${join(home, "simone-web")}`);
      expect(launched[0]!.args).toContain(agentBrowser("simone").accounts[0]!.signIn);
      expect(decodeURIComponent(launched[0]!.args.find((a) => a.startsWith("data:")) ?? "")).toContain("SIMONE'S WINDOW");
      expect(launched[0]!.args.some((a) => /enable-automation|remote-debugging/.test(a))).toBe(false);
      expect(r.opened).toEqual(["google"]);
      expect(r.rows).toEqual([{ id: "google", state: "signed_out", why: expect.any(String) }]); // never "signed in" without proof
    } finally { process.env.HOME = was; }
  });
});

describe("Noelle's web verb", () => {
  it("is a broker verb with its steps file sent as content, run as plain node (no vault)", () => {
    expect(VERBS.web).toEqual({ n: [2], files: [1], via: "web" });
    expect(FILE_ARGS.web).toEqual([1]);
    expect(plan("web", ["pinterest", "/inbox/x/steps.json"])).toEqual(["node", ["scripts/ops/noelle-web.mjs", "pinterest", "/inbox/x/steps.json"], expect.any(String)]);
  });

  it("takes steps for her own account only, up to the whole task in one file", () => {
    const open = (url: string) => ({ action: "open", url });
    expect(parseWeb("myspace", "[]")).toMatchObject({ code: 2, out: expect.stringContaining("WEB_ACCOUNT") });
    expect(parseWeb("youtube-studio", JSON.stringify([open("https://www.reddit.com/")]))).toMatchObject({ code: 2, out: expect.stringContaining("WEB_OTHER_ACCOUNT") });
    expect(parseWeb("youtube-studio", JSON.stringify([open("https://studio.youtube.com/"), ...Array(60).fill({ action: "read" })])).steps).toHaveLength(61);
  });
});
