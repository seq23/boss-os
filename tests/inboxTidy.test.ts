import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FORWARD_DAYS,   ARCHIVE_CAP, MODIFY, REAL, TIDY_LABELS, capArchive, refreshModel, decideThread, labelThreads, freshCheck, run, senderStats, tidyModify, tidyToken, undo, writeShape,
} from "../scripts/ops/inbox-tidy.mjs";
import { exchangeCode } from "../scripts/ops/gmail-grant.mjs";

// Her ask (29 Nov 2026): "clean out my inbox daily and divide things into labels and keep the things she thinks i
// will read she can do the math about what i read and what i dont". Archive and label only: never delete, trash,
// mark spam or mark read.

const NOW = Date.UTC(2026, 10, 29, 12);
const DAY = 86_400_000;
const HOUR = 3_600_000;

type Msg = { id: string; from: string; list?: string; labels: string[]; age: number; subject?: string };
function gmail(threads: Record<string, Msg[]>, labels: { id: string; name: string }[] = []) {
  const state = {
    threads: Object.fromEntries(Object.entries(threads).map(([id, ms]) => [id, ms.map((m) => ({ ...m, labelIds: [...m.labels] }))])) as Record<string, any[]>,
    labels: [...labels],
    posts: [] as { url: string; body: any }[],
  };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const threadOut = (id: string) => ({
    id, historyId: String(state.threads[id]!.map((m) => m.labelIds.join()).join("|").length),
    messages: state.threads[id]!.map((m) => ({
      id: m.id, labelIds: m.labelIds, internalDate: String(NOW - m.age), snippet: `snippet ${m.id}`,
      payload: { headers: [{ name: "From", value: `Sender <${m.from}>` }, ...(m.list ? [{ name: "List-Id", value: `<${m.list}>` }] : []), { name: "Subject", value: m.subject ?? `subject ${m.id}` }] },
    })),
  });
  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if ((init.method ?? "GET") === "POST") {
      const body = JSON.parse(init.body);
      state.posts.push({ url: path, body });
      if (path === "/labels") { const l = { id: `L${state.labels.length + 1}`, name: body.name }; state.labels.push(l); return json(l); }
      if (path === "/messages/batchModify") {
        for (const ms of Object.values(state.threads)) for (const m of ms) if (body.ids.includes(m.id)) {
          m.labelIds = [...m.labelIds.filter((l: string) => !body.removeLabelIds.includes(l)), ...body.addLabelIds];
        }
        return new Response(null, { status: 204 });
      }
      return json({}, 404);
    }
    if (path === "/labels") return json({ labels: state.labels });
    if (path === "/threads") {
      const q = url.searchParams.get("q") ?? "";
      const inboxOnly = url.searchParams.get("labelIds") === "INBOX" || q.includes("in:inbox");
      const days = Number(/newer_than:(\d+)d/.exec(q)?.[1] ?? Infinity);
      const ids = Object.keys(state.threads).filter((id) => (!inboxOnly || state.threads[id]!.some((m) => m.labelIds.includes("INBOX")))
        && state.threads[id]!.some((m) => m.age < days * DAY));
      return json({ threads: ids.map((id) => ({ id, historyId: threadOut(id).historyId })) });
    }
    const t = /^\/threads\/(.+)$/.exec(path);
    if (t && state.threads[t[1]!]) return json(threadOut(t[1]!));
    return json({}, 404);
  }) as typeof fetch;
  return { state, fetchImpl };
}

const tidyIds = new Set(["L2"]);
const okModel = (label: string) => async (input: any) => ({ status: "ok", text: JSON.stringify({ items: input.source.split("\n").map((_: string, i: number) => ({ n: i + 1, label })) }) });

