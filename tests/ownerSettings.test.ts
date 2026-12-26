// HER ADDRESSES ARE SETTINGS (#815, 13 Dec 2026): the one reader, the check that stops a deploy, the copy from the
// vault, and every place that reads one stopping by name when it is gone. Real scripts run against fake CLIs.
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OWNER_SETTING_NAMES, SettingStop, addressList, brokerageMailbox, isBrokerageAddress, ownerDoorShut, ownerGmail, ownerSenders, settingProblem, settingsReport, sideInbox, useSettings,
} from "../src/shared/boss/settings/ownerAddresses.mjs";
import { readRepo, requiredSecrets } from "../scripts/deploy/production-wiring.mjs";
import { PLACES, checkSettings, namesFor, namesIn, pushSettings, stopWords } from "../scripts/deploy/owner-settings.mjs";
import { errandRefusal, freeErrandRecipient } from "../src/shared/boss/commands/parse.mjs";
import { toBossEnv } from "../src/worker/bossMount";
import worker from "../src/worker/index";
import { BROKERAGE, OWNER_GMAIL, OWNER_PHONE, OWNER_TEST_SETTINGS } from "./helpers/ownerSettings";

type Run = { status: number; stdout: string };
const answer = (stdout = "", status = 0): Run => ({ status, stdout });
afterEach(() => { vi.unstubAllEnvs(); useSettings(null); });

describe("the one reader", () => {
  it("trims, lower-cases, drops blanks and repeats, and reads Name <address>", () => {
    expect(addressList(` ${OWNER_GMAIL.toUpperCase()} , ,Her <${OWNER_PHONE}>,${OWNER_GMAIL},`)).toEqual([OWNER_GMAIL, OWNER_PHONE]);
    expect(ownerGmail({ BOSS_NOTIFY_TO: ` Her Name <${OWNER_GMAIL.toUpperCase()}>, ` })).toBe(OWNER_GMAIL);
  });

  it("every wrong value is a NAMED STOP that names the setting and never shows what it holds", () => {
    const cases: Array<[string, string | undefined, RegExp]> = [
      ["BOSS_NOTIFY_TO", undefined, /is not set/],
      ["BOSS_NOTIFY_TO", " , ,", /is not set/],
      ["BOSS_NOTIFY_TO", "se•••@example.com", /not a full email address/],
      ["BOSS_NOTIFY_TO", "s***@example.com", /not a full email address/],
      ["BOSS_NOTIFY_TO", "secretword", /not a full email address/],
      ["BOSS_SIDE_INBOX", "one@example.com,two@example.com", /holds 2 addresses, not 1/],
      ["BROKERAGE_MAILBOX", "secretword@example.com", /is not a spry\.vc address/],
      ["BROKERAGE_MAILBOX", "secretword@notspry.vc", /is not a spry\.vc address/],
      ["BOSS_EXTRA_OWNER_SENDERS", "secretword@example.com", /holds 1 address, not at least 3/],
      ["BOSS_EXTRA_OWNER_SENDERS", "a@example.com,b@example.com,secretword@westpeek.ventures", /West Peek/],
    ];
    const read: Record<string, (env: object) => unknown> = { BOSS_NOTIFY_TO: ownerGmail, BROKERAGE_MAILBOX: brokerageMailbox, BOSS_SIDE_INBOX: sideInbox };
    for (const [name, value, why] of cases) {
      const problem = settingProblem(name, { [name]: value });
      expect(problem, `${name}=${value}`).toMatch(why);
      const stop = new SettingStop(name, problem!).message;
      expect(stop).toContain(`NAMED STOP [SETTING_MISSING] ${name}`);
      for (const words of [problem!, stop]) expect(words).not.toMatch(/@|secretword|\*\*\*|•/);
      if (read[name]) expect(() => read[name]!({ [name]: value }), `${name}=${value}`).toThrow(SettingStop);
    }
    expect(settingsReport(OWNER_TEST_SETTINGS)).toEqual(OWNER_SETTING_NAMES.map((name) => ({ name, problem: null })));
  });

  it("the list of who may instruct Boss OS: one bad entry never locks her out, West Peek never gets in, none means nobody", () => {
    expect(ownerSenders({ BOSS_EXTRA_OWNER_SENDERS: `typo, ${OWNER_GMAIL},someone@westpeek.ventures,x@mail.joinwestpeek.com` })).toEqual([OWNER_GMAIL]);
    expect(ownerDoorShut(OWNER_GMAIL, OWNER_TEST_SETTINGS)).toBeNull();
    for (const none of ["", undefined, "typo", "someone@westpeek.ventures"]) expect(ownerDoorShut(none, OWNER_TEST_SETTINGS), String(none)).toContain("NAMED STOP [SETTING_MISSING] BOSS_EXTRA_OWNER_SENDERS");
    expect(ownerDoorShut(OWNER_GMAIL, {})).toContain("NAMED STOP [SETTING_MISSING] BOSS_NOTIFY_TO");
  });

  it("a brokerage address is known by its domain, with no setting at all", () => {
    for (const a of [BROKERAGE, "Someone.Else@SPRY.VC ", "x@mail.spry.vc"]) expect(isBrokerageAddress(a), a).toBe(true);
    for (const a of [OWNER_GMAIL, "x@notspry.vc", "x@spry.vc.example.com", "", null]) expect(isBrokerageAddress(a), String(a)).toBe(false);
  });
});

