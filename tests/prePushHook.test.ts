import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, lstatSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// .githooks/pre-push (11 Dec 2026): a fresh worktree borrows the main checkout's node_modules only when package-lock.json
// is the same file; with a different lock it still stops and asks for npm ci.
const hook = readFileSync(join(__dirname, "..", ".githooks", "pre-push"), "utf8");
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, stdio: "pipe" }).toString();
function setup(lock: string) {
  const root = mkdtempSync(join(tmpdir(), "prepush-")), main = join(root, "main"), wt = join(root, "wt");
  mkdirSync(main); git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "t@example.com"); git(main, "config", "user.name", "t");
  writeFileSync(join(main, "package.json"), JSON.stringify({ scripts: { typecheck: "true" } }));
  writeFileSync(join(main, "package-lock.json"), "{}"); writeFileSync(join(main, ".gitignore"), "node_modules\n");
  git(main, "add", "."); git(main, "commit", "-qm", "init"); mkdirSync(join(main, "node_modules"));
  git(main, "worktree", "add", "-q", wt, "-b", "x");
  if (lock !== "{}") writeFileSync(join(wt, "package-lock.json"), lock);
  writeFileSync(join(root, "pre-push"), hook);
  return { wt, run: () => spawnSync("sh", [join(root, "pre-push")], { cwd: wt, encoding: "utf8" }) };
}
describe("pre-push in a fresh worktree", () => {
  it("borrows the main checkout's node_modules when the lock file matches", () => {
    const { wt, run } = setup("{}"); const r = run();
    expect(r.status).toBe(0);
    expect(lstatSync(join(wt, "node_modules")).isSymbolicLink()).toBe(true);
  });
  it("still stops when the lock file differs", () => {
    const { wt, run } = setup('{"changed":1}'); const r = run();
    expect(r.status).toBe(1); expect(r.stdout).toMatch(/npm ci/);
    expect(existsSync(join(wt, "node_modules"))).toBe(false);
  });
});