let dir = "";
let liveOn = false; // the Boss OS setting inbox_tidy_live, as the run reads it
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "inbox-tidy-")); liveOn = false; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe("the one write call can only archive or undo under a Tidy/ label", () => {
  it("builds exactly the two shapes", () => {
    expect(writeShape("archive", "L2", tidyIds)).toEqual({ addLabelIds: ["L2"], removeLabelIds: ["INBOX"] });
    expect(writeShape("undo", "L2", tidyIds)).toEqual({ addLabelIds: ["INBOX"], removeLabelIds: ["L2"] });
  });

  it("refuses TRASH, SPAM, UNREAD, a non-Tidy label and any other shape before a request is made", async () => {
    let called = false;
    const fetchImpl = (async () => { called = true; return new Response(null, { status: 204 }); }) as typeof fetch;
    for (const label of ["TRASH", "SPAM", "UNREAD", "IMPORTANT", "Label_42"]) {
      await expect(tidyModify(["m1"], "archive", label, { access: "a", tidyIds, fetchImpl })).rejects.toThrow(/refused/);
    }
    for (const shape of ["delete", "trash", "markRead", "send"]) {
      await expect(tidyModify(["m1"], shape, "L2", { access: "a", tidyIds, fetchImpl })).rejects.toThrow(/refused/);
    }
    await expect(tidyModify([], "archive", "L2", { access: "a", tidyIds, fetchImpl })).rejects.toThrow(/refused/);
    await expect(tidyModify(Array.from({ length: 1001 }, (_, i) => `m${i}`), "archive", "L2", { access: "a", tidyIds, fetchImpl })).rejects.toThrow(/refused/);
    expect(called).toBe(false);
  });

  it("sends one batchModify with exactly that body", async () => {
    const seen: any[] = [];
    const fetchImpl = (async (url: any, init: any) => { seen.push({ url: String(url), init }); return new Response(null, { status: 204 }); }) as typeof fetch;
    await tidyModify(["m1", "m2"], "archive", "L2", { access: "a", tidyIds, fetchImpl });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toMatch(/\/messages\/batchModify$/);
    expect(seen[0].init.method).toBe("POST");
    expect(JSON.parse(seen[0].init.body)).toEqual({ ids: ["m1", "m2"], addLabelIds: ["L2"], removeLabelIds: ["INBOX"] });
  });

  it("names no other Gmail write in the file", () => {
    const src = readFileSync("scripts/ops/inbox-tidy.mjs", "utf8");
    expect(src.match(/method: "POST"/g)).toHaveLength(3);
    expect(src).not.toMatch(/\/trash|batchDelete|\/send\b|drafts|method: "DELETE"|method: "PUT"|method: "PATCH"/);
  });
});

