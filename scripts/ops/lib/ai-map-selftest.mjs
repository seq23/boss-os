/**
 * ai-map-selftest.mjs: the negative cases. Each one feeds the checks something wrong and expects the
 * named problem; the real sources are expected clean beside them. The vitest file runs the same table.
 */
import { MASKED, allProblems, buildModel, renderHtml, renderMarkdown, renderProblems } from "./ai-map.mjs";
import { loadSources, renderModel } from "./ai-map-sources.mjs";

const clone = (x) => structuredClone(x);
const firstWithBinding = (src) => Object.entries(src.snapshot.repos).find(([, r]) => r.aiBinding)[0];

export const CASES = [
  ["a new lane in chains.json is on no account", (s) => { s.chains.lanes.zz_new = { x: 1 }; }, "lane zz_new is on no account"],
  ["a new kind no process reads", (s) => { s.chains.kinds.zz = { name: "ZZ", label: "zz", order: [{ lane: "gemini_free" }] }; }, "kind zz"],
  ["a new AI secret a workflow reads", (s) => { s.workflowSecrets = [...s.workflowSecrets, "NEWVENDOR_OPENAI_API_KEY"]; }, "NEWVENDOR_OPENAI_API_KEY is read by a workflow and mapped to no account"],
  ["a sibling workflow that reads a new AI secret", (s) => { s.snapshot.repos[firstWithBinding(s)].secrets.push("ZZ_GEMINI_KEY"); }, "ZZ_GEMINI_KEY is read by a workflow"],
  ["a mapped secret nothing reads any more", (s) => { s.m.secrets.OLD_GEMINI_KEY = "gemini"; }, "OLD_GEMINI_KEY, which no workflow or source names any more"],
  ["a secret mapped to an account that does not exist", (s) => { s.m.secrets.ZZ_GEMINI_KEY = "nope"; }, "unknown account nope"],
  ["a new boss-os file that calls a model", (s) => { s.files.push({ file: "src/worker/boss/newCaller.ts", source: "await env.AI.run(model, {})" }); }, "src/worker/boss/newCaller.ts calls a model"],
  ["a new [ai] binding in a repo nobody cites", (s) => { s.bindings.push({ repo: "new-site", file: "wrangler.toml" }); }, "new-site/wrangler.toml has a Workers AI [ai] binding"],
  ["a sibling [ai] binding nobody cites", (s) => { s.snapshot.repos["new-site"] = { secrets: [], aiBinding: { file: "wrangler.toml", accountPrefix: null } }; s.m.siblingRepos.push("new-site"); }, "new-site/wrangler.toml has a Workers AI [ai] binding"],
  ["evidence that no longer holds in boss-os", (s) => { const e = s.m.processes.flatMap((p) => p.evidence || []).find((x) => x.repo === "boss-os"); if (e) e.contains = "ZZ-not-there"; else s.m.processes[0].evidence.push({ repo: "boss-os", file: "package.json", contains: "ZZ-not-there" }); }, "no longer contains"],
  ["evidence a sibling checkout says is gone", (s) => { s.snapshot.evidence[0].ok = false; }, "no longer contains"],
  ["a snapshot that lost a sibling repo", (s) => { delete s.snapshot.repos[s.m.siblingRepos.find((r) => s.snapshot.repos[r])]; }, "neither the read list nor notOnThisMac"],
  ["an empty snapshot", (s) => { s.snapshot = { repos: {} }; }, "siblings.json holds no repo"],
  ["the scan reads no files", (s) => { s.files = []; }, "read no code files"],
  ["the scan patterns match nothing", (s) => { s.files = s.files.map((f) => ({ ...f, source: "" })); }, "patterns went stale"],
  ["chains.json with no lanes", (s) => { s.chains.lanes = {}; }, "holds no lanes"],
  ["a lane on two accounts", (s) => { s.m.accounts[1].lanes.push(s.m.accounts[0].lanes[0]); }, "is on two accounts"],
  ["an email address in the manifest", (s) => { s.m.accounts[0].pays += " mail a@b.com"; }, "email address"],
  ["a full 32-character account id", (s) => { s.m.accounts[0].pays += " 0123456789abcdef0123456789abcdef"; }, "32-character id"],
  ["a process with no code cited", (s) => { s.m.processes[0].code = []; }, "cites no code"],
  ["the manifest types Search Loop's kind differently from search-loop's own ENGINE_KIND", (s) => { s.m.processes.find((x) => x.id === "search-loop").uses.chainsKind = "3"; }, "ENGINE_KIND is"],
  ["a snapshot that lost search-loop's ENGINE_KIND", (s) => { delete s.snapshot.engineKind; }, "holds no ENGINE_KIND"],
  ["a kind with no plain words", (s) => { delete s.kindsText.kinds["1"]; }, "kind 1 has no words"],
];

export function problemsFor(src) {
  return allProblems({ chains: src.chains, m: src.m, wpos: src.wpos, kindsText: src.kindsText, files: src.files, tracked: src.tracked, workflowSecrets: src.workflowSecrets, bindings: src.bindings, snapshot: src.snapshot, localRead: src.localRead, extraText: src.extraText });
}

export async function selfTest(root) {
  const real = loadSources(root);
  const failures = [];
  const base = problemsFor(real);
  if (base.length) failures.push(`the real sources are not clean: ${base[0]}`);
  for (const [name, mutate, want] of CASES) {
    const s = { ...real, chains: clone(real.chains), m: clone(real.m), kindsText: clone(real.kindsText), snapshot: clone(real.snapshot), files: [...real.files], workflowSecrets: [...real.workflowSecrets], bindings: [...real.bindings] };
    mutate(s);
    const got = problemsFor(s);
    if (!got.some((p) => p.includes(want))) failures.push(`${name}: expected a problem containing "${want}", got ${got.length ? got[0] : "none"}`);
  }
  const s = { ...real, chains: clone(real.chains) };
  s.chains.kinds["4"].order.push({ lane: "workers_ai_main" });
  const model = buildModel({ chains: s.chains, m: s.m, wpos: s.wpos, kindsText: s.kindsText, snapshot: s.snapshot, live: null, workflowSecretsBy: s.workflowSecretsBy, bindings: s.bindings });
  if (!model.accounts.find((a) => a.id === "cf_main").sharedBy.some((x) => x.id === "search-loop")) failures.push("adding workers_ai_main to kind 4 did not put Search Loop on the main account");
  // The page must say "masked text only" on every masked step: render for real, then damage the output.
  const rm = renderModel(real);
  const mdText = renderMarkdown(rm);
  const htmlText = renderHtml(rm);
  const rp = (md, html) => renderProblems({ chains: real.chains, wpos: real.wpos, model: rm, md, html });
  if (!mdText.includes(MASKED)) failures.push(`the real page prints no "${MASKED}" at all (real chains.json marks free lanes maskedOnly)`);
  if (rp(mdText, htmlText).length) failures.push(`the real page is missing a masked label: ${rp(mdText, htmlText)[0]}`);
  if (!rp(mdText.split(MASKED).join(""), htmlText).some((x) => x.includes("markdown"))) failures.push("a markdown page with the masked labels removed was not refused");
  if (!rp(mdText, htmlText.split(MASKED).join("")).some((x) => x.includes("web page"))) failures.push("a web page with the masked labels removed was not refused");
  if (!Object.values(real.chains.kinds).some((k) => k.order.some((x) => x.maskedOnly))) failures.push("chains.json has no maskedOnly step, so the masked check proves nothing");
  return { ok: !failures.length, n: CASES.length + 6, failures };
}
