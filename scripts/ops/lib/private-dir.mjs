// The runner's own folder, which no jailed program can write. The cloud image makes it (Dockerfile.agent, mode 0700)
// beside the folders the jail hands back; jail/inside.sh leaves the home around it read-only and covers what is in it,
// showing a turn's shell its own turn folder and nothing else. The Mac has no such folder, so nothing changes there.
//
// Anything the runner later TRUSTS goes here: a git folder (its config can name a program to run), a land's scratch,
// the settings and the socket of one turn. /tmp is shared with every jailed program, so nothing trusted starts there.
import { existsSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export function privateDir(home = homedir()) {
  const dir = join(home, ".agent-private");
  return existsSync(dir) ? dir : null;
}

// ai-run writes a lane's limit note to $HOME/.boss-os/lane-cooldown by default, through a temp file a link could stand
// at. In the cloud the runner names its own folder instead; on her Mac nothing is set, so ai-run keeps its default.
export function cooldownDir(env = process.env, home = homedir()) {
  return env.AI_RUN_COOLDOWN_DIR || join(privateDir(home) ?? join(home, ".boss-os"), "lane-cooldown");
}

export function cooldownEnv(home = homedir()) {
  return privateDir(home) ? { AI_RUN_COOLDOWN_DIR: join(privateDir(home), "lane-cooldown") } : {};
}

export function scratchDir(prefix, home = homedir()) {
  return mkdtempSync(join(privateDir(home) ?? tmpdir(), prefix));
}

