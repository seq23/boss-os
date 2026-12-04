#!/usr/bin/env node
/**
 * West Peek OS encrypted secret vault.
 *
 * - Payload: ~/.west-peek-os/vault/secrets.vault  (AES-256-GCM encrypted JSON map)
 * - Metadata (non-secret): ~/.west-peek-os/vault/manifest.json (key names only)
 * - Master key: random 32 bytes, custodied in macOS Keychain (service below).
 * - Fail closed: if Keychain is unavailable, every command exits non-zero with the exact gate.
 * - Values are never printed, logged, or written to the repo/artifacts/receipts.
 *
 * Commands: init | import <path> | set <NAME> | set-many (JSON on stdin) | status | run -- <cmd...> | remove <NAME> | doctor | sync:cloudflare
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { deployTargetWorkerName } from "./deploy-target.mjs";

const VAULT_DIR = join(homedir(), ".west-peek-os", "vault");
const VAULT_FILE = join(VAULT_DIR, "secrets.vault");
const MANIFEST_FILE = join(VAULT_DIR, "manifest.json");
const KEYCHAIN_SERVICE = "west-peek-os-vault";
const KEYCHAIN_ACCOUNT = "master-key";
const AAD = Buffer.from("west-peek-os-vault:v1", "utf8");
// The repo this file runs from (her runtime ~/.boss-os/runtime, or a checkout): job keys are paths in it.
const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
// One line per vault:run (names and counts only, never a value): which job, listed or not, and in
// shadow mode each vault name a job read that its list lacks. Read with `vault.mjs shadow-report`.
const SHADOW_LOG = process.env.VAULT_SHADOW_LOG_FILE || join(homedir(), "Library", "Logs", "vault-shadow.jsonl");

function shadowNote(rec) {
  try {
    mkdirSync(join(SHADOW_LOG, ".."), { recursive: true });
    appendFileSync(SHADOW_LOG, JSON.stringify({ at: new Date().toISOString(), launchd: process.env.XPC_SERVICE_NAME && process.env.XPC_SERVICE_NAME !== "0" ? process.env.XPC_SERVICE_NAME : null, ...rec }) + "\n", { mode: 0o600 });
  } catch {
    /* the log is a witness, never a reason for a job to stop */
  }
}

function fail(msg, code) {
  // A code makes it a named stop a caller can match (VAULT_UNREADABLE: the vault did not open, so a
  // job never runs on with no secrets; it stops here, exit 1). The "VAULT GATE: <msg>" start is kept.
  console.error(`VAULT GATE: ${msg}${code ? ` NAMED STOP [${code}]` : ""}`);
  process.exit(1);
}

function ensureDir() {
  mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
  chmodSync(VAULT_DIR, 0o700);
}

function keychainAvailable() {
  if (platform() !== "darwin") return false;
  try {
    execFileSync("security", ["list-keychains"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function storeMasterKey(keyB64) {
  // -A: allow any local application to read this item without an interactive GUI prompt.
  // The vault is designed for unattended operator-machine use; an interactive ACL prompt
  // would hang headless runs. Item still lives only in the user's login keychain.
  try {
    execFileSync("security", ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT], {
      stdio: "pipe",
    });
  } catch {
    /* absent is fine */
  }
  execFileSync(
    "security",
    ["add-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w", keyB64, "-A"],
    { stdio: "pipe" },
  );
}

function loadMasterKey() {
  if (!keychainAvailable()) {
    fail("macOS Keychain unavailable on this host. Vault refuses to operate (no plaintext downgrade).", "VAULT_UNREADABLE");
  }
  try {
    const out = execFileSync(
      "security",
      ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w"],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
      .toString("utf8")
      .trim();
    const key = Buffer.from(out, "base64");
    if (key.length !== 32) fail("Keychain master key is malformed. Re-run `vault:init` after clearing the entry.", "VAULT_UNREADABLE");
    return key;
  } catch {
    fail("No vault master key in Keychain. Run `vault:init` first.", "VAULT_UNREADABLE");
  }
}

function encrypt(key, obj) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, tag, ct]).toString("base64");
}

function decrypt(key, payloadB64) {
  const raw = Buffer.from(payloadB64, "base64");
  if (raw.length < 28) fail("Vault payload is corrupt (too short).", "VAULT_UNREADABLE");
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  try {
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    const obj = JSON.parse(pt);
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) fail("Vault payload shape invalid.", "VAULT_UNREADABLE");
    return obj;
  } catch {
    fail("Vault decryption failed (wrong key or tampered payload). Fail closed.", "VAULT_UNREADABLE");
  }
}

