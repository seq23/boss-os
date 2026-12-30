/**
 * HER PRIVATE ADDRESSES ARE SETTINGS, NEVER SOURCE (finding #815, 13 Dec 2026). This repo is public.
 *
 * Every job, Worker and test that needs one of her addresses reads it HERE, by the setting's name:
 *   on the Mac and on GitHub   process.env (the vault through `vault:run`; the `reviewed-main` secrets);
 *   on a Worker                the Worker's own secrets, handed over once by `useSettings(env)`
 *                              (bossMount.ts `toBossEnv`, the one seam every Boss OS request, email and cron crosses).
 *
 * No setting is a NAMED STOP that names the setting. There is no address to fall back to, and no message,
 * error or log written here ever carries a value. `npm run settings:check` says which are in place.
 */

/** The only four. `count` is how many addresses a right value holds (`atLeast` for the list). */
export const OWNER_SETTINGS = Object.freeze({
  /** Her personal Gmail: where her mail goes, and the one sender who can make an errand. */
  BOSS_NOTIFY_TO: Object.freeze({ count: 1, places: Object.freeze(["vault", "worker", "cloud"]) }),
  /** WHO MAY INSTRUCT BOSS OS: the whole list, personal Gmail, brokerage mailbox and iPhone mail. Empty = nobody. */
  BOSS_EXTRA_OWNER_SENDERS: Object.freeze({ count: 3, atLeast: true, places: Object.freeze(["vault", "worker"]) }),
  /** The brokerage mailbox. Read-only, and refused for every other business. */
  BROKERAGE_MAILBOX: Object.freeze({ count: 1, domain: "spry.vc", places: Object.freeze(["vault", "worker"]) }),
  /** The side-accounts inbox: Monique's test sends, and the first stop of the Industry Guides mail fan-out. */
  BOSS_SIDE_INBOX: Object.freeze({ count: 1, places: Object.freeze(["vault", "worker", "mail-fanout"]) }),
});
export const OWNER_SETTING_NAMES = Object.freeze(Object.keys(OWNER_SETTINGS));

/** A missing or misshapen setting. The message names the setting and what is wrong, never what it holds. */
export class SettingStop extends Error {
  constructor(name, problem) {
    super(`NAMED STOP [SETTING_MISSING] ${name} ${problem}. Nothing was guessed. Run npm run settings:check in boss-os to see where it must be set.`);
    this.name = "SettingStop";
    this.setting = name;
  }
}

let workerSettings = null;
/** A Worker hands its own secrets over once per request; only the names above are kept. */
export function useSettings(env) {
  workerSettings = env ? Object.fromEntries(OWNER_SETTING_NAMES.map((name) => [name, env[name]])) : null;
}
const source = () => workerSettings ?? (typeof process === "undefined" ? {} : process.env ?? {});