describe("the math: what she reads, per sender", () => {
  const t = (msgs: any[]) => ({ h: "1", subject: "s", snippet: "x", messages: msgs.map((m, i) => ({ id: `${i}`, unread: false, sent: false, starred: false, inbox: true, date: NOW - 3 * DAY, ...m })) });

  it("counts messages, opened share and whether she wrote, inside 180 days", () => {
    const stats = senderStats({
      a: t([{ from: "x@a.com" }, { from: "x@a.com", unread: true }, { from: "x@a.com", unread: true }, { from: "x@a.com", unread: true, date: NOW - 200 * DAY }]),
      b: t([{ from: "y@b.com", unread: true }, { from: "me", sent: true }]),
    }, NOW);
    expect(stats.get("x@a.com")).toMatchObject({ n: 3, opened: 1, replied: false });
    expect(stats.get("y@b.com")).toMatchObject({ n: 1, replied: true });
  });

  it("keeps starred, her own threads, the last 2 hours, senders she opens or writes to; a first-time sender goes to the model", () => {
    const junk = Array.from({ length: 4 }, () => ({ from: "deals@shop.com", unread: true }));
    const stats = senderStats({ j: t(junk), o: t([{ from: "friend@x.com" }, { from: "friend@x.com" }, { from: "friend@x.com", unread: true }]) }, NOW);
    expect(decideThread(t([{ from: "deals@shop.com", starred: true }]), stats, NOW)).toEqual({ keep: "starred" });
    expect(decideThread(t([{ from: "deals@shop.com" }, { from: "me", sent: true }]), stats, NOW)).toEqual({ keep: "she wrote in it" });
    expect(decideThread(t([{ from: "deals@shop.com", date: NOW - 3600_000 }]), stats, NOW)).toEqual({ keep: "newer than 2 hours" });
    expect(decideThread(t([{ from: "deals@shop.com", date: NOW - 3 * 3600_000 }]), stats, NOW)).toEqual({ offer: true });
    // A cold pitch is always a first-time sender, so a first-timer is read by the model (which keeps a real person).
    expect(decideThread(t([{ from: "stranger@new.com" }]), stats, NOW)).toEqual({ offer: true });
    // One opened message is not "she opens them" yet: too little history to keep on structure alone.
    const one = senderStats({ a: t([{ from: "client@new.com" }]) }, NOW);
    expect(decideThread(t([{ from: "client@new.com" }]), one, NOW)).toEqual({ offer: true });
    expect(decideThread(t([{ from: "friend@x.com" }]), stats, NOW)).toEqual({ keep: "she opens them" });
    expect(decideThread(t([{ from: "deals@shop.com" }]), stats, NOW)).toEqual({ offer: true });
    expect(decideThread(undefined, stats, NOW)).toEqual({ keep: "not read yet" });
  });

  it("decides per thread: one kept sender keeps a mixed-sender thread whole", () => {
    const stats = senderStats({
      j: t(Array.from({ length: 4 }, () => ({ from: "deals@shop.com", unread: true }))),
      o: t([{ from: "friend@x.com" }, { from: "friend@x.com" }, { from: "friend@x.com" }]),
    }, NOW);
    expect(decideThread(t([{ from: "deals@shop.com" }, { from: "friend@x.com" }]), stats, NOW)).toEqual({ keep: "she opens them" });
  });
});

describe("Gmail's per-minute quota", () => {
  it("paces thread reads to READS_PER_MINUTE and stops at the run's cap, inbox first", async () => {
    const box: Record<string, Msg[]> = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, [{ id: `m${i}`, from: "a@b.c", labels: i < 5 ? ["INBOX"] : [], age: DAY }]]));
    const g = gmail(box);
    let now = 0; const waits: number[] = [];
    const cache = { version: 1, threads: {} as Record<string, any> };
    const r = await refreshModel("a", { cache, fetchImpl: g.fetchImpl, readsPerRun: 20, perMinute: 10, clock: () => now, sleep: async (ms: number) => { waits.push(ms); now += ms; } });
    expect(r).toMatchObject({ reads: 20, behind: 10 });
    expect(now).toBe(19 * 6000); // 20 reads at 10 a minute: the 20th starts 114 s in
    expect(["t0", "t1", "t2", "t3", "t4"].every((id) => cache.threads[id])).toBe(true);
  });
});