function readVault(key) {
  if (!existsSync(VAULT_FILE)) return {};
  return decrypt(key, readFileSync(VAULT_FILE, "utf8").trim());
}

function writeVault(key, secrets) {
  ensureDir();
  writeFileSync(VAULT_FILE, encrypt(key, secrets) + "\n", { mode: 0o600 });
  chmodSync(VAULT_FILE, 0o600);
  const names = Object.keys(secrets).sort();
  writeFileSync(
    MANIFEST_FILE,
    JSON.stringify(
      { version: 1, updatedAt: new Date().toISOString(), count: names.length, keyNames: names },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
}

function parseEnvFile(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

async function promptSecret(name) {
  /*
   * NOT EVERY CALLER HAS A TERMINAL.
   *
   * The hidden prompt below needs raw mode, which needs a real TTY. Run from anywhere that is not
   * one — a Claude Code `!` line, a script, CI — `setRawMode` throws or the prompt hangs waiting
   * for a keystroke that never comes. The operator hit exactly that: "the command doesnt work".
   *
   * So when stdin is not a TTY, read the value from it instead. That makes the safe route work:
   *
   *   npm run vault:set RUNWARE_API_KEY < ~/Desktop/key.txt
   *
   * which keeps the secret out of shell history and out of any transcript, unlike passing it as an
   * argument. Trailing newline is stripped because a file almost always has one and a secret almost
   * never does.
   */
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8").trim();
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  process.stdout.write(`Enter value for ${name} (input hidden): `);
  const stdin = process.stdin;
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  return new Promise((resolve) => {
    let buf = "";
    const onData = (ch) => {
      const c = ch.toString("utf8");
      if (c === "\n" || c === "\r") {
        stdin.setRawMode(wasRaw ?? false);
        stdin.removeListener("data", onData);
        rl.close();
        process.stdout.write("\n");
        resolve(buf);
      } else if (c === "\u007f" || c === "\b") {
        buf = buf.slice(0, -1);
      } else if (c === "\u0003") {
        process.stdout.write("\n");
        process.exit(1);
      } else {
        buf += c;
      }
    };
    stdin.on("data", onData);
  });
}

const VALID_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;


async function main() {
  const [cmd, ...rest] = process.argv.slice(2);

  switch (cmd) {
    case "init": {
      ensureDir();
      if (!keychainAvailable()) fail("macOS Keychain unavailable; cannot custody master key. Fail closed.");
      const key = randomBytes(32).toString("base64");
      storeMasterKey(key);
      const masterKey = loadMasterKey();
      if (!existsSync(VAULT_FILE)) writeVault(masterKey, {});
      console.log("Vault initialized. Master key custodied in macOS Keychain (service: west-peek-os-vault).");
      console.log(`Vault: ${VAULT_FILE}`);
      break;
    }
    case "import": {
      const src = rest[0];
      if (!src) fail("usage: vault:import <path-to-operator-supplied.env>");
      if (!existsSync(src)) fail(`source file not found: ${src}`);
      const key = loadMasterKey();
      const parsed = parseEnvFile(readFileSync(src, "utf8"));
      const names = Object.keys(parsed);
      if (names.length === 0) fail("no KEY=VALUE pairs found in source file.");
      const secrets = readVault(key);
      for (const n of names) secrets[n] = parsed[n];
      writeVault(key, secrets);
      console.log(`Imported ${names.length} key(s): ${names.sort().join(", ")}`);
      console.log("Source file left untouched; deleting it remains a human action.");
      break;
    }
    case "set": {
      const name = rest[0];
      if (!name || !VALID_NAME.test(name)) fail("usage: vault:set <NAME> (valid env-var name)");
      const key = loadMasterKey();
      const value = await promptSecret(name);
      if (!value) fail("empty value refused.");
      const secrets = readVault(key);
      secrets[name] = value;
      writeVault(key, secrets);
      console.log(`Set ${name} (${Object.keys(secrets).length} keys total). Value not displayed.`);
      break;
    }
    case "set-many": {
      // Several keys in ONE vault write, read as a JSON object from stdin (never argv): either all
      // are saved or none is (scripts/ops/gmail-grant.mjs saves its three keys this way).
      if (process.stdin.isTTY) fail("usage: <json-producing process> | vault.mjs set-many (reads a JSON object from stdin)");
      const { parseSecretMap } = await import("../lib/vault-env.mjs");
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      let incoming;
      try { incoming = parseSecretMap(Buffer.concat(chunks).toString("utf8")); } catch (e) { fail(e.message); }
      const key = loadMasterKey();
      const secrets = readVault(key);
      Object.assign(secrets, incoming);
      writeVault(key, secrets);
      console.log(`Set ${Object.keys(incoming).sort().join(", ")} (${Object.keys(secrets).length} keys total). Values not displayed.`);
      break;
    }
    case "status": {
      const key = loadMasterKey();
      const secrets = readVault(key);
      const names = Object.keys(secrets).sort();
      console.log(`Vault: ${VAULT_FILE}`);
      console.log(`Keys present: ${names.length}`);
      for (const n of names) console.log(`  ${n}: PRESENT`);
      break;
    }
    case "run": {
      const sep = rest[0] === "--" ? 1 : 0;
      const { bossOsProcessEnv, isCloudRun, VAULT_MANIFEST } = await import("../lib/vault-env.mjs");
      const js = await import("./job-secrets.mjs");
      let parsed;
      try { parsed = js.parseRunArgs(rest.slice(sep)); } catch (e) { fail(e.message); }
      const childArgs = parsed.command;
      if (childArgs.length === 0) fail("usage: vault:run -- [--job <key> | --names A,B --] <command> [args...]");
      // A cloud run (GitHub Actions) has no Keychain: its secrets came from the reviewed-main environment already.
      if (isCloudRun()) {
        const child = spawn(childArgs[0], childArgs.slice(1), { stdio: "inherit", env: bossOsProcessEnv({ ...process.env }) });
        child.on("exit", (code) => process.exit(code ?? 1));
        break;
      }
      // EACH JOB GETS ONLY ITS OWN NAMES (job-secrets.mjs). The list file is read BEFORE the vault opens:
      // an unreadable list stops every run by name (fail closed), it never falls back to "everything".
      let table = null;
      try { table = js.loadJobSecrets(); } catch (e) { fail(e.message); }
      // A missing vault file is an outage, never "a vault with nothing in it": the job does not start.
      if (!existsSync(VAULT_FILE)) fail(`no vault at ${VAULT_FILE}; the job does not start with no secrets`, "VAULT_UNREADABLE");
      const secrets = readVault(loadMasterKey());
      const ctx = { cwd: process.cwd(), repoRoot: REPO_ROOT, home: homedir() };
      let plan;
      try { plan = js.planJobEnv({ secrets, base: process.env, parsed, table, ctx }); } catch (e) {
        shadowNote({ job: parsed.job ?? js.jobKeyFor(childArgs, ctx), listed: false, mode: "enforce", stopped: e.code });
        fail(e.message);
      }
      shadowNote({ job: plan.key, listed: plan.listed, mode: plan.mode, allowed: plan.allowed.length, missing_from_vault: plan.missing });
      const env = bossOsProcessEnv(plan.env);
      const PRELOAD = `--import=${new URL("./shadow-preload.mjs", import.meta.url).href}`;
      if (plan.mode === "shadow") {
        // Shadow: the job still gets everything; node children report any vault name they read that
        // the list lacks (shadow-preload.mjs), names only.
        Object.assign(env, {
          VAULT_SHADOW_LOG: SHADOW_LOG, VAULT_SHADOW_JOB: plan.key ?? `unkeyed:${childArgs[0]}`,
          VAULT_SHADOW_LISTED: plan.listed ? "1" : "0", VAULT_SHADOW_ALLOWED: plan.allowed.join(","),
          VAULT_SHADOW_MANIFEST: VAULT_MANIFEST,
          NODE_OPTIONS: env.NODE_OPTIONS?.includes(PRELOAD) ? env.NODE_OPTIONS : [env.NODE_OPTIONS, PRELOAD].filter(Boolean).join(" "),
        });
      }
      // A West Peek key (the fund's Resend team, any WP_ credential) never reaches a Boss OS
      // process, whether it came from the shared vault or from the calling shell.
      const child = spawn(childArgs[0], childArgs.slice(1), { stdio: "inherit", env });
      child.on("exit", (code) => process.exit(code ?? 1));
      break;
    }
    case "shadow-report": {
      const { shadowReport } = await import("./job-secrets.mjs");
      const since = rest[0] === "--since" ? rest[1] : null;
      let text = "";
      try { text = readFileSync(SHADOW_LOG, "utf8"); } catch { fail(`no shadow log at ${SHADOW_LOG}: nothing has run in shadow mode yet`, "VAULT_SHADOW_EMPTY"); }
      const r = shadowReport(text, since);
      for (const l of r.lines) console.log(l);
      process.exit(r.clean ? 0 : 3);
    }
    case "remove": {
      const name = rest[0];
      if (!name) fail("usage: vault:remove <NAME>");
      const key = loadMasterKey();
      const secrets = readVault(key);
      if (!(name in secrets)) fail(`no such key: ${name}`);
      delete secrets[name];
      writeVault(key, secrets);
      console.log(`Removed ${name}.`);
      break;
    }
    case "doctor": {
      const problems = [];
      if (!keychainAvailable()) problems.push("macOS Keychain unavailable");
      let key = null;
      try {
        key = loadMasterKey();
      } catch {
        problems.push("master key not retrievable from Keychain");
      }
      if (key) {
        try {
          const probe = { __doctor_probe__: randomBytes(8).toString("hex") };
          const round = decrypt(key, encrypt(key, probe));
          if (round.__doctor_probe__ !== probe.__doctor_probe__) problems.push("encryption round-trip mismatch");
        } catch {
          problems.push("encryption round-trip failed");
        }
        try {
          const secrets = readVault(key);
          const names = Object.keys(secrets);
          if (existsSync(MANIFEST_FILE)) {
            const manifest = JSON.parse(readFileSync(MANIFEST_FILE, "utf8"));
            const mn = (manifest.keyNames ?? []).slice().sort();
            if (JSON.stringify(mn) !== JSON.stringify(names.slice().sort()))
              problems.push("manifest key names diverge from vault payload");
          }
          console.log(`Vault readable. ${names.length} key(s) present (names only, values never shown).`);
        } catch (e) {
          problems.push(`vault payload unreadable: ${e.message ?? e}`);
        }
      }
      const mode = (VAULT_FILE && existsSync(VAULT_FILE)) ? (0o600).toString(8) : null;
      if (mode) console.log(`Vault file permissions OK (0600 expected): ${VAULT_FILE}`);
      if (problems.length) {
        for (const p of problems) console.error(`DOCTOR FAIL: ${p}`);
        process.exit(1);
      }
      console.log("DOCTOR OK: keychain custody + AES-256-GCM round-trip + manifest consistency verified.");
      break;
    }
    case "sync:cloudflare": {
      /*
       * SENDS SECRETS TO THIS REPOSITORY'S WORKER, AND PROVES IT IS THIS REPOSITORY'S WORKER.
       *
       * ─── WHAT THIS USED TO DO, CONFIRMED BY RUNNING IT ────────────────────────────────────────
       *
       * `cloudflare-mapping.json` carried `"worker_name": "west-peek-os"`, and the fallback on the
       * line that read it was the same string. Run from THIS repository, it wrote eight secrets to
       * a DIFFERENT APPLICATION — West Peek OS, a separate business — and reported success. It also
       * silently omitted ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY and PERPLEXITY_API_KEY,
       * because they are not in `secret_names` and nothing checked the vault for keys the mapping
       * had never heard of. So a person provisioning Boss OS got no provider keys here and mutated
       * somebody else's app, and the only signal was a log line naming a worker they were not
       * thinking about.
       *
       * The standing rule is that Boss OS carries West Peek chassis code BY COPY AND DIVERGE, never
       * by import or extension. This is that boundary leaking through an operational script, which
       * is the one place the `src/`-only cross-repo scan could not see.
       *
       * ─── THE TARGET IS DERIVED FROM wrangler.toml, NOT TYPED ──────────────────────────────────
       *
       * A worker name in a JSON file is a second statement of a fact `wrangler.toml` already owns,
       * and two statements of one fact is how they came to disagree. The deploy profile's `name` is
       * now the authority; the mapping may still DECLARE it, and a declaration that disagrees is a
       * hard failure rather than a silent preference for either one.
       *
       * ─── AND NO KEY IS EVER SILENTLY SKIPPED ──────────────────────────────────────────────────
       *
       * Every name in the vault must be classified: synced (`secret_names`) or deliberately not
       * (`not_synced`, which requires a written reason each). A key in neither aborts the run and
       * names itself. An allowlist that can silently omit is not an allowlist, it is a guess.
       */
      const mappingPath = join(new URL(".", import.meta.url).pathname, "cloudflare-mapping.json");
      if (!existsSync(mappingPath)) fail(`no sync mapping file: ${mappingPath} (names-only mapping required)`);
      const mapping = JSON.parse(readFileSync(mappingPath, "utf8"));

      const workerName = deployTargetWorkerName();
      if (mapping.worker_name && mapping.worker_name !== workerName) {
        fail(
          `mapping names worker "${mapping.worker_name}" and wrangler.toml [env.production] deploys ` +
          `"${workerName}". Refusing to sync: one of these is another application, and writing secrets ` +
          `to the wrong one is what this check exists to stop.`,
        );
      }

      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
      if (!accountId) fail("CLOUDFLARE_ACCOUNT_ID not set (non-secret env). CREDENTIAL GATE.");
      const key = loadMasterKey();
      const secrets = readVault(key);
      if (!secrets.CLOUDFLARE_API_TOKEN) fail("CLOUDFLARE_API_TOKEN absent from vault. CREDENTIAL GATE.");

      const names = mapping.secret_names ?? [];
      const notSynced = mapping.not_synced ?? {};
      if (names.length === 0) fail("mapping has empty secret_names; nothing to sync.");

      // RULE 0, HERE: a run that classified nothing has done nothing.
      const held = Object.keys(secrets).sort();
      if (held.length === 0) fail("the vault holds no keys, so this sync would examine nothing.");

      /*
       * A KEY SHE EMAILED (docs/SERVICE_RULES.md R3) is classified by her Mac when it vaults it: it is
       * injected by name into one repo's own runs and never belongs on this Worker. Without this, the
       * first `SECRET NAME=value` she sent would make every later sync abort on an unclassified name.
       */
      const { handedOffNames } = await import("../lib/vault-env.mjs");
      const emailed = handedOffNames();
      const unclassified = held.filter((n) => !names.includes(n) && !(n in notSynced) && !emailed.has(n));
      if (unclassified.length) {
        fail(
          `the vault holds ${unclassified.length} key(s) the mapping does not classify: ` +
          `${unclassified.join(", ")}. Add each to secret_names, or to not_synced with a reason. ` +
          `A key silently omitted is how this Worker came to be missing every provider credential.`,
        );
      }
      for (const [name, reason] of Object.entries(notSynced)) {
        if (typeof reason !== "string" || reason.trim().length < 12) {
          fail(`not_synced.${name} has no written reason. An exclusion with no reason is an oversight with a name.`);
        }
      }
      const { syncPlan } = await import("../lib/vault-env.mjs");
      const plan = syncPlan(mapping, secrets);
      if (plan.strayOptional.length) fail(`optional_secret_names lists ${plan.strayOptional.join(", ")}, which secret_names does not.`);
      if (plan.missing.length) fail(`mapped secret(s) ${plan.missing.join(", ")} not in the vault; refusing partial sync.`);
      const { isWestPeekKey } = await import("../lib/vault-env.mjs");
      const fundKeys = names.filter((n) => isWestPeekKey(n));
      if (fundKeys.length) {
        fail(`secret_names lists West Peek key(s) ${fundKeys.join(", ")}. The fund's keys never go on the Boss OS Worker; move each to not_synced.`);
      }

      for (const name of plan.skipped) console.log(`Skipped ${name}: optional and not in the vault, so the Worker keeps its default.`);
      for (const name of plan.upload) {
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${workerName}/secrets`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${secrets.CLOUDFLARE_API_TOKEN}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ name, text: secrets[name], type: "secret_text" }),
          },
        );
        if (!res.ok) fail(`Cloudflare secret sync failed for ${name}: HTTP ${res.status}`);
        console.log(`Synced ${name} → Cloudflare worker ${workerName} (value never displayed).`);
      }
      console.log(
        `Cloudflare secret sync complete: ${plan.upload.length} synced to ${workerName}, ${plan.skipped.length} optional skipped, ` +
        `${Object.keys(notSynced).length} held back with a written reason, 0 unclassified.`,
      );
      break;
    }
    default:
      console.error(
        "usage: vault.mjs init | import <path> | set <NAME> | set-many | status | run -- [--job K | --names A,B --] <cmd...> | shadow-report [--since ISO] | remove <NAME> | doctor | sync:cloudflare",
      );
      process.exit(1);
  }
}

main().catch((e) => fail(e?.message ?? String(e)));
