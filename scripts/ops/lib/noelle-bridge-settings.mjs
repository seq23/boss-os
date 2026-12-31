/**
 * HER SETTINGS FOR A BRIDGE RUN (Agent Bridge design 10): her ordinary rendered settings, narrowed. Words an outside
 * agent wrote are read only in such a run, so it is held by what it can reach, never by reading the words: no Agent,
 * WebFetch or WebSearch, no network from the sandbox (her broker client talks over one Unix socket), nothing of
 * ~/Work/noelle (owner-notes.md, HANDOFF.md, private/, playbooks, recipes), writes only in this run's folder, and no
 * action-log or reply hooks (a bridge run is recorded in the bridge tables only). Built from the ordinary file, so a
 * deny added there holds here too.
 *
 *   node scripts/ops/lib/noelle-bridge-settings.mjs <rendered settings.json> <run-folder name> <socket>   prints the narrowed one
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The hooks that stay: her guard and the Mac's command guard. Everything else records or reads her ordinary work. */
const KEPT_HOOKS = ["noelle-guard.mjs", "command-guard.mjs"];

export function bridgeSettings(base, run, sock) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(run ?? ""))) throw new Error("a run folder name is needed");
  if (!/\/\.boss-os\/noelle\/b-[0-9a-f]{10}\.sock$/.test(String(sock ?? ""))) throw new Error("this run's own broker socket is needed");
  const sandbox = base?.sandbox;
  const paths = sandbox?.filesystem;
  if (sandbox?.enabled !== true || !Array.isArray(paths?.denyRead) || !paths.denyRead.includes("~/")) throw new Error("her ordinary settings carry no sandbox to narrow");
  const runDir = `~/.boss-os/noelle/runs/${run}`;
  const home = String(base.env?.NOELLE_HOME ?? "").replace(/\/Work\/noelle$/, "");
  const inRun = `${home}/.boss-os/noelle/runs/${run}`;
  const hooks = {};
  for (const [event, groups] of Object.entries(base.hooks ?? {})) {
    const kept = groups
      .map((g) => ({ ...g, hooks: g.hooks.filter((h) => KEPT_HOOKS.some((name) => h.command.includes(name))) }))
      .filter((g) => g.hooks.length);
    if (kept.length) hooks[event] = kept;
  }
  return {
    permissions: {
      defaultMode: "dontAsk",
      allow: [`Read(${runDir}/**)`, `Edit(${runDir}/**)`, "Bash"],
      deny: [...base.permissions.deny, "Agent", "WebFetch", "WebSearch", "NotebookEdit", "Read(~/Work/noelle/**)", "Edit(~/Work/noelle/**)", "Write(~/Work/noelle/**)", "Read(~/Brains/**)"],
    },
    sandbox: {
      ...sandbox,
      filesystem: {
        allowWrite: [runDir],
        denyWrite: [],
        denyRead: paths.denyRead,
        allowRead: [runDir, "~/.boss-os/noelle/gitconfig", "~/.boss-os/noelle/gitignore", "~/.boss-os/noelle/bin"],
      },
      // This run's own socket only, never her ordinary broker's.
      network: { allowedDomains: [], allowUnixSockets: [sock] },
      // Her ordinary runs open the system trust service for gh's TLS checks; a bridge run has no network, so it stays shut.
      enableWeakerNetworkIsolation: false,
    },
    hooks,
    env: {
      ...base.env,
      NOELLE_HOME: inRun,
      GH_CONFIG_DIR: `${inRun}/.config/gh`,
      XDG_CONFIG_HOME: `${inRun}/.config`,
      XDG_CACHE_HOME: `${inRun}/.cache`,
      npm_config_cache: `${inRun}/.npm`,
      npm_config_userconfig: `${inRun}/.npmrc`,
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file, run, sock] = process.argv.slice(2);
  process.stdout.write(`${JSON.stringify(bridgeSettings(JSON.parse(readFileSync(file, "utf8")), run, sock), null, 2)}\n`);
}
