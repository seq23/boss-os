// FIRST: its beforeEach must register before any other, so its snapshot is taken first and restored last.
import "./isolation";
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";

/**
 * Applies the real migration files, seeds included. If a migration is malformed
 * the whole suite fails here, which is the correct place to find out.
 */
beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  // No switch on file means Noelle is off (noelleControl.mjs). These suites are about Noelle at work, so she is turned on
  // here as Sequoia turns her on; the tests of the switch itself clear or set it.
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('noelle_control', '{"state":"run","redirect":"","caps":{}}', 0)`).run();
  // Its own budget, not Vitest's 10 s hook default: every migration file is applied to an empty D1 once per test
  // file, and on a CI runner starting all its workers at once, the first file took longer than 10 s under
  // @cloudflare/vitest-plugin. Nothing here asserts speed, and no other hook or test gets more time from this.
}, 60_000);

/*
 * THE NETWORK IS OFF IN THESE TESTS. A delivery now checks that cited sources answer a plain GET
 * (duties/floors.ts `sourcesReachable`), and a suite whose result depends on whether a news site is
 * up is not a suite. A test that needs an answer stubs one (helpers.ts `stubFetch`); everything else
 * gets a refusal, which the floor reads as "the check could not see", never as a dead source.
 */
globalThis.fetch = (async () => { throw new Error("the network is off in tests: stub fetch (tests/boss/helpers.ts stubFetch)"); }) as typeof fetch;

/*
 * THE STOP READER IS A MODEL (operatingStop.ts, 28 Nov 2026): every direct owner email is read for "pause all of
 * Boss OS". With the network off it would be "unread" in every suite, and every reply would carry the could-not-check
 * line. By default the stand-in model reads no stop; tests/boss/simoneParity.test.ts installs its own readers,
 * the outage included, and proves the line.
 */
import { beforeEach } from "vitest";
import { useSettings } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { setOperatingStopReader } from "../../src/worker/boss/lib/operatingStop";
/* HER ADDRESS SETTINGS, as bossMount.ts hands them over in production: made-up addresses (tests/helpers/ownerSettings.ts). */
beforeEach(() => { useSettings(env); });
beforeEach(() => { setOperatingStopReader(async () => ({ intent: "none", confirmed: false })); });

/*
 * THE FIRST READ IS CLAUDE (firstRead.ts, 9 Dec 2026): every email to Boss OS is read on the `first_read` chain before
 * anything acts, and an email no lane could read goes to Simone unread. With the network off no lane answers, so by
 * default a stand-in Claude reads each email the plain way: every line she wrote is one ask, in her exact words; each
 * numbered check the code found is "asks", quoting her line that shares the most words with it (the read's own quote
 * check still turns a negated or conditioned line into "unsure"); Simone's read routes it to herself. It gives no
 * decision, so each reply door keeps its own logged reading. It answers only the first-read prompt (a door's meaning read
 * gets nothing usable, as from a lane that is down). Tests of the read itself (firstRead, claudeFirstRead, meaning*,
 * firstReadEveryDoor) install their own rungs, and `setFirstReadRungs([])` is the outage.
 */
import { setFirstReadRungs, type Rung } from "../../src/worker/boss/intake/firstRead";
const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9@.]{4,}/g) ?? []);
export const standInClaude: Rung = {
  id: "claude_api:stand-in",
  call: async (prompt) => {
    const at = prompt.search(/\n(?:Email|Task):\n/);
    if (!prompt.includes('"asks":') || at < 0) return "{}";
    const words = prompt.slice(prompt.indexOf(":\n", at) + 2);
    const lines = words.split("\n").map((l) => l.trim()).filter((l) => l.length >= 3 && !/^>/.test(l)).slice(0, 12);
    const checkAt = prompt.indexOf('"checks":');
    const checks = checkAt < 0 ? [] : [...prompt.slice(checkAt, prompt.indexOf('"outside":', checkAt)).matchAll(/^ {2}(\d+)\. (.+)$/gm)].map(([, n, text]) => {
      const want = wordsOf(text!);
      const best = lines.map((l) => ({ l, hits: [...wordsOf(l)].filter((w) => want.has(w)).length })).sort((a, b) => b.hits - a.hits)[0];
      return best && best.hits > 0 ? { n: Number(n), meaning: "asks", quote: best.l } : { n: Number(n), meaning: "unsure", quote: "" };
    });
    return JSON.stringify({
      asks: lines.map((w) => ({ words: w, from: "her" })), holds: [], questions: [], unclear: [], checks, kind: "one_off", risk: "low",
      ...(prompt.includes('"route":') ? { route: { to: "simone", business: "none" } } : {}),
    });
  },
};
beforeEach(() => { setFirstReadRungs([standInClaude]); });
