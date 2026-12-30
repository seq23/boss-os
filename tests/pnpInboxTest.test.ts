/**
 * The weekly Porch & Party inbox test (30 Dec 2026). Every address, token and id here is invented.
 * What it pins: placement is only what Gmail's labels say; anything else is a NAMED STOP and is never
 * stored or read as inbox or spam; the probe is never marked, moved or opened; cleared = 3 weeks running.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
// @ts-expect-error plain .mjs
import { run, probeMail, placementOf, addResult, streak, resultLine, stopLine, weekOf, SECTION, POLLS } from "../scripts/ops/pnp-inbox-test.mjs";
// @ts-expect-error plain .mjs
import { postPlacementProbe, PLACEMENT_FROM } from "../scripts/ops/notify.mjs";
import { morningSectionProblems } from "../src/shared/boss/mail/morningSections.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";
// @ts-expect-error plain .mjs
import { readsText } from "../scripts/ops/noelle.mjs";

const SEED = "seed.inbox@example.test";
const NOW = Date.parse("2027-01-17T20:10:00Z"); // Sunday 17 Jan 2027, 14:10 Central
const ENV = {
  PNP_RESEND_SMTP_KEY: "re_invented", GMAIL_CRYPTOCLEARR_REFRESH_TOKEN: "rt_invented",
  RCLONE_MAC_BACKUP_OAUTH_CLIENT_ID: "cid", RCLONE_MAC_BACKUP_OAUTH_CLIENT_SECRET: "csecret",
  BOSS_PASSCODE: "invented",
};

type Call = { url: string; method: string; body: any; headers: any };
type World = {
  history?: unknown[]; labels?: string[] | null; tokenStatus?: number; sendStatus?: number;
  sectionReply?: unknown; writeFails?: boolean; env?: Record<string, string>;
};

async function go(w: World = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const written: any[] = [];
  let subject = "";
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fetchImpl = async (url: string, init: any = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url: String(url), method, body: init.body, headers: init.headers });
    if (url.includes("/api/boss/auth/unlock")) return json({}, 200, { "set-cookie": "s=1" });
    if (url.includes("/api/boss/morning/sections")) {
      if (w.sectionReply !== undefined) return json(w.sectionReply);
      const rows = w.history ? [{ section: SECTION, body: { history: w.history } }] : [];
      return json({ data: { section: SECTION, rows } });
    }
    if (url.includes("oauth2.googleapis.com")) return w.tokenStatus ? json({ error: "invalid_grant" }, w.tokenStatus) : json({ access_token: "at" });
    if (url.endsWith("/profile")) return json({ emailAddress: SEED });
    if (url === "https://api.resend.com/emails") {
      subject = JSON.parse(init.body).subject;
      return w.sendStatus ? json({ message: `not allowed for ${SEED}` }, w.sendStatus) : json({ id: "re_1" });
    }
    if (url.includes("/messages?")) return json(w.labels === null ? { resultSizeEstimate: 0 } : { messages: [{ id: "m1" }] });
    if (url.includes("/messages/m1")) return json({ labelIds: w.labels ?? ["SPAM"], payload: { headers: [{ name: "Subject", value: subject }] } });
    throw new Error(`unexpected ${method} ${url}`);
  };
  const out = await run({
    env: w.env ?? ENV, fetchImpl: fetchImpl as any, now: NOW, token: "pnpabc123", sleep: async () => {},
    write: ((section: string, data: any, o: any) => {
      if (w.writeFails) throw new Error("NAMED STOP [MORNING_STORE_UNREACHED] not kept");
      written.push({ section, at: new Date(o.now).toISOString(), decide: [], rows: [], ...data });
    }) as any,
    log: (s: string) => logs.push(s),
  });
  const sends = calls.filter((c) => c.url === "https://api.resend.com/emails");
  return { ...out, calls, sends, written, logs: logs.join("\n") };
}

const week = (day: string, result: "inbox" | "spam") => ({ day, result });

describe("one run", () => {
  it("spam is a good run: one TEST send from hello@, read by label only, one dated row and one honest line", async () => {
    const r = await go({ labels: ["SPAM"] });
    expect(r.code).toBe(0);
    expect(r.result).toBe("spam");
    expect(r.logs).toContain("OUTPUT 1 placement reads: spam");
    expect(r.sends).toHaveLength(1);
    const mail = JSON.parse(r.sends[0]!.body);
    expect(mail.from).toBe("Porch & Party <hello@porchandparty901.com>");
    expect(mail.to).toEqual([SEED]);
    expect(mail.subject).toMatch(/^TEST .*\(pnpabc123\)$/);
    expect(r.sends[0]!.headers["Idempotency-Key"]).toBe("pnp-inbox-test/pnpabc123");
    expect(r.written).toHaveLength(1);
    expect(r.written[0].history).toEqual([{ day: "2027-01-17", result: "spam" }]);
    expect(r.written[0].lines[0]).toMatch(/went to SPAM\. Not cleared: that takes 3 weekly inbox results in a row\. This is one Gmail test inbox, not every customer\.$/);
    // Never marked, moved, opened or answered: every Gmail call is a read, and the message is asked for as metadata.
    const gmail = r.calls.filter((c: any) => c.url.includes("gmail.googleapis.com"));
    expect(gmail.every((c: any) => c.method === "GET")).toBe(true);
    expect(gmail.find((c: any) => c.url.includes("/messages?"))!.url).toContain("includeSpamTrash=true");
    expect(gmail.find((c: any) => c.url.includes("/messages/m1"))!.url).toContain("format=metadata");
  });

  it("an inbox category counts as inbox, and one week is not cleared", async () => {
    const r = await go({ labels: ["CATEGORY_PROMOTIONS", "UNREAD"] });
    expect(r.result).toBe("inbox");
    expect(r.written[0].lines[0]).toContain("reached the inbox. 1 of 3 weekly inbox results in a row, so not cleared yet.");
  });

  it("the third weekly inbox result in a row says Cleared", async () => {
    const r = await go({ labels: ["INBOX"], history: [week("2027-01-03", "inbox"), week("2027-01-10", "inbox")] });
    expect(r.written[0].lines[0]).toContain("Cleared: 3 weekly inbox results in a row.");
  });

  it("spam earlier in the same week is not washed out by a later inbox read", async () => {
    const r = await go({ labels: ["INBOX"], history: [week("2026-12-27", "inbox"), week("2027-01-03", "inbox"), week("2027-01-12", "spam")] });
    expect(r.written[0].history.at(-1)).toEqual({ day: "2027-01-12", result: "spam" });
    expect(r.written[0].lines[0]).toContain("so the week counts as spam");
    expect(r.written[0].lines[0]).not.toContain("Cleared");
  });
});

describe("a stop is never read as inbox or spam", () => {
  const kept = [week("2027-01-10", "inbox")];
  const WHY: Record<string, string> = {
    GMAIL_TOKEN_REFUSED: "Google refused access", SEND_REFUSED: "not accepted for sending", NOT_FOUND: "showed up in neither",
    PLACEMENT_UNCLEAR: "neither the inbox nor spam", HISTORY_NOT_READ: "the run broke",
  };
  const notRead = (r: Awaited<ReturnType<typeof go>>, code: string) => {
    expect(r.code).toBe(1);
    expect(r.logs).toContain(`NAMED STOP [${code}]`);
    expect(r.logs).toContain("OUTPUT 0 placement reads");
    expect(r.logs).not.toContain("OUTPUT 1");
    expect(r.line).toContain("not read, because");
    expect(r.line).toContain(WHY[code]);
    expect(r.line).not.toMatch(/went to SPAM|reached the inbox|Cleared/);
    expect(r.logs).not.toContain(SEED);
  };

  it("a refused Gmail token: nothing sent, the kept history is not changed", async () => {
    const r = await go({ tokenStatus: 400, history: kept });
    notRead(r, "GMAIL_TOKEN_REFUSED");
    expect(r.sends).toHaveLength(0);
    expect(r.written[0].history).toEqual(kept);
    expect(r.written[0].lines[0]).toContain("Last result: inbox on Sun 10 Jan.");
  });

  it("a refused send: the inbox is never searched and no address is logged", async () => {
    const r = await go({ sendStatus: 403, history: kept });
    notRead(r, "SEND_REFUSED");
    expect(r.calls.filter((c: any) => c.url.includes("/messages"))).toHaveLength(0);
    expect(r.written[0].history).toEqual(kept);
  });

  it("a message Gmail never shows is not found, after the whole two minutes of looking", async () => {
    const r = await go({ labels: null, history: kept });
    notRead(r, "NOT_FOUND");
    expect(r.calls.filter((c: any) => c.url.includes("/messages?"))).toHaveLength(POLLS);
    expect(r.written[0].history).toEqual(kept);
  });

  it("a message in the trash or under no known label is unclear", async () => {
    for (const labels of [["TRASH"], ["UNREAD"]]) notRead(await go({ labels }), "PLACEMENT_UNCLEAR");
  });

  it("an unread history (or a Worker without the one-section read) stops before anything is sent or written", async () => {
    const r = await go({ sectionReply: { data: { rows: [] } } });
    notRead(r, "HISTORY_NOT_READ");
    expect(r.sends).toHaveLength(0);
    expect(r.written).toHaveLength(0);
    const broken = await go({ sectionReply: { data: { section: SECTION, rows: [{ body: null }] } } });
    notRead(broken, "HISTORY_NOT_READ");
    expect(broken.written).toHaveLength(0);
  });

  it("a missing secret names it and calls nothing", async () => {
    const r = await go({ env: { ...ENV, PNP_RESEND_SMTP_KEY: "" } });
    expect(r.code).toBe(1);
    expect(r.logs).toContain("NAMED STOP [SECRET_MISSING] not set: PNP_RESEND_SMTP_KEY");
    expect(r.calls).toHaveLength(0);
  });

  it("a result that could not be kept is a failed run, though the read is printed", async () => {
    const r = await go({ labels: ["SPAM"], writeFails: true });
    expect(r.code).toBe(1);
    expect(r.logs).toContain("went to SPAM");
    expect(r.logs).toContain("NAMED STOP [HISTORY_NOT_KEPT]");
    expect(r.logs).not.toContain("OUTPUT 1");
  });

  it("a trial run with the store off keeps no history and claims nothing about earlier weeks", async () => {
    const r = await go({ env: { ...ENV, BOSS_MORNING_STORE: "off" } });
    expect(r.code).toBe(0);
    expect(r.calls.filter((c: any) => c.url.includes("/api/boss"))).toHaveLength(0);
    expect(r.written).toHaveLength(0);
    expect(r.line).toContain("Earlier weeks were not read on this trial run.");
    expect(r.logs).toContain("OUTPUT 1 placement reads: spam (trial run: history neither read nor kept)");
  });
});

describe("the parts", () => {
  it("labels", () => {
    expect(placementOf(["SPAM", "INBOX"])).toBe("spam");
    expect(placementOf(["INBOX"])).toBe("inbox");
    expect(placementOf(["TRASH", "INBOX"])).toBeNull();
    expect(placementOf(undefined)).toBeNull();
  });

  it("weeks run Monday to Sunday, and a skipped week breaks the run", () => {
    expect(weekOf("2027-01-17")).toBe("2027-01-11");
    expect(weekOf("2027-01-18")).toBe("2027-01-18");
    expect(streak([week("2026-12-27", "inbox"), week("2027-01-10", "inbox"), week("2027-01-17", "inbox")])).toBe(2);
    expect(streak([week("2027-01-10", "spam"), week("2027-01-17", "inbox")])).toBe(1);
    expect(streak([])).toBe(0);
    // A year of weekly rows is kept, no more.
    let h: any[] = [];
    for (let i = 0; i < 60; i += 1) h = addResult(h, { day: new Date(Date.parse("2027-01-03T12:00:00Z") + i * 7 * 86_400_000).toISOString().slice(0, 10), result: "inbox" });
    expect(h).toHaveLength(52);
  });

  it("the send door takes only the one plain TEST message to one inbox", async () => {
    const good = probeMail(SEED, "t1");
    const posted: any[] = [];
    const fetchImpl = (async (...a: any[]) => { posted.push(a); return new Response("{}"); }) as any;
    await postPlacementProbe(good, { key: "k", idempotencyKey: "i" }, fetchImpl);
    expect(posted).toHaveLength(1);
    expect(PLACEMENT_FROM).toBe(good.from);
    for (const bad of [
      { ...good, to: [SEED, "other@example.test"] }, { ...good, cc: ["other@example.test"] }, { ...good, from: "x@example.test" },
      { ...good, subject: "Ideas" }, { ...good, text: "see https://example.test" }, { ...good, html: "<a>x</a>" },
    ]) await expect(postPlacementProbe(bad as any, { key: "k", idempotencyKey: "i" }, fetchImpl)).rejects.toThrow("refused");
    expect(posted).toHaveLength(1);
  });

  it("the cloud job hands the run every secret it reads, and the job file runs this script", () => {
    const cloud = readFileSync(".github/workflows/cloud-job.yml", "utf8");
    for (const name of Object.keys(ENV).filter((k) => k !== "BOSS_PASSCODE")) expect(cloud).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(readFileSync(".github/workflows/job-pnp-inbox-test.yml", "utf8")).toContain("command: node scripts/ops/pnp-inbox-test.mjs");
  });

  it("Noelle's run notes carry the line, and say NOT READ when her context carried none", () => {
    const notes = (pnpInbox?: string) => readsText({ context: { today: "2027-01-18", pnpInbox }, reads: {}, calendar: { queues: {}, unread: {}, days: {}, items: {}, missed: [] } });
    const section = (text: string) => text.split("## Porch & Party: where Gmail files its email (weekly TEST, one inbox)")[1]!.split("\n## ")[0]!;
    expect(section(notes("a TEST went to SPAM"))).toContain("- a TEST went to SPAM");
    expect(section(notes(undefined))).toContain("- NOT READ: her context carried no inbox test result");
  });

  it("every line it can write is a line the morning store and the morning email accept", () => {
    const history = [week("2027-01-03", "inbox"), week("2027-01-10", "inbox"), week("2027-01-17", "inbox")] as any;
    const lines = [
      resultLine({ day: "2027-01-17", result: "inbox", history }),
      resultLine({ day: "2027-01-17", result: "spam", history: [week("2027-01-17", "spam")] as any }),
      resultLine({ day: "2027-01-17", result: "spam", history: null as any }),
      ...["GMAIL_TOKEN_REFUSED", "SEND_REFUSED", "NOT_FOUND", "PLACEMENT_UNCLEAR"].map((code) => stopLine({ day: "2027-01-17", code, history })),
    ];
    const monday = Date.parse("2027-01-18T12:40:00Z");
    for (const line of lines) {
      const section = { section: SECTION, at: new Date(NOW).toISOString(), title: "Porch & Party email test", lines: [line], history };
      expect(morningSectionProblems(section)).toEqual([]);
      const email = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, paused: new Set(), morning: { [SECTION]: section } } as any, monday) as any;
      expect(email.dropped).toEqual([]);
      expect(email.text).toContain("Porch & Party email test");
      expect(email.text).toContain(line);
    }
  });
});
