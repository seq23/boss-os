/**
 * NO SENDER GOES AROUND THE ALERT DOOR. Reads the Mac scripts from disk, which the Workers test pool cannot do, so it
 * lives here and not in tests/boss/alertDoor.test.ts.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALERT_KINDS, NOT_ALERTS } from "../src/shared/boss/alertRing.mjs";
import { sendAsEmployee } from "../scripts/ops/notify.mjs";
import { sendAs } from "../scripts/ops/lib/duty-kit.mjs";
import { showSpaceNotice } from "../scripts/ops/mac-cleanup.mjs";

describe("no sender goes around the door", () => {
  const ops = new URL("../scripts/ops/", import.meta.url);
  const files = [...readdirSync(ops), ...readdirSync(new URL("lib/", ops)).map((f) => `lib/${f}`)].filter((f) => f.endsWith(".mjs"));
  const source = (f: string) => readFileSync(new URL(f, ops), "utf8");

  it("only notify.mjs talks to the mail provider", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => source(f).includes("api.resend.com"))).toEqual(["notify.mjs"]);
  });

  it("every file that sends names a kind the table knows", () => {
    // lib/duty-kit.mjs only defines sendAs and passes the kind on; its callers are the senders.
    const senders = files.filter((f) => f !== "notify.mjs" && f !== "lib/duty-kit.mjs" && /\b(postEmployeeMail|sendAsEmployee|sendAs)\s*\(/.test(source(f)));
    expect(senders.length).toBeGreaterThan(8);
    for (const f of senders) expect(source(f), f).toMatch(/\balert: "[a-z-]+"/);
    const named = files.flatMap((f) => [...source(f).matchAll(/\balert: "([a-z-]+)"/g)].map((m) => m[1]!));
    expect(named.filter((k) => !(k in ALERT_KINDS) && !NOT_ALERTS.includes(k))).toEqual([]);
  });
});

describe("a card that cannot be raised", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(["refuses it", "cannot be reached"])("still sends the email, and says so, when Boss OS %s", async (how) => {
    const dir = await mkdtemp(join(tmpdir(), "held-"));
    for (const [k, v] of [["VITEST", ""], ["NODE_ENV", ""], ["BOSS_OS_MAIL_KEY", "re_fixture_key_for_the_send_gate"],
      ["BOSS_PASSCODE", "fixture"], ["BOSS_OS_HELD_MAIL_DIR", dir]] as const) vi.stubEnv(k, v);
    const said: string[] = [];
    vi.spyOn(console, "error").mockImplementation((words) => void said.push(String(words)));
    const mails: unknown[] = [];
    const fake = (async (url: unknown, init: any) => {
      if (String(url).includes("resend")) mails.push(JSON.parse(init.body));
      if (String(url).endsWith("/api/boss/alarms/alert")) {
        if (how === "cannot be reached") throw new Error("network down");
        return new Response("no", { status: 500 });
      }
      return Response.json({ id: "re_fixture", data: {} });
    }) as typeof fetch;
    try {
      await sendAsEmployee("Simone", { to: "owner@example.com", subject: `TEST note, Boss OS ${how}`,
        text: "TEST. Nothing is wrong; these words are invented.", owner: { layout: "note", why: "TEST" }, alert: "job-alert" } as any, fake);
      expect(mails).toHaveLength(1);
      expect(said.filter((words) => words.includes("ALERT_CARD_NOT_RAISED"))).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/* Every address here is made up, and every call a script makes is answered by this file: nothing leaves the machine. */
const FAKE_FETCH = `
import { appendFileSync, readFileSync } from "node:fs";
const items = JSON.parse(readFileSync(process.env.FAKE_ITEMS, "utf8"));
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  appendFileSync(process.env.FAKE_LOG, JSON.stringify({ url, method: init.method ?? "GET", body: init.body ? String(init.body) : null }) + "\\n");
  if (url.endsWith("/auth/unlock")) return new Response("{}", { status: 200, headers: { "set-cookie": "s=1" } });
  if (url.endsWith("/task-notices/pending")) return Response.json({ data: { items } });
  if (url.includes("/api/boss/tasks/")) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ id: "re_fixture", data: {} });
};
`;

