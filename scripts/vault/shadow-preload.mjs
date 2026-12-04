/**
 * SHADOW MODE'S WITNESS (4 Dec 2026). `vault:run` in shadow mode starts every node child with
 * `--import` of this file. It watches `process.env` and, at exit, appends ONE line (names only) to the
 * shadow log for each vault name the job read that its list in job-secrets.json does not hold. That is
 * the name enforce mode would have taken away, found on a real run before anything is taken away.
 *
 * It never changes what the job sees and never throws: any fault here is swallowed so a job cannot
 * break because of it. Grandchild node processes inherit NODE_OPTIONS and are watched the same way.
 */
import { appendFileSync, readFileSync } from "node:fs";

try {
  const log = process.env.VAULT_SHADOW_LOG;
  const key = process.env.VAULT_SHADOW_JOB ?? "";
  const allowed = new Set((process.env.VAULT_SHADOW_ALLOWED ?? "").split(",").filter(Boolean));
  const listed = process.env.VAULT_SHADOW_LISTED === "1";
  let vaultNames = new Set();
  try {
    vaultNames = new Set(JSON.parse(readFileSync(process.env.VAULT_SHADOW_MANIFEST, "utf8")).keyNames ?? []);
  } catch {
    /* no manifest: nothing to watch */
  }
  if (log && vaultNames.size) {
    const unlisted = new Set();
    // A bulk copy ({...process.env}, a child's spawn) enumerates every key and then reads each one:
    // that is not the job reading a secret, so reads in the same tick as an enumeration are not noted.
    // The child it starts is watched by its own copy of this file.
    let bulk = false;
    const target = process.env;
    // Only a name the job really holds now: one it never had (a West Peek key) is not taken away by enforce.
    const note = (p) => {
      if (!bulk && typeof p === "string" && vaultNames.has(p) && !allowed.has(p) && Object.prototype.hasOwnProperty.call(target, p)) unlisted.add(p);
    };
    process.env = new Proxy(target, {
      get(t, p, r) { note(p); return Reflect.get(t, p, r); },
      has(t, p) { note(p); return Reflect.has(t, p); },
      ownKeys(t) {
        if (!bulk) { bulk = true; queueMicrotask(() => { bulk = false; }); }
        return Reflect.ownKeys(t);
      },
    });
    process.on("exit", () => {
      try {
        if (unlisted.size === 0) return;
        const line = { at: new Date().toISOString(), job: key, listed, pid: process.pid, script: process.argv[1] ?? null, read_unlisted: [...unlisted].sort() };
        appendFileSync(log, JSON.stringify(line) + "\n", { mode: 0o600 });
      } catch {
        /* never fail the job */
      }
    });
  }
} catch {
  /* never fail the job */
}
