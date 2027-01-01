#!/usr/bin/env node
/**
 * Restore drill for the secrets vault: `node scripts/backup/secrets-drill.mjs <folder>`, where <folder> is a
 * restored copy (the opened Mac-Snapshots image, or a scratch folder). It opens the copy's vault with the
 * copy's own key, in memory, and prints how many entries it holds. Never a name, never a value.
 * Run by hand until seq-bin's restore drill is wired to call it. Anything it cannot open is a named stop, never a pass.
 * The vault file must be the encrypted one: a plain-text file under that name stops by name.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openVault } from "../lib/vault-format.mjs";

const VAULT = ".west-peek-os/vault/secrets.vault";
const KEY = "_vault-key/west-peek-os-vault.master-key";

function stop(code, why) {
  console.log(`NAMED STOP [${code}] ${why}`);
  process.exit(1);
}

const folder = process.argv[2];
if (!folder) stop("VAULT_DRILL_USAGE", "say which folder holds the restored copy.");
if (!existsSync(join(folder, VAULT))) stop("VAULT_COPY_MISSING", `the copy has no ${VAULT}.`);
if (!existsSync(join(folder, KEY))) stop("VAULT_KEY_MISSING", `the copy has no ${KEY}.`);

const payload = readFileSync(join(folder, VAULT), "utf8").trim();
// Encrypted output is one run of base64. JSON or NAME=value lines are the secrets themselves.
if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) stop("VAULT_COPY_NOT_ENCRYPTED", "the copy's vault file is not in the encrypted format.");

let entries;
try {
  entries = Object.keys(openVault(Buffer.from(readFileSync(join(folder, KEY), "utf8").trim(), "base64"), payload)).length;
} catch {
  stop("VAULT_COPY_UNREADABLE", "the copy's key does not open the copy's vault.");
}
if (!entries) stop("VAULT_COPY_EMPTY", "the copy's vault opens and holds nothing.");
console.log(`OUTPUT vault restore: ${entries} entries`);