/** Runs one real ops script as its own process, with the fake above for a network, and returns what it asked for. */
async function run(script: string, args: string[], items: unknown[] = [], env: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "alert-run-"));
  try {
    const [preload, list, log] = ["fake.mjs", "items.json", "calls.jsonl"].map((f) => join(dir, f)) as [string, string, string];
    writeFileSync(preload, FAKE_FETCH);
    writeFileSync(list, JSON.stringify(items));
    writeFileSync(log, "");
    const done = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, fileURLToPath(new URL(`../scripts/ops/${script}`, import.meta.url)), ...args], {
      encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH, HOME: dir, FAKE_ITEMS: list, FAKE_LOG: log, BOSS_OS_ORIGIN: "https://boss.invalid",
        BOSS_NOTIFY_TO: "owner@example.com", BOSS_OS_MAIL_KEY: "re_fixture_key_for_the_send_gate", BOSS_PASSCODE: "fixture", ...env },
    });
    const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { url: string; method: string; body: string | null });
    const mails = calls.filter((c) => c.method === "POST" && /resend\.com\/emails$/.test(c.url)).map((c) => JSON.parse(c.body!));
    const carded = calls.filter((c) => c.url.endsWith("/api/boss/alarms/alert")).map((c) => JSON.parse(c.body!));
    return { mails, carded, calls, status: done.status, said: `${done.stdout}${done.stderr}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("an alert Simone could not clear reaches her", () => {
  const notice = (n: number) => ({ id: `tnt_fixture${n}`, task_id: `alc_fixture${n}`, kind: "stopped", from_name: "Simone", lane: "ops",
    subject: "Alert: TEST Money is at risk", needs_her: 1, created_at: 1,
    body: "\"TEST Money is at risk\" needs you.\n\nWhat Simone tried: Read the TEST record.\nWhat is needed from you: Say whether to pay.",
    tried: JSON.stringify({ needs: "her_decision", need: "Say whether to pay.", tried: "Read the TEST record.", run: "tsk_fixture", at: 1 }) });

  it("sends one email for each card, and never reads a card as a task that is gone", async () => {
    const got = await run("task-notices.mjs", [], [notice(1), notice(2)]);
    expect(got.status, got.said).toBe(0);
    expect(got.mails, got.said).toHaveLength(2);
    for (const mail of got.mails) expect(mail.subject).toContain("Alert: TEST Money is at risk");
    expect(got.calls.filter((c) => c.url.includes("/api/boss/tasks/"))).toEqual([]);
  });

  it("the command line hands its ref to the card", async () => {
    const got = await run("notify.mjs", ["--from", "Simone", "--key", "job:fixture", "--subject", "TEST a job could not run", "--body", "TEST. Nothing is wrong; these words are invented."]);
    expect(got.carded.map((c) => c.key), got.said).toEqual(["job:fixture"]);
  });
});

describe("a sender's ref reaches the card", () => {
  afterEach(() => vi.unstubAllEnvs());

  const posted = async (send: (fake: typeof fetch) => Promise<unknown>) => {
    const dir = await mkdtemp(join(tmpdir(), "ref-"));
    for (const [k, v] of [["VITEST", ""], ["NODE_ENV", ""], ["BOSS_OS_MAIL_KEY", "re_fixture_key_for_the_send_gate"],
      ["BOSS_PASSCODE", "fixture"], ["BOSS_OS_HELD_MAIL_DIR", dir], ["BOSS_OS_SENT_MAIL_DIR", dir]] as const) vi.stubEnv(k, v);
    const carded: any[] = [];
    const fake = (async (url: unknown, init: any) => {
      if (String(url).endsWith("/api/boss/alarms/alert")) carded.push(JSON.parse(init.body));
      return Response.json({ id: "re_fixture", data: {} });
    }) as typeof fetch;
    try {
      await send(fake);
      return carded.map((c) => c.key);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const words = (subject: string) => ({ to: "owner@example.com", subject, text: "TEST. Nothing is wrong; these words are invented." });

  it("through sendAs", async () => {
    expect(await posted((fake) => sendAs("Toni", { ...words("TEST money ref"), alert: "money-at-risk", alertKey: "risk:fixture" }, fake))).toEqual(["risk:fixture"]);
  });

  it("raises a card for each ref when two share a subject", async () => {
    expect(await posted(async (fake) => {
      for (const alertKey of ["job:first", "job:second"]) await sendAsEmployee("Simone", { ...words("TEST the same words"), owner: { layout: "note", why: "TEST" }, alert: "job-alert", alertKey } as any, fake);
    })).toEqual(["job:first", "job:second"]);
  });
});

describe("the Mac's own pop-ups go through the door", () => {
  const CARD = ["job-alert", "job:boss-mail-tail", "TEST the tail report was not folded"];

  it("raises the card it is asked for, and exits 0", async () => {
    const got = await run("alert-card.mjs", CARD);
    expect(got.status, got.said).toBe(0);
    expect(got.carded).toEqual([{ kind: "job-alert", key: "job:boss-mail-tail", subject: "TEST the tail report was not folded", sender: "Simone" }]);
    expect(got.mails).toEqual([]);
  });

  it("exits 1 when no card can be raised", async () => {
    const got = await run("alert-card.mjs", CARD, [], { BOSS_PASSCODE: "" });
    expect(got.status, got.said).toBe(1);
    expect(got.said).toContain("ALERT_CARD_NOT_RAISED");
  });

  /* The tail script's own lines, with a fold that fails, a vault that answers as told and a pop-up that is written down. */
  it.each([[0, false], [1, true]])("the tail: a card that exits %i leaves the pop-up %s", async (cardExit, popup) => {
    const dir = await mkdtemp(join(tmpdir(), "tail-fold-"));
    try {
      const script = readFileSync(new URL("../scripts/ops/boss-mail-tail-run.sh", import.meta.url), "utf8");
      const start = script.indexOf('if OUT="$(cd "$REPO" && node scripts/vault/vault.mjs run -- node scripts/ops/boss-mail-tail-report.mjs');
      const block = script.slice(start, script.indexOf("\nfi\n", start) + 4).replaceAll("/usr/bin/osascript", "popup");
      expect(start).toBeGreaterThan(0);
      mkdirSync(join(dir, "scripts/vault"), { recursive: true });
      writeFileSync(join(dir, "scripts/vault/vault.mjs"), `import { appendFileSync } from "node:fs";
const cmd = process.argv.slice(process.argv.indexOf("--") + 1).join(" ");
if (cmd.includes("alert-card.mjs")) { appendFileSync("seen", "card " + cmd + "\\n"); process.exit(${cardExit}); }
process.exit(1);
`);
      const done = spawnSync("bash", ["-c", `popup() { echo popup >> "$REPO/seen"; }\n${block}`],
        { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, REPO: dir, REPORT_LOG: join(dir, "report.log"), REPORT_FILE: "r", SUBJECT: "s" } });
      expect(done.status, done.stderr).toBe(0);
      const seen = readFileSync(join(dir, "seen"), "utf8");
      expect(seen).toContain("alert-card.mjs job-alert job:boss-mail-tail");
      expect(seen.includes("popup\n")).toBe(popup);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([[0, true], [1, false]])("the Trash reminder: a pop-up exit %i still lists a card", async (status, shown) => {
    const raised: any[] = [];
    const said = await showSpaceNotice("TEST empty the Trash", "2027-01-01", {
      run: (() => ({ status, stderr: "" })) as any, raise: (async (_who: unknown, card: unknown) => { raised.push(card); return true; }) as any });
    expect(said.shown).toBe(shown);
    expect(raised).toEqual([{ kind: "reminder", key: "mac-space:2027-01-01", subject: "TEST empty the Trash" }]);
  });
});