describe("caps and the model", () => {
  const offered = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, messages: [{ date: i }] }));
  const all = (n: number) => new Map(offered(n).map((t) => [t.id, "Promotions"]));

  it("archives at most 300 a run", () => {
    expect(capArchive(offered(400), all(400), 10_000)).toHaveLength(ARCHIVE_CAP);
  });

  it("stops at over 90% of the inbox and archives nothing; exactly 90% goes ahead; a dry run never stops", () => {
    expect(capArchive(offered(9), all(9), 10)).toHaveLength(9);
    expect(() => capArchive(offered(10), all(10), 10)).toThrow(/TOO_MANY/);
    expect(capArchive(offered(10), all(10), 10, { enforce: false })).toHaveLength(10);
  });

  it("files only on a known label or Real: unknown, another label or no answer keeps the thread", async () => {
    const threads = [{ id: "a", subject: "s", snippet: "x", messages: [{ from: "x", name: "X", sent: false }] }, { id: "b", subject: "s", snippet: "x", messages: [{ from: "y", name: "Y", sent: false }] }];
    const mixed = async () => ({ status: "ok", text: '{"items":[{"n":1,"label":"unknown"},{"n":2,"label":"Trash"}]}' });
    expect((await labelThreads(threads, { read: mixed })).size).toBe(0);
    expect((await labelThreads(threads, { read: async () => ({ status: "allowance-exhausted" }) })).size).toBe(0);
    expect((await labelThreads(threads, { read: async () => { throw new Error("down"); } })).size).toBe(0);
    expect((await labelThreads(threads, { read: okModel("Receipts & Bills") })).get("a")).toBe("Receipts & Bills");
  });

  it("a real message is kept, never archived; only junk, newsletters and the like are filed", async () => {
    const threads = [
      { id: "a", subject: "Following up on our call", snippet: "x", firstTime: true, messages: [{ from: "pat@client.com", name: "Pat", sent: false, date: 1 }] },
      { id: "b", subject: "Grow your traffic 10x", snippet: "x", firstTime: true, messages: [{ from: "seo@agency.com", name: "SEO", sent: false, date: 2 }] },
      { id: "c", subject: "This week", snippet: "x", messages: [{ from: "list:news.example.com", name: "News", sent: false, date: 3 }] },
    ];
    let seen = "";
    const model = async (input: any) => { seen = input.source; return { status: "ok", text: '{"items":[{"n":1,"label":"Real"},{"n":2,"label":"Solicitations"},{"n":3,"label":"Newsletters"}]}' }; };
    const labels = await labelThreads(threads, { read: model });
    expect(seen).toContain("(first time)");
    expect(seen).toContain("(mailing list)");
    expect(labels.get("a")).toBe(REAL);
    expect(capArchive(threads, labels, 10).map((t: any) => t.id)).toEqual(["b", "c"]);
  });
});

