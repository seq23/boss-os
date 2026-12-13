#!/usr/bin/env node
/*
 * npm run research-tools:install — puts Simone's two research tools (scripts/ops/research-tools.json) at their pinned
 * commits under ~/.boss-os/research-tools. A checkout already at its pin is left alone; one at another commit is moved to
 * the pin (never a pull of whatever is newest: a new pin needs a new read of the code). Exit 1 when any tool is not at
 * its pin afterwards. Free: git and the Mac's python3 and yt-dlp only, no keys.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RESEARCH_HOME } from "./lib/simone-research.mjs";

const { tools } = JSON.parse(readFileSync(new URL("./research-tools.json", import.meta.url), "utf8"));
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });

export function install(root = RESEARCH_HOME) {
  mkdirSync(root, { recursive: true });
  let bad = 0;
  for (const [name, pin] of Object.entries(tools)) {
    const dir = join(root, pin.dir);
    if (!existsSync(join(dir, ".git"))) {
      mkdirSync(dir, { recursive: true });
      git(dir, "init", "-q");
      git(dir, "remote", "add", "origin", pin.repo);
    }
    if (git(dir, "rev-parse", "HEAD").stdout.trim() !== pin.commit) {
      git(dir, "fetch", "-q", "--depth", "1", "origin", pin.commit);
      git(dir, "checkout", "-q", "--detach", pin.commit);
    }
    const at = git(dir, "rev-parse", "HEAD").stdout.trim();
    const ok = at === pin.commit && existsSync(join(dir, pin.entry));
    if (!ok) bad += 1;
    console.log(`${ok ? "OK" : "NOT AT PIN"} ${name} ${at.slice(0, 8) || "none"} ${dir}`);
  }
  for (const bin of ["python3", "yt-dlp"]) {
    const found = spawnSync("which", [bin], { encoding: "utf8" }).status === 0;
    if (!found) bad += 1;
    console.log(`${found ? "OK" : "MISSING"} ${bin}`);
  }
  return bad;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = install() ? 1 : 0;