describe("the Worker", () => {
  const bindings = { WP_OS_DB: {}, WP_OS_DOCUMENTS: {}, WP_OS_KV: {} };
  it("the Boss OS mount hands the Worker's own settings to the reader, and nothing falls back to the machine's", () => {
    toBossEnv({ ...bindings, BROKERAGE_MAILBOX: "worker.copy@spry.vc" } as never);
    expect(brokerageMailbox()).toBe("worker.copy@spry.vc");
    toBossEnv(bindings as never);
    expect(() => brokerageMailbox()).toThrow("BROKERAGE_MAILBOX is not set");
  });

  const db = { prepare: () => ({ first: async () => ({ migration: "0001_x" }) }) };
  const health = async (settings: object) => {
    const res = await worker.fetch(new Request("https://boss.example/api/health"), { ...bindings, WP_OS_DB: db, ...settings } as never, { waitUntil() {} } as never);
    const text = await res.text();
    expect(text).not.toContain("@");
    return JSON.parse(text).settings;
  };

  it("/api/health says how many are right and names the rest, with no address in the answer", async () => {
    expect(await health(OWNER_TEST_SETTINGS)).toEqual({ ready: 4, needed: 4, stopped: [] });
    expect(await health({ ...OWNER_TEST_SETTINGS, BROKERAGE_MAILBOX: "x@example.com", BOSS_SIDE_INBOX: "" })).toEqual({ ready: 2, needed: 4, stopped: ["BROKERAGE_MAILBOX", "BOSS_SIDE_INBOX"] });
  });

  it.each([
    [OWNER_GMAIL, "BROKERAGE_MAILBOX"],
    [BROKERAGE, "BOSS_NOTIFY_TO"],
  ])("/api/health marks a required mailbox missing from a well-formed sender list", async (included, missing) => {
    const settings = {
      ...OWNER_TEST_SETTINGS,
      BOSS_EXTRA_OWNER_SENDERS: [included, OWNER_PHONE, "alternate@example.test"].join(","),
    };
    expect(await health(settings)).toEqual({ ready: 3, needed: 4, stopped: [missing] });
  });

  it("no errand is hers while BOSS_NOTIFY_TO is missing", () => {
    const ask = { sender: OWNER_GMAIL, text: "Book me a table Thursday at 8pm: hello@bistro.example.test" };
    expect(errandRefusal(ask)).toBeNull();
    expect(freeErrandRecipient(OWNER_GMAIL, ask.text)).toBe("hello@bistro.example.test");
    vi.stubEnv("BOSS_NOTIFY_TO", "");
    expect(errandRefusal(ask)).toContain("BOSS_NOTIFY_TO is not set");
    expect(freeErrandRecipient(OWNER_GMAIL, ask.text)).toBeNull();
    expect(freeErrandRecipient("", ask.text)).toBeNull();
  });
});