describe("a run, end to end on a mocked Gmail", () => {
  const junk = (k: string, n = 4) => Array.from({ length: n }, (_, i) => ({ id: `${k}${i}`, from: "deals@shop.com", labels: ["INBOX", "UNREAD"], age: 30 * HOUR }));
  const mailbox = () => ({
    // eight junk threads (each one message), two from a friend she reads, one she wrote in
    ...Object.fromEntries(junk("j", 8).map((m, i) => [`tj${i}`, [m]])),
    tf1: [{ id: "f1", from: "friend@x.com", labels: ["INBOX"], age: 30 * HOUR }],
    tf2: [{ id: "f2", from: "friend@x.com", labels: ["INBOX"], age: 36 * HOUR }, { id: "f3", from: "friend@x.com", labels: [], age: 40 * HOUR }],
    tf3: [{ id: "f4", from: "friend@x.com", labels: ["INBOX"], age: 48 * HOUR }],
    tf4: [{ id: "f5", from: "friend@x.com", labels: ["INBOX"], age: 48 * HOUR }],
    tf5: [{ id: "f6", from: "friend@x.com", labels: ["INBOX"], age: 48 * HOUR }],
    tw: [{ id: "w1", from: "club@other.com", labels: ["INBOX", "UNREAD"], age: 30 * HOUR }, { id: "w2", from: "me@x.com", labels: ["SENT"], age: 20 * HOUR }],
  });
  const deps = (g: ReturnType<typeof gmail>, extra: any = {}) => ({
    dir, now: NOW, fetchImpl: g.fetchImpl, model: okModel("Promotions"), readToken: async () => "read", writeToken: async () => "write", say: () => {}, pace: async () => {}, isLive: async () => liveOn, saveReport: async () => null, ...extra,
  });

  it("stops by name, archiving nothing, when the junk is over 90% of the inbox", async () => {
    const box = mailbox();
    for (const k of ["tf1", "tf2", "tf3", "tf4", "tf5", "tw"]) delete (box as any)[k]; // junk only: 8 of 8
    const g = gmail(box);
    liveOn = true;
    await expect(run({ ...deps(g), mode: "live" })).rejects.toThrow(/TOO_MANY/);
    expect(g.state.posts.filter((p) => p.url === "/messages/batchModify")).toEqual([]);
  });

  it("a dry run over the share stop still writes its list, naming the stop, and changes nothing", async () => {
    const box = mailbox();
    for (const k of ["tf1", "tf2", "tf3", "tf4", "tf5", "tw"]) delete (box as any)[k]; // junk only: 8 of 8
    const g = gmail(box);
    const r = await run({ ...deps(g), mode: "dry" });
    expect(r.archive.length).toBeGreaterThan(0);
    const f = readdirSync(dir).find((n) => n.startsWith("dry-run-"))!;
    expect(readFileSync(join(dir, f), "utf8")).toMatch(/STOP: a live run would stop by name \(TOO_MANY\)/);
    expect(g.state.posts.filter((p) => p.url === "/messages/batchModify")).toEqual([]);
  });

  // Her ruling, 15 Dec 2026: "keep going forward with emails no need to clean out old ones".
  it("forward only: inbox mail older than FORWARD_DAYS is never judged or archived, however junky", async () => {
    const box: Record<string, Msg[]> = { ...mailbox(), old1: [{ id: "o1", from: "deals@shop.com", labels: ["INBOX", "UNREAD"], age: 10 * DAY }],
      old2: [{ id: "o2", from: "deals@shop.com", labels: ["INBOX", "UNREAD"], age: 200 * DAY }] };
    const g = gmail(box);
    liveOn = true;
    const r = await run({ ...deps(g), mode: "auto" });
    expect(FORWARD_DAYS).toBe(3);
    expect(r.archived).toBe(8); // the 8 fresh junk threads, nothing old
    for (const id of ["old1", "old2"]) expect(g.state.threads[id]![0]!.labelIds).toContain("INBOX");
    expect(r.archive.map((t: any) => t.id)).not.toEqual(expect.arrayContaining(["old1"]));
    expect(r.census).toMatch(/new mail \(last 3 days\) 14 threads/);
    expect(r.census).not.toMatch(/more mornings|still to read/);
  });

  it("a dry run changes nothing and writes its examples to a private file only", async () => {
    const g = gmail(mailbox());
    const lines: string[] = [];
    const r = await run({ ...deps(g), mode: "dry", say: (l: string) => lines.push(l) });
    expect(g.state.posts).toEqual([]);
    expect(r.archive).toHaveLength(8); // the 8 junk threads of 14 in the inbox (57%, under the 90% stop)
    expect(lines.join("\n")).not.toMatch(/subject j/);
    expect(readFileSync(join(dir, `dry-run-2026-11-29.txt`), "utf8")).toMatch(/## Promotions \(8\)/);
    // Simone amber, 12 Dec 2026: a dry run cleans nothing, so it counts 0 and says why on a named line.
    expect(lines).toContain("NOTE [DRY_RUN] Live mode is off (the Boss OS setting inbox_tidy_live is not \"true\"), so nothing was archived; a live run would have archived 8.");
    expect(lines.at(-1)).toMatch(/^OUTPUT 0 inbox cleaned out \(dry run/);
  });

  it("a live run that leaves only what she reads counts the inbox cleaned out once", async () => {
    const g = gmail(mailbox());
    liveOn = true;
    const lines: string[] = [];
    await run({ ...deps(g), mode: "auto", say: (l: string) => lines.push(l) });
    expect(lines.at(-1)).toBe("OUTPUT 1 inbox cleaned out (8 archived, 6 kept)");
    expect(lines.some((l) => l.startsWith("NOTE ["))).toBe(false);
  });

  it("a live run on an inbox already clean counts 1 and names why nothing was archived", async () => {
    const box = mailbox();
    for (const k of Object.keys(box)) if (k.startsWith("tj")) delete (box as any)[k];
    const g = gmail(box);
    liveOn = true;
    const lines: string[] = [];
    await run({ ...deps(g), mode: "auto", say: (l: string) => lines.push(l) });
    expect(g.state.posts.filter((p) => p.url === "/messages/batchModify")).toEqual([]);
    expect(lines).toContain("NOTE [ALREADY_CLEAN] Every one of the 6 inbox threads is one she reads, so there was nothing to archive.");
    expect(lines.at(-1)).toBe("OUTPUT 1 inbox cleaned out (0 archived, 6 kept)");
  });

  it("a live run whose archive Gmail did not apply counts 0, never a clean inbox", async () => {
    const g = gmail(mailbox());
    liveOn = true;
    // Gmail answers 204 to the archive and changes nothing (an outage that looks like success).
    const ignored = (async (u: any, init: any = {}) => (String(u).includes("batchModify") ? new Response(null, { status: 204 }) : g.fetchImpl(u, init))) as typeof fetch;
    const lines: string[] = [];
    const r = await run({ ...deps(g), fetchImpl: ignored, mode: "auto", say: (l: string) => lines.push(l) });
    expect(r.archived).toBe(0);
    expect(lines).toContain("NOTE [NOT_ALL_ARCHIVED] 8 of 8 threads did not leave the inbox (see today's ledger), so the inbox is not clean.");
    expect(lines.at(-1)).toBe("OUTPUT 0 inbox cleaned out (0 archived, 8 not applied)");
  });

  it("the switch is the Boss OS setting: off or unreadable runs dry and archives nothing; auto goes live only on a clear true", async () => {
    const g = gmail(mailbox());
    const off = await run({ ...deps(g), mode: "auto" });
    expect(off.mode).toBe("dry");
    const lines: string[] = [];
    const broken = await run({ ...deps(g, { isLive: async () => { throw new Error("Boss OS down"); }, say: (l: string) => lines.push(l) }), mode: "auto" });
    expect(broken.mode).toBe("dry");
    expect(lines.join("\n")).toMatch(/NOTE \[SWITCH_UNREADABLE\]/);
    const notTrue = await run({ ...deps(g, { isLive: async () => "true" }), mode: "auto" }); // only the boolean true counts
    expect(notTrue.mode).toBe("dry");
    await expect(run({ ...deps(g, { isLive: async () => { throw new Error("down"); } }), mode: "live" })).rejects.toThrow(/TIDY_NOT_LIVE/);
    expect(g.state.posts).toEqual([]);
    liveOn = true;
    expect((await run({ ...deps(g), mode: "auto" })).mode).toBe("live");
  });

  it("a thread she starred or Gmail marked important since the cached read is never archived, live or dry", async () => {
    const box = mailbox();
    const g = gmail(box);
    // tj1 is important before the run (the cache sees it); tj2 is starred only AFTER the cache read, at the last look.
    g.state.threads.tj1![0]!.labelIds.push("IMPORTANT");
    const seen: Record<string, number> = {};
    const marking = (async (u: any, init: any) => {
      const m = /threads\/(tj2)\?format=minimal/.exec(String(u));
      if (m && (seen[m[1]!] = (seen[m[1]!] ?? 0) + 1) === 1) g.state.threads.tj2![0]!.labelIds.push("STARRED");
      return g.fetchImpl(u, init);
    }) as typeof fetch;
    liveOn = true;
    const r = await run({ ...deps(g, { fetchImpl: marking }), mode: "auto" });
    expect(r.archive.map((t: any) => t.id)).not.toEqual(expect.arrayContaining(["tj1"]));
    expect(r.archive.map((t: any) => t.id)).not.toContain("tj2");
    expect(g.state.threads.tj1![0]!.labelIds).toContain("INBOX");
    expect(g.state.threads.tj2![0]!.labelIds).toContain("INBOX");
    expect(seen.tj2).toBeGreaterThanOrEqual(1); // the first minimal read of tj2 is the last look
    expect(r.archived).toBe(6);
  });

  it("freshCheck holds back a thread that cannot be re-read and one marked starred or important", async () => {
    const reads: Record<string, any> = {
      a: { messages: [{ labelIds: ["INBOX"] }] }, b: { messages: [{ labelIds: ["INBOX", "STARRED"] }] }, c: { messages: [{ labelIds: ["IMPORTANT"] }] }, e: { messages: [] },
    };
    const read = async (url: string) => { const id = /threads\/(\w+)/.exec(url)![1]!; if (id === "d") throw new Error("boom"); return reads[id]; };
    const r = await freshCheck(["a", "b", "c", "d", "e"].map((id) => ({ id })), { access: "x", read, fetchImpl: fetch });
    expect(r.safe.map((t: any) => t.id)).toEqual(["a"]);
    expect(r.heldBack).toBe(4);
  });

  it("every run saves its list for her: the archived threads, and a failed save is a note, never a failed run", async () => {
    const g = gmail(mailbox());
    liveOn = true;
    const saved: any[] = [];
    const lines: string[] = [];
    await run({ ...deps(g, { saveReport: async (b: any) => { saved.push(b); return null; }, say: (l: string) => lines.push(l) }), mode: "auto" });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ day: "2026-11-29", mode: "live" });
    expect(saved[0].text).toMatch(/## Promotions \(8\) archived under Tidy\/Promotions/);
    expect(lines.join("\n")).not.toMatch(/subject j|deals@shop/);
    const lines2: string[] = [];
    const r2 = await run({ ...deps(gmail(mailbox()), { saveReport: async () => "Boss OS said 500", say: (l: string) => lines2.push(l) }), mode: "dry" });
    expect(r2.mode).toBe("dry");
    expect(lines2.join("\n")).toMatch(/NOTE \[REPORT_NOT_SAVED\]/);
  });

  it("live mode is refused while the switch is off, and with no label grant nothing is read or written", async () => {
    const g = gmail(mailbox());
    await expect(run({ ...deps(g), mode: "live" })).rejects.toThrow(/TIDY_NOT_LIVE/);
    liveOn = true;
    await expect(run({ ...deps(g), mode: "live", writeToken: () => tidyToken({ env: {} }) })).rejects.toThrow(/NO_LABEL_GRANT/);
    expect(g.state.posts).toEqual([]);
  });

  it("a read failure archives nothing and says so by name", async () => {
    const g = gmail(mailbox());
    liveOn = true;
    const broken = (async (u: any, init: any) => (String(u).includes("/threads/") ? new Response("{}", { status: 500 }) : g.fetchImpl(u, init))) as typeof fetch;
    await expect(run({ ...deps(g), mode: "live", fetchImpl: broken })).rejects.toThrow(/GMAIL_READ_FAILED/);
    expect(g.state.posts).toEqual([]);
  });

  it("live: archives the offered threads under Tidy/, keeps the rest, writes the ledger from a re-read, and undo puts them back", async () => {
    const g = gmail(mailbox());
    liveOn = true;
    const r = await run({ ...deps(g), mode: "auto" });
    expect(r.mode).toBe("live");
    expect(r.archived).toBe(8);
    const tidy = g.state.labels.find((l) => l.name === "Tidy/Promotions")!;
    expect(g.state.labels.map((l) => l.name)).toEqual(["Tidy", ...TIDY_LABELS.map((n: string) => `Tidy/${n}`)]);
    const inInbox = (id: string) => g.state.threads[id]!.some((m) => m.labelIds.includes("INBOX"));
    expect(["tf1", "tf2", "tf3", "tf4", "tf5", "tw"].every(inInbox)).toBe(true);
    expect(Object.keys(g.state.threads).filter((id) => id.startsWith("tj") && !inInbox(id))).toHaveLength(8);
    for (const p of g.state.posts.filter((p) => p.url === "/messages/batchModify")) expect(p.body).toMatchObject({ addLabelIds: [tidy.id], removeLabelIds: ["INBOX"] });
    expect(g.state.threads.tj0![0]!.labelIds).toContain("UNREAD"); // never marked read
    const ledger = JSON.parse(readFileSync(join(dir, "2026-11-29.json"), "utf8"));
    expect(ledger.items.filter((i: any) => i.status === "archived")).toHaveLength(8);

    // She trashed one since: undo leaves it alone and restores the other seven exactly.
    const trashed = ledger.items[0].thread;
    g.state.threads[trashed]![0]!.labelIds.push("TRASH");
    const u = await undo("2026-11-29", { dir, fetchImpl: g.fetchImpl, readToken: async () => "read", writeToken: async () => "write", say: () => {} });
    expect(u).toEqual({ restored: 7, skipped: 1 });
    expect(Object.keys(g.state.threads).filter((id) => id.startsWith("tj") && id !== trashed).every(inInbox)).toBe(true);
    expect(inInbox(trashed)).toBe(false);
    for (const id of Object.keys(g.state.threads).filter((x) => x !== trashed)) expect(g.state.threads[id]![0]!.labelIds).not.toContain(tidy.id);
  });

  it("undo never touches a label a ledger names that is not a real Tidy/ label", async () => {
    const g = gmail({ t: [{ id: "m", from: "a@b.c", labels: ["TRASH"], age: DAY }] }, [{ id: "L1", name: "Tidy" }]);
    writeFileSync(join(dir, "2026-11-29.json"), JSON.stringify({ date: "2026-11-29", items: [{ thread: "t", messages: ["m"], labelId: "TRASH", status: "archived" }] }));
    const u = await undo("2026-11-29", { dir, fetchImpl: g.fetchImpl, readToken: async () => "read", writeToken: async () => "write", say: () => {} });
    expect(u).toEqual({ restored: 0, skipped: 1 });
    expect(g.state.posts).toEqual([]);
  });

  it("an empty inbox says so only after a real read", async () => {
    const g = gmail({});
    const lines: string[] = [];
    await run({ ...deps(g), mode: "dry", say: (l: string) => lines.push(l) });
    expect(lines).toContain("Inbox already clean: 0 to archive.");
    expect(existsSync(join(dir, "model.json"))).toBe(true);
  });
});

describe("the permission is exactly gmail.modify", () => {
  const tokenAnswer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const env = { TONI_GMAIL_CLIENT_ID: "id", TONI_GMAIL_CLIENT_SECRET: "s", TIDY_GMAIL_REFRESH_TOKEN: "r" };

  it("refuses a refresh that is not exactly modify, and names an expired grant with its fix", async () => {
    await expect(tidyToken({ env, fetchImpl: tokenAnswer(200, { access_token: "a", scope: `${MODIFY} https://www.googleapis.com/auth/gmail.send` }) })).rejects.toThrow(/TIDY_GRANT_WRONG_SCOPE/);
    await expect(tidyToken({ env, fetchImpl: tokenAnswer(400, { error: "invalid_grant" }) })).rejects.toThrow(/TIDY_GRANT_EXPIRED[\s\S]*Publish app/);
    expect(await tidyToken({ env, fetchImpl: tokenAnswer(200, { access_token: "a", scope: MODIFY }) })).toBe("a");
  });

  it("the grant refuses a code that came back with more than modify", async () => {
    const client = { id: "id", secret: "s" };
    const wider = tokenAnswer(200, { access_token: "a", refresh_token: "r", scope: `${MODIFY} https://www.googleapis.com/auth/gmail.readonly` });
    await expect(exchangeCode({ fetchImpl: wider, client, code: "c", verifier: "v", redirectUri: "http://127.0.0.1:1", scope: MODIFY })).rejects.toThrow(/NOT_EXACT_SCOPE/);
    const exact = tokenAnswer(200, { access_token: "a", refresh_token: "r", scope: MODIFY });
    expect(await exchangeCode({ fetchImpl: exact, client, code: "c", verifier: "v", redirectUri: "http://127.0.0.1:1", scope: MODIFY })).toEqual({ access: "a", refresh: "r" });
  });
});
