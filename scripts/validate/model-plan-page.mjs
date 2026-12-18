#!/usr/bin/env node
/**
 * model-plan-page.mjs — THE MODEL PLAN PAGE CANNOT DRIFT FROM THE REAL ORDER (her ask 12 Dec 2026: "after u update the
 * model plan page u need to freeze it ... so this cant regress"). `npm run validate:model-plan`, part of validate:scans.
 * Fails (exit 1, each problem named) when:
 *   (a) docs/model-plan/index.html differs from a fresh generation (scripts/ops/model-plan-page.mjs): a hand edit;
 *   (b) claude_api is not the last step anywhere: in chains.json (apiLastProblems) or in any order the page shows;
 *   (c) the page names an order its sources (chains.json, the West Peek OS snapshot) do not hold, shows one in another
 *       order, or leaves one out; or docs/model-plan/kinds.json has words for a kind chains.json does not hold;
 *   (d) West Peek OS's origin/main, when its checkout is readable here, would render a different section than the
 *       snapshot does (refresh: `npm run docs:model-plan -- --refresh-wpos`). Unreadable is printed UNKNOWN, never OK.
 * `--self-test` feeds a page with the API moved third, a page naming an extra order, a chains file with the API second
 * and stray kind words through the same checks and asserts each is caught.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { apiLastProblems, freeFallbackProblems } from "../../src/shared/models/chains.mjs";
import { ROOT, PATHS, renderPage, pageProblems, kindsTextProblems, readSources, readWposOrigin, chainsOnPage } from "../ops/model-plan-page.mjs";

/** Every problem, given the sources and the committed page. Pure. */
export function problemsFor({ chains, template, kindsText, wpos }, committed) {
  const out = [...apiLastProblems(chains).map((p) => `chains.json ${p}`), ...freeFallbackProblems(chains).map((p) => `chains.json ${p}`), ...kindsTextProblems(kindsText, chains)];
  let fresh = "";
  try { fresh = renderPage({ chains, template, kindsText, wpos }); } catch (e) { out.push(`generation failed: ${e.message}`); }
  if (fresh && fresh !== committed) {
    const a = committed.split("\n"), b = fresh.split("\n");
    let i = 0;
    while (i < Math.max(a.length, b.length) && a[i] === b[i]) i++;
    out.push(`${PATHS.page} differs from a fresh generation at line ${i + 1}: never edit it by hand; run npm run docs:model-plan`);
  }
  out.push(...pageProblems(committed, chains, wpos));
  return out;
}

function wposDrift(src) {
  const got = readWposOrigin();
  if (got.error) return { unknown: `UNKNOWN: West Peek OS's order at origin/main not compared (${got.error}); the page shows the snapshot from ${src.wpos?.commit?.slice(0, 7) ?? "none"}` };
  const now = renderPage({ ...src, wpos: { ...got } });
  const snap = renderPage(src);
  const strip = (h) => h.replace(/commit [0-9a-f]{7}/, "commit X");
  return strip(now) === strip(snap) ? { ok: `West Peek OS origin/main ${got.commit.slice(0, 7)} renders the same section as the snapshot` }
    : { problem: `West Peek OS origin/main ${got.commit.slice(0, 7)} changed its order since the snapshot (${src.wpos?.commit?.slice(0, 7)}): run npm run docs:model-plan -- --refresh-wpos` };
}

function selfTest() {
  const src = readSources();
  const good = renderPage(src);
  const fails = [];
  const expect = (name, problems, re) => { if (!problems.some((p) => re.test(p))) fails.push(`${name}: not caught (got: ${problems.join(" | ") || "nothing"})`); };
  if (problemsFor(src, good).length) fails.push(`a fresh page is not clean: ${problemsFor(src, good).join(" | ")}`);

  // The API moved to third in kind 1, by hand, on the page.
  const apiThird = good.replace(/(<div class="ch" data-chain="kinds\.1\.order">)([\s\S]*?)(<\/div>)/, (_, open, body, close) => {
    const pills = body.split('<span class="ar">→</span>');
    const api = pills.findIndex((p) => p.includes('data-lane="claude_api"'));
    const [moved] = pills.splice(api, 1);
    pills.splice(2, 0, moved);
    return open + pills.join('<span class="ar">→</span>') + close;
  });
  if (apiThird === good) fails.push("self-test could not move the API (kind 1 order not found)");
  const p1 = problemsFor(src, apiThird);
  expect("API third on the page (fresh-generation diff)", p1, /differs from a fresh generation/);
  expect("API third on the page (API last)", p1, /kinds\.1\.order: claude_api is step 3 of \d+; it must be last/);

  // An order the sources do not hold.
  const extra = good.replace("</tbody></table></div>", `<tr><td>x</td><td>x</td><td><div class="ch" data-chain="kinds.9.order"><span class="m keep" data-lane="claude_seat">x</span></div></td></tr></tbody></table></div>`);
  expect("an order chains.json does not hold", problemsFor(src, extra), /names an order its sources do not hold: kinds\.9\.order/);

  // chains.json with the API second.
  const bad = structuredClone(src.chains);
  const o = bad.kinds["1"].order;
  o.splice(1, 0, o.pop());
  expect("chains.json with the API second", problemsFor({ ...src, chains: bad }, good), /kinds\.1\.order\[1\]: claude_api is step 2/);

  // Words for a kind chains.json does not hold.
  expect("kinds.json naming an unknown kind", problemsFor({ ...src, kindsText: { kinds: { ...src.kindsText.kinds, ghost: { title: "x" } } } }, good), /names kind "ghost"/);

  // West Peek OS with its API key ahead of its own Claude seat (18 Dec 2026: the key follows the seat).
  if (src.wpos) {
    const w = structuredClone(src.wpos);
    const fr = w.modelOrder.kinds.HIGH_STAKES.lanes;
    const i = fr.findIndex((x) => x.lane === "claude_api");
    fr.unshift(...fr.splice(i, 1));
    expect("West Peek OS with the API first", pageProblems(renderPage({ ...src, wpos: w }), src.chains, w), /wpos\.HIGH_STAKES: claude_api is step 1/);
  }

  // An empty page is never clean.
  expect("an empty page", pageProblems("<html></html>", src.chains, src.wpos), /shows no orders at all/);

  if (fails.length) { console.error(`model-plan-page --self-test FAILED:\n- ${fails.join("\n- ")}`); process.exit(1); }
  console.log("model-plan-page --self-test: every planted problem caught");
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const src = readSources();
  let committed = "";
  try { committed = readFileSync(path.join(ROOT, PATHS.page), "utf8"); } catch { committed = ""; }
  const problems = committed ? problemsFor(src, committed) : [`${PATHS.page} is missing: run npm run docs:model-plan`];
  if (!src.wpos) problems.push(`${PATHS.wpos} is missing or unreadable: run npm run docs:model-plan -- --refresh-wpos`);
  const drift = src.wpos ? wposDrift(src) : {};
  if (drift.problem) problems.push(drift.problem);
  if (problems.length) { console.error(`model-plan page FAILED:\n- ${problems.join("\n- ")}`); process.exit(1); }
  console.log(`model-plan page: OK (${chainsOnPage(committed).length} orders match chains.json and the West Peek OS snapshot; Boss OS's Claude API last in each, West Peek's after its seat)`);
  if (drift.unknown) console.log(drift.unknown);
  if (drift.ok) console.log(drift.ok);
}

main();