describe("the check before a deploy", () => {
  const allOf = (place: string) => new Set<string>(namesFor(place));
  it("says PRESENT or ABSENT per place, and stops by name when one is absent", () => {
    const good = checkSettings({ places: Object.keys(PLACES), read: allOf, env: OWNER_TEST_SETTINGS });
    expect(stopWords(good)).toBeNull();
    expect(good.lines.join("\n")).toContain("BOSS_EXTRA_OWNER_SENDERS in the vault (3 addresses, right shape)");
    expect(good.lines.join("\n")).not.toContain("@");
    const bad = checkSettings({ places: ["worker", "mail-fanout"], read: (p: string) => (p === "worker" ? allOf(p) : new Set(["OTHER"])) });
    expect(stopWords(bad)).toMatchObject({ code: 1, text: expect.stringContaining("BOSS_SIDE_INBOX in the mail fan-out Worker: is not set") });
  });

  it("a place that does not answer is unknown, never present", () => {
    for (const run of [() => answer("[]", 1), () => answer("not json"), () => { throw new Error("offline"); }]) {
      for (const place of ["worker", "mail-fanout", "cloud"]) expect(namesIn(place, { run, env: {} }), place).toBeNull();
    }
    expect(namesIn("cloud", { env: { GITHUB_ACTIONS: "true" } })).toBeNull();
    expect(stopWords(checkSettings({ places: ["worker"], read: () => null }))).toMatchObject({ code: 2, text: expect.stringContaining("SETTINGS_NOT_READ") });
  });

  it("a vault value of the wrong shape, or a mailbox of hers missing from the owner list, stops it without showing a value", () => {
    const wrong = (env: object) => stopWords(checkSettings({ places: ["vault"], read: () => allOf("vault"), env: { ...OWNER_TEST_SETTINGS, ...env } }))!;
    expect(wrong({ BROKERAGE_MAILBOX: "x@example.com" }).text).toContain("BROKERAGE_MAILBOX in the vault: is not a spry.vc address");
    const off = wrong({ BOSS_NOTIFY_TO: "other@example.com" });
    expect(off.text).toContain("BOSS_NOTIFY_TO in the vault: is not one of the addresses in BOSS_EXTRA_OWNER_SENDERS");
    expect(off.text).not.toContain("other@");
  });

  it("the copy puts each value on stdin only, in every place that reads it", () => {
    const calls: Array<{ line: string; input?: string }> = [];
    const said: string[] = [];
    pushSettings({ env: OWNER_TEST_SETTINGS, run: (cmd, args, input) => { calls.push({ line: [cmd, ...args].join(" "), input }); return answer(); }, say: (l) => { said.push(l); } });
    expect(calls).toHaveLength(namesFor("worker").length + namesFor("mail-fanout").length + namesFor("cloud").length);
    expect([...calls.map((c) => c.line), ...said].join("\n")).not.toContain("@");
    expect(calls.find((c) => c.line.includes("industry-guides-mail-fanout"))).toMatchObject({ input: OWNER_TEST_SETTINGS.BOSS_SIDE_INBOX });
    expect(calls.filter((c) => c.line.endsWith("--env production")).map((c) => c.line.split(" ")[4])).toEqual(namesFor("worker"));
  });

  it("the copy writes nothing when the vault is wrong, and a refused save is a stop", () => {
    const run = vi.fn(() => answer());
    expect(() => pushSettings({ env: { ...OWNER_TEST_SETTINGS, BOSS_SIDE_INBOX: "" }, run, say: () => {} })).toThrow("BOSS_SIDE_INBOX in the vault: is not set");
    expect(run).not.toHaveBeenCalled();
    expect(() => pushSettings({ env: OWNER_TEST_SETTINGS, run: () => answer("", 1), say: () => {} })).toThrow("NAMED STOP [SETTING_NOT_SAVED]");
  });

  /** A PATH whose CLIs only write down what they were asked, and answer a secret list with `names`. Nothing real runs. */
  const fakeClis = (names: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), "settings-"));
    const log = join(dir, "log");
    for (const cli of ["npx", "gh", "npm", "curl", "dig"]) {
      writeFileSync(join(dir, cli), `#!/bin/sh\necho "${cli} $*" >> "${log}"\ncase "$*" in *"secret list"*) printf '%s' '${JSON.stringify(names.map((name) => ({ name })))}';; esac\n`);
      chmodSync(join(dir, cli), 0o755);
    }
    writeFileSync(join(dir, "node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
    chmodSync(join(dir, "node"), 0o755);
    const run = (script: string) => spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CLOUDFLARE_ACCOUNT_ID: "test" } });
    return { run, asked: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
  };
  const SHIPS = /wrangler deploy/;

  it("deploy:production stops before migrations and before any deploy while a Worker lacks one", () => {
    const { run, asked } = fakeClis(OWNER_SETTING_NAMES.filter((n) => n !== "BOSS_EXTRA_OWNER_SENDERS"));
    const r = run("scripts/deploy/production.mjs");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("BOSS_EXTRA_OWNER_SENDERS in the Boss OS Worker: is not set");
    expect(asked()).toContain("secret list");
    expect(asked()).not.toMatch(/migrations|run build/);
    expect(asked()).not.toMatch(SHIPS);
    // With all four in place but another required secret absent, the wiring check stops it just as early.
    const required = requiredSecrets(readRepo().mapping);
    const unwired = fakeClis(required.filter((n) => n !== "BOSS_PASSCODE"));
    const stopped = unwired.run("scripts/deploy/production.mjs");
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toContain("NAMED STOP [PRODUCTION_UNWIRED]");
    expect(stopped.stderr).toContain("secret BOSS_PASSCODE is not on the production Worker");
    expect(unwired.asked()).not.toMatch(/migrations|run build/);
    expect(unwired.asked()).not.toMatch(SHIPS);
    // With everything in place the same run goes past both checks, on to migrations.
    const ok = fakeClis(required);
    ok.run("scripts/deploy/production.mjs");
    expect(ok.asked()).toContain("migrations apply");
  });

  it("the fan-out Worker's own deploy stops while its own secret is absent", () => {
    const { run, asked } = fakeClis(["BOSS_NOTIFY_TO"]);
    const r = run("scripts/deploy/mail-fanout.mjs");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("BOSS_SIDE_INBOX in the mail fan-out Worker: is not set");
    expect(asked()).not.toMatch(SHIPS);
    const ok = fakeClis(["BOSS_SIDE_INBOX"]);
    ok.run("scripts/deploy/mail-fanout.mjs");
    expect(ok.asked()).toMatch(SHIPS);
  });

  it("the GitHub runs are handed every setting they read, and the deploy is told which are there", () => {
    const job = readFileSync(".github/workflows/cloud-job.yml", "utf8");
    const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
    expect(namesFor("cloud")).toEqual(["BOSS_NOTIFY_TO", "BROKERAGE_MAILBOX"]);
    for (const name of namesFor("cloud")) {
      expect(job).toContain(`${name}: \${{ secrets.${name} }}`);
      expect(deploy).toContain(`secrets.${name} != '' && '${name}' || ''`);
    }
    expect([...namesIn("cloud", { env: { GITHUB_ACTIONS: "true", SETTINGS_IN_CLOUD: "BOSS_NOTIFY_TO," } })!]).toEqual(["BOSS_NOTIFY_TO"]);
  });
});

