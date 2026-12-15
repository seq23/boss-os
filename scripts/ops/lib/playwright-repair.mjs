// Playwright deletes browser builds that no installed copy on the Mac claims: when another repo
// installs a newer Playwright, boss-os's own Chromium build can vanish (14 Dec 2026: Noelle's
// browse could not start). Launch once; on a missing browser, install this repo's own build and
// launch again. Any other error is passed on untouched.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const MISSING_BROWSER = /Executable doesn't exist/;

export function installBrowser() {
  const r = spawnSync("npx", ["playwright", "install", "chromium", "chromium-headless-shell"], { cwd: REPO, stdio: "ignore", timeout: 600_000 });
  return r.status === 0;
}

export async function launchRepaired(chromium, options, { install = installBrowser, log = console.error } = {}) {
  try {
    return await chromium.launch(options);
  } catch (e) {
    if (!MISSING_BROWSER.test(String(e?.message ?? e))) throw e;
    log("NAMED EVENT [BROWSER_REINSTALLED] this repo's Chromium build was missing; installing it once");
    if (!install()) throw e;
    return await chromium.launch(options);
  }
}