// A masked address (s•••@, s***@) is not an address: it would compare equal to nothing and refuse her own mail.
const ADDRESS = /^[^\s@<>,;:"'*•…]+@[^\s@<>,;:"'*•…]+\.[^\s@<>,;:"'*•…]+$/;
const entries = (raw) => String(raw ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  .map((s) => (/<([^<>]+)>$/.exec(s)?.[1] ?? s).trim().toLowerCase());

/** The addresses in a comma list: trimmed, lower-cased, once each; blanks and anything that is not an address dropped. */
export function addressList(raw) {
  return [...new Set(entries(raw).filter((a) => ADDRESS.test(a)))];
}

/** What is wrong with a setting's value, in words that never quote it, or null when it is right. */
export function settingProblem(name, env = source()) {
  const rule = OWNER_SETTINGS[name];
  if (!rule) return "is not one of the owner's address settings";
  const all = entries(env?.[name]);
  if (!all.length) return "is not set";
  const good = addressList(env[name]);
  if (all.some((a) => !ADDRESS.test(a))) return "holds something that is not a full email address";
  if (rule.atLeast ? good.length < rule.count : good.length !== rule.count) {
    return `holds ${good.length} address${good.length === 1 ? "" : "es"}, not ${rule.atLeast ? "at least " : ""}${rule.count}`;
  }
  if (rule.atLeast && good.some((a) => FUND.test(a))) return "holds a West Peek address, which never instructs Boss OS";
  if (rule.domain && !good.every((a) => a.endsWith(`@${rule.domain}`))) return `is not a ${rule.domain} address`;
  return null;
}

/** One address, or a NAMED STOP. */
function one(name, env) {
  const problem = settingProblem(name, env);
  if (problem) throw new SettingStop(name, problem);
  return addressList(env[name])[0];
}
export const ownerGmail = (env = source()) => one("BOSS_NOTIFY_TO", env);
export const brokerageMailbox = (env = source()) => one("BROKERAGE_MAILBOX", env);
export const sideInbox = (env = source()) => one("BOSS_SIDE_INBOX", env);

/** Her personal Gmail when it is known, else null: only for a check that then refuses or says so itself. */
export const ownerGmailIfSet = (env = source()) => (settingProblem("BOSS_NOTIFY_TO", env) ? null : ownerGmail(env));

/** WHO MAY INSTRUCT BOSS OS, as a list. Empty with no setting, and then every caller refuses everyone. */
export const ownerSenders = (env = source()) => senderList(env?.BOSS_EXTRA_OWNER_SENDERS);

/* HER WEST PEEK ADDRESS IS NEVER ON THE LIST, whatever the setting holds (her ruling, 12 Sep 2026: intake/mail.mjs). */
const FUND = /@(?:[a-z0-9-]+\.)*(?:westpeek\.ventures|joinwestpeek\.com)$/;
/** An owner-senders value as the list that counts. Any well-formed address on it counts, so one bad entry never locks her out. */
export const senderList = (raw) => addressList(raw).filter((a) => !FUND.test(a));

/** Why nobody can be recognised right now, or null. The intake, the mail alarm and the console door all ask this. */
export function ownerDoorShut(senders, env = source()) {
  if (!senderList(senders).length) return new SettingStop("BOSS_EXTRA_OWNER_SENDERS", settingProblem("BOSS_EXTRA_OWNER_SENDERS", { BOSS_EXTRA_OWNER_SENDERS: senders }) ?? "is not set").message;
  const gmail = settingProblem("BOSS_NOTIFY_TO", env);
  return gmail ? new SettingStop("BOSS_NOTIFY_TO", gmail).message : null;
}

/** The brokerage mailbox is known by its domain, so it stays refused elsewhere even while the setting is missing. */
export const isBrokerageAddress = (address) => /@(?:[a-z0-9-]+\.)*spry\.vc$/i.test(String(address ?? "").trim());

/*
 * THE SCHEDULED CLOUD RUNS NEVER TOUCH THE BROKERAGE MAILBOX OR CALENDAR (30 Dec 2026). GitHub Actions and the
 * jobs runner set BOSS_OS_CLOUD_RUN; the script that would ask Google for spry.vc access stops here, before
 * the request. The setting itself is not in the cloud either, so a run there has no address to ask with.
 */
export const inCloudRun = (env = typeof process === "undefined" ? {} : process.env ?? {}) => env.BOSS_OS_CLOUD_RUN === "1";

export function refuseBrokerageInCloud(subject, env) {
  if (inCloudRun(env) && isBrokerageAddress(subject)) {
    throw new Error("NAMED STOP [BROKERAGE_MAC_ONLY] a spry.vc mailbox or calendar is read on her Mac only, never in a cloud run.");
  }
}

/** The brokerage mailbox, or null in a scheduled cloud run, which does its other work without it. */
export const brokerageMailboxHere = (env = source()) => (inCloudRun(env) ? null : brokerageMailbox(env));

/** A configured mailbox that must also appear on the owner sender list. */
export function ownerSenderMembershipProblem(name, env = source()) {
  if (name !== "BOSS_NOTIFY_TO" && name !== "BROKERAGE_MAILBOX") return null;
  if (settingProblem(name, env) || ownerSenders(env).includes(addressList(env[name])[0])) return null;
  return "is not one of the addresses in BOSS_EXTRA_OWNER_SENDERS, so mail from it would be refused";
}

/** Every setting with what is wrong with it (null = right). Names and words only. */
export function settingsReport(env = source(), names = OWNER_SETTING_NAMES) {
  return names.map((name) => ({ name, problem: settingProblem(name, env) }));
}