describe("the Mac and cloud jobs stop by name without BROKERAGE_MAILBOX", () => {
  const job = (file: string): Promise<any> => import(/* @vite-ignore */ `../scripts/ops/${file}`);
  it("every list and lookup that needs it", async () => {
    const { calSubjects } = await job("calendar-sync.mjs");
    const { herOwnAddresses, workspaceMailboxes } = await job("meeting-prep.mjs");
    const { loadIdentity, gmailUrl } = await job("interest-grid.mjs");
    const { read } = await job("your-day.mjs");
    const { readBrokerageGoogle } = await job("lib/simone-tools.mjs");
    expect(calSubjects()).toEqual(["sequoia@westpeek.ventures", BROKERAGE]);
    expect(workspaceMailboxes()).toEqual([BROKERAGE, "sequoia@westpeek.ventures"]);
    // B13: the Time-2-Read mailbox was deleted on 21 Dec 2026, so it is no longer one of hers.
    expect(herOwnAddresses()).toEqual([OWNER_GMAIL, "sequoia@westpeek.ventures", BROKERAGE]);
    expect(loadIdentity("/nowhere").addresses).toEqual([BROKERAGE, "sequoia@westpeek.ventures", OWNER_GMAIL]);
    vi.stubEnv("BROKERAGE_MAILBOX", "");
    const stop = "NAMED STOP [SETTING_MISSING] BROKERAGE_MAILBOX is not set";
    for (const f of [calSubjects, workspaceMailboxes, herOwnAddresses, () => loadIdentity("/nowhere"), () => gmailUrl("abc")]) expect(f).toThrow(stop);
    const get = vi.fn();
    await expect(read({ get }, Date.now())).rejects.toThrow(stop);
    expect(get).not.toHaveBeenCalled();
    const fetched = vi.fn();
    expect(await readBrokerageGoogle("/gmail/v1/users/me/messages", async () => true, { fetch: fetched })).toEqual({ ok: false, code: "BROKERAGE_MAILBOX_NOT_SET" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("a mailbox read run outside the vault exits non-zero, so the step after it does not run", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    for (const script of ["scripts/ops/gmail-metadata.mjs", "scripts/ops/holdings-lookup.mjs"]) {
      const r = spawnSync(process.execPath, [script, "Example"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "home-")), GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "bot@example.com", private_key: privateKey }) } });
      expect(r.stderr, script).toContain("NAMED STOP [SETTING_MISSING] BROKERAGE_MAILBOX is not set");
      expect(r.status, script).toBe(1);
    }
  });

  it("her own Gmail is never a person she wrote to", async () => {
    const { recipientsOf } = await job("warm-references.mjs");
    const sent = [{ name: "To", value: `Sam <sam@example.org>, ${OWNER_GMAIL.toUpperCase()}` }];
    expect(recipientsOf(sent)).toEqual(["sam@example.org"]);
    vi.stubEnv("BOSS_NOTIFY_TO", "");
    expect(() => recipientsOf(sent)).toThrow("BOSS_NOTIFY_TO is not set");
  });

  it("an errand is never sent while her own addresses cannot be told apart", async () => {
    const { errandMail, errandPayloadProblems } = await job("notify.mjs");
    const to = (address: string) => errandPayloadProblems(errandMail({ to: address, subject: "Reservation", text: "A table, please." }));
    expect(to(OWNER_PHONE).join()).toContain("addressed to the owner");
    vi.stubEnv("BOSS_EXTRA_OWNER_SENDERS", "");
    expect(to("hello@bistro.example.test").join()).toContain("BOSS_EXTRA_OWNER_SENDERS is not set");
  });

  it("the missing-setting notice becomes an alarm email with the one thing to do", async () => {
    const { alarmNoticeEmail } = await job("task-notices.mjs");
    const mail = alarmNoticeEmail({ kind: "setting_missing", from_name: "Kendra", subject: "A private setting is missing: BROKERAGE_MAILBOX",
      body: "What broke: letters have stopped. The private setting BROKERAGE_MAILBOX is not set.\nWhat was lost: Nothing.\nWhat is being done: Claude has to put the setting back." });
    expect(mail.text).toContain("Ask Claude to put the setting back");
    expect(mail.text).toContain("You are told once a day while it is missing.");
    expect(mail.text).not.toContain("You will hear back on its own thread");
  });
});

it("no screen reads an address setting: the browser code has no import of the reader and no VITE_ copy", () => {
  const client = execFileSync("git", ["ls-files", "src/client"], { encoding: "utf8" }).split("\n").filter((f) => /\.(?:ts|tsx|mjs)$/.test(f));
  expect(client.length).toBeGreaterThan(50);
  const reads = client.filter((f) => /settings\/ownerAddresses|VITE_[A-Z_]*(?:MAILBOX|INBOX|SENDERS|NOTIFY)/.test(readFileSync(f, "utf8")));
  expect(reads).toEqual([]);
});
