/**
 * THE TRAINING SETTING ON EVERY ACCOUNT THAT READS PRIVATE TEXT (agents plan step p0-sec, 22.6).
 *
 * Claude Code keeps the account's "help improve Claude" choice in its own config as
 * `groveConfigCache[<accountUuid>].grove_enabled` (true = chats may be used for training; the setting
 * itself is described at https://code.claude.com/docs/en/data-usage). The cache is read, never written.
 * Unknown is never a pass. ChatGPT and Google keep theirs on the account only, with nothing on this Mac
 * to read: they are named on every run's line as not read, and are not put on the credential register,
 * where they would sit as a card nobody could ever clear.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** An "off" older than this is not believed: the setting can be changed on the web at any time. */
export const FRESH_MS = 7 * 86400_000;

const CLAUDE_ACCOUNTS = [
  { id: "cred_training_claude", file: ".claude.json" },
  { id: "cred_training_claude_wp", file: ".claude-wp/.claude.json" },
];
export const NOT_READABLE_HERE = ["ChatGPT", "Google Gemini"];

/** One Claude config file to a verdict. `text` is null when the file could not be read. */
export function claudeTrainingState(text, now) {
  if (text === null) return { state: "unknown", detail: "The Claude config file could not be read on this machine." };
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return { state: "unknown", detail: "The Claude config file is not readable JSON." };
  }
  const entry = config?.groveConfigCache?.[config?.oauthAccount?.accountUuid];
  if (entry?.grove_enabled === true) return { state: "dead", detail: "Training is ON for this account." };
  if (entry?.grove_enabled !== false) return { state: "unknown", detail: "Claude Code has not recorded the training setting for the signed-in account." };
  const age = now - Number(entry.timestamp);
  // Five minutes of clock drift; anything further ahead would stay "fresh" for ever.
  if (!(age <= FRESH_MS && age >= -5 * 60_000)) return { state: "unknown", detail: "The last reading of the training setting is more than 7 days old, or dated in the future." };
  return { state: "live", detail: "Training is off for this account." };
}

export function probeTraining({ home = homedir(), now = Date.now(), read = (file) => readFileSync(file, "utf8") } = {}) {
  const configs = CLAUDE_ACCOUNTS.map(({ id, file }) => {
    let text = null;
    try {
      text = read(join(home, file));
    } catch {
      // Stays null: unreadable is unknown.
    }
    return { id, text, account: accountOf(text) };
  });
  return configs.map(({ id, text, account }) => {
    const reading = claudeTrainingState(text, now);
    // Two configs on one login: one account was read twice and the other not at all, so neither can be "off". "On" stays red.
    if (reading.state === "live" && account && configs.some((c) => c.id !== id && c.account === account)) {
      return { id, state: "unknown", detail: "Both Claude configs are signed in to the same account, so the other account was not read." };
    }
    return { id, ...reading };
  });
}

function accountOf(text) {
  try {
    return JSON.parse(text)?.oauthAccount?.accountUuid || null;
  } catch {
    return null;
  }
}

export const isTrainingProbe = (p) => String(p?.id ?? "").startsWith("cred_training_");
