/**
 * ai-map.mjs: the pure half of the AI and accounts map (living-map shape, see the living-map skill).
 *
 * Her ask, 22 Dec 2026: "we need a definitive document that writes down all of this stuff ....what
 * processes use what. etc..". The hand-kept list is src/shared/aiMap/manifest.json (accounts and their
 * limits, the AI secret names, the named processes). Everything else is READ from code and never typed:
 * src/shared/models/chains.json (lanes, kinds, orders, Claude API caps), the West Peek OS order snapshot,
 * the repo's own wrangler [ai] bindings, workflow secret names, and, from her other checkouts, the
 * snapshot src/shared/aiMap/siblings.json that `npm run ai-map -- --refresh-siblings` writes on her Mac.
 *
 * Every check returns a list of problems by name; empty = pass. Each hard-fails on zero: a guard that
 * sees nothing is a problem, never a pass.
 */

export const MODEL_PATTERNS = [
  /\benv\.AI\b/, /\bclaude\s+-p\b/, /\bcodex\s+exec\b/, /\bagy\s+-p\b/, /models\/chains/, /api\.anthropic\.com/,
  /generativelanguage\.googleapis\.com/, /openrouter\.ai/, /api\.openai\.com/, /perplexity\.ai/, /fireworks\.ai/,
];

/** Code files only; tests, fixtures, validators, docs, generated pages and type stubs name models without calling them. */
export function isScanned(file) {
  if (!/\.(ts|tsx|mjs|js|cjs|sh|py)$/.test(file)) return false;
  if (/\.d\.m?ts$/.test(file) || /\.test\.[a-z]+$/.test(file) || /(^|\/)node_modules\//.test(file)) return false;
  if (/^scripts\/ops\/(ai-map|lib\/ai-map[a-z-]*)\.m?js$/.test(file) || /(^|\/)[a-z.-]+\.config\.[mc]?[jt]s$/.test(file)) return false;
  return !/^(tests?|e2e|docs|content|insights|data|migrations|scripts\/validat[a-z]*|scripts\/bench)\//.test(file)
    && !/(^|\/)(__tests__|fixtures?|tests?|agent-tests)\//.test(file);
}
export const callsModel = (source) => MODEL_PATTERNS.some((re) => re.test(source));

export const ACCOUNT_UNRECORDED = "unrecorded";
const asArray = (x) => (Array.isArray(x) ? x : []);

// ─── shape ──────────────────────────────────────────────────────────────────

export function shapeProblems(m) {
  const p = [];
  const need = (cond, msg) => { if (!cond) p.push(msg); };
  need(m && typeof m === "object", "manifest is not an object");
  if (!m || typeof m !== "object") return p;
  need(typeof m._note === "string" && m._note.length > 40, "manifest has no _note saying who ruled it and 'a new … goes here in the same PR'");
  need(m.cloudflareFree?.neuronsPerDay > 0, "cloudflareFree.neuronsPerDay is missing");
  need(asArray(m.accounts).length > 0, "no accounts: the map cannot see anything");
  need(asArray(m.processes).length > 0, "no processes: the map cannot see anything");
  const ids = new Set();
  const laneOwner = new Map();
  for (const a of asArray(m.accounts)) {
    for (const f of ["id", "name", "company", "limit", "atLimit", "pays"]) need(typeof a[f] === "string" && a[f].trim(), `account ${a.id || "?"}: ${f} is empty`);
    need(!ids.has(a.id), `account id ${a.id} is listed twice`);
    ids.add(a.id);
    need(asArray(a.lanes).length > 0, `account ${a.id}: names no lane`);
    for (const l of asArray(a.lanes)) {
      need(!laneOwner.has(l), `lane ${l} is on two accounts (${laneOwner.get(l)} and ${a.id})`);
      laneOwner.set(l, a.id);
    }
    if (a.idPrefix) need(/^[0-9a-f]{6}$/.test(a.idPrefix), `account ${a.id}: idPrefix must be exactly 6 hex characters (public repo)`);
  }
  for (const [name, acct] of Object.entries(m.secrets || {})) {
    need(ids.has(acct) || acct === ACCOUNT_UNRECORDED, `secret ${name} points at unknown account ${acct}`);
    need(/^[A-Z][A-Z0-9_]+$/.test(name), `secret key ${name} is not a secret NAME`);
  }
  const pids = new Set();
  for (const pr of asArray(m.processes)) {
    for (const f of ["id", "name", "repo", "plain", "limit", "atLimit"]) need(typeof pr[f] === "string" && pr[f].trim(), `process ${pr.id || "?"}: ${f} is empty`);
    need(!pids.has(pr.id), `process id ${pr.id} is listed twice`);
    pids.add(pr.id);
    need(pr.uses && typeof pr.uses === "object", `process ${pr.id}: names no lanes (uses)`);
    need(asArray(pr.code).length > 0 && pr.code.every((c) => c.repo && asArray(c.paths).length), `process ${pr.id}: cites no code`);
    for (const d of asArray(pr.uses?.direct)) need(ids.has(d.account) && laneOwner.get(d.lane) === d.account, `process ${pr.id}: direct lane ${d.lane} is not on account ${d.account}`);
  }
  // Public repo: no email, no long hex id.
  const text = JSON.stringify(m);
  need(!/[\w.+-]+@[\w-]+\.[\w.]+/.test(text), "manifest holds something that looks like an email address");
  need(!/\b[0-9a-f]{32}\b/i.test(text), "manifest holds a full 32-character id (public repo: first 6 characters only)");
  return p;
}

// ─── lanes, kinds, processes against chains.json ────────────────────────────

export function laneOwners(m) {
  const o = {};
  for (const a of asArray(m.accounts)) for (const l of a.lanes) o[l] = a.id;
  return o;
}

export function laneProblems(chains, m, wpos) {
  const p = [];
  const owner = laneOwners(m);
  const lanes = Object.keys(chains?.lanes || {});
  if (!lanes.length) p.push("chains.json holds no lanes: the map cannot see anything");
  for (const l of lanes) if (!owner[l]) p.push(`chains.json lane ${l} is on no account in the manifest`);
  for (const [id, k] of Object.entries(chains?.kinds || {})) for (const s of asArray(k.order)) if (!owner[s.lane]) p.push(`chains.json kind ${id} uses lane ${s.lane}, on no account`);
  for (const l of Object.keys(wpos?.lanes || {})) if (l !== "$comment" && !owner[l]) p.push(`West Peek OS order uses lane ${l}, on no account`);
  for (const l of Object.keys(owner)) if (lanes.length && !lanes.includes(l)) p.push(`manifest account lane ${l} is not a lane in chains.json (stale)`);
  return p;
}

export function kindProblems(chains, m, kindsText) {
  const p = [];
  const kinds = Object.keys(chains?.kinds || {});
  if (!kinds.length) p.push("chains.json holds no kinds: the map cannot see anything");
  const words = kindsText?.kinds || {};
  for (const id of kinds) if (!words[id]) p.push(`kind ${id} has no words in docs/model-plan/kinds.json`);
  const used = new Set();
  for (const pr of asArray(m.processes)) {
    const u = pr.uses || {};
    for (const id of [u.chainsKind, ...asArray(u.chainsKinds)].filter((x) => x !== undefined)) {
      if (!kinds.includes(String(id))) p.push(`process ${pr.id} reads kind ${id}, which chains.json does not hold`);
      used.add(String(id));
    }
  }
  for (const id of kinds) if (!used.has(id)) p.push(`kind ${id} (${chains.kinds[id].name}) is read by no process in the manifest`);
  return p;
}

// ─── what reaches what ──────────────────────────────────────────────────────

/** [{ lane, model, kind, step, of }] each process can reach, in the order it walks them. */
export const MASKED = "(masked text only)";
const isMasked = (s) => !!(s && (s.maskedOnly || s.masked_only));
export function reach(process_, chains, wpos) {
  const out = [];
  const u = process_.uses || {};
  const kinds = [u.chainsKind, ...asArray(u.chainsKinds)].filter((x) => x !== undefined).map(String);
  for (const id of kinds) {
    const order = asArray(chains.kinds?.[id]?.order);
    order.forEach((s, i) => out.push({ lane: s.lane, model: s.model || null, masked: isMasked(s), via: `kind ${id}`, step: i + 1, of: order.length }));
  }
  if (u.wposKinds) {
    for (const [k, v] of Object.entries(wpos?.kinds || {})) {
      if (k === "$comment") continue;
      const lanes = asArray(v.lanes);
      lanes.forEach((s, i) => out.push({ lane: s.lane, model: s.model || null, masked: isMasked(s), via: `West Peek OS ${k}`, step: i + 1, of: lanes.length }));
    }
    const chief = asArray(wpos?.chief_session?.lanes);
    chief.forEach((s, i) => out.push({ lane: s.lane || s, model: s.model || null, masked: isMasked(s), via: "West Peek OS chiefs", step: i + 1, of: chief.length }));
  }
  for (const d of asArray(u.direct)) out.push({ lane: d.lane, model: d.model || null, via: "direct call", step: 1, of: 1 });
  return out;
}

/** For each account: the processes that can reach it and how. */
export function sharing(chains, m, wpos) {
  const owner = laneOwners(m);
  const by = {};
  for (const a of m.accounts) by[a.id] = [];
  for (const pr of m.processes) {
    const hits = reach(pr, chains, wpos).filter((r) => owner[r.lane]);
    const perAccount = {};
    for (const h of hits) (perAccount[owner[h.lane]] ||= []).push(h);
    for (const [acct, hs] of Object.entries(perAccount)) by[acct].push({ process: pr, via: hs });
  }
  return by;
}

// ─── sources the repo itself holds ──────────────────────────────────────────

export function uncovered(files, m) {
  const cited = new Set([...asArray(m.processes).flatMap((pr) => pr.code.filter((c) => c.repo === "boss-os").flatMap((c) => c.paths)), ...asArray(m.checksOnly).map((c) => c.path)]);
  return files.filter(({ file, source }) => isScanned(file) && callsModel(source) && !cited.has(file)).map(({ file }) => file);
}

export function scanProblems(files, m, tracked) {
  const p = [];
  const scanned = files.filter(({ file }) => isScanned(file));
  if (!scanned.length) p.push("the scan read no code files: the file list is wrong");
  else if (!scanned.some(({ source }) => callsModel(source))) p.push("no scanned file matched a model-call pattern: the patterns went stale");
  for (const f of uncovered(files, m)) p.push(`${f} calls a model and no process in the manifest cites it`);
  // No stale citation: a cited boss-os path must still be tracked; a checks-only file must still match a pattern.
  const have = new Set(tracked);
  const src = new Map(files.map((f) => [f.file, f.source]));
  for (const pr of m.processes) for (const c of pr.code.filter((x) => x.repo === "boss-os")) for (const path of c.paths) {
    if (!have.has(path)) p.push(`process ${pr.id} cites ${path}, which is not in the repo`);
  }
  for (const c of asArray(m.checksOnly)) {
    if (!have.has(c.path)) p.push(`checksOnly ${c.path} is not in the repo (stale exemption)`);
    else if (!callsModel(src.get(c.path) || "")) p.push(`checksOnly ${c.path} no longer matches a model-call pattern (stale exemption)`);
  }
  return p;
}

/** Secret NAMES (never values) a workflow reads. */
export function workflowSecretNames(text) {
  return [...new Set([...String(text).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((x) => x[1]))];
}
export function isAiSecretName(name, m) { return new RegExp(m.secretNamePattern, "i").test(name); }

export function secretProblems(seen, m) {
  const p = [];
  if (!seen.length) p.push("no workflow names an AI or Cloudflare secret: the scan or the pattern is stale");
  for (const n of seen) if (!Object.hasOwn(m.secrets, n)) p.push(`secret name ${n} is read by a workflow and mapped to no account in the manifest`);
  return p;
}

export function staleSecretProblems(seen, m, extraText) {
  const hay = new Set(seen);
  const text = String(extraText || "");
  const liveEnv = new Set(asArray(m.accounts).flatMap((a) => [a.live?.accountEnv, a.live?.tokenEnv]).filter(Boolean));
  return Object.keys(m.secrets).filter((n) => !liveEnv.has(n) && !hay.has(n) && !new RegExp(`\\b${n}\\b`).test(text)).map((n) => `manifest maps secret ${n}, which no workflow or source names any more (stale)`);
}

export function bindingProblems(bindings, m) {
  const p = [];
  if (!bindings.length) p.push("no [ai] binding found anywhere: the scan is stale");
  for (const b of bindings) {
    const ok = m.processes.some((pr) => pr.code.some((c) => c.repo === b.repo && c.paths.includes(b.file)));
    if (!ok) p.push(`${b.repo}/${b.file} has a Workers AI [ai] binding and no process cites it`);
  }
  return p;
}

export function evidenceProblems(m, localRead, snapshot) {
  const p = [];
  let n = 0;
  for (const pr of m.processes) for (const e of asArray(pr.evidence)) {
    n++;
    if (e.repo === "boss-os") {
      const src = localRead(e.file);
      if (src == null) p.push(`process ${pr.id}: evidence file ${e.file} is not in boss-os`);
      else if (!src.includes(e.contains)) p.push(`process ${pr.id}: ${e.file} no longer contains ${JSON.stringify(e.contains)}`);
    } else {
      const rec = asArray(snapshot?.evidence).find((x) => x.repo === e.repo && x.file === e.file && x.contains === e.contains);
      if (!rec) p.push(`process ${pr.id}: evidence ${e.repo}/${e.file} was never read (run npm run ai-map -- --refresh-siblings on her Mac)`);
      else if (!rec.ok) p.push(`process ${pr.id}: ${e.repo}/${e.file} no longer contains ${JSON.stringify(e.contains)}`);
    }
  }
  if (!n) p.push("no process carries any evidence: nothing in the manifest is checked against code");
  return p;
}

export function siblingProblems(snap, m) {
  const p = [];
  if (!snap || !snap.repos || !Object.keys(snap.repos).length) return ["siblings.json holds no repo: run npm run ai-map -- --refresh-siblings on her Mac"];
  const read = Object.keys(snap.repos);
  for (const name of m.siblingRepos) if (!read.includes(name) && !asArray(snap.notOnThisMac).includes(name)) p.push(`sibling repo ${name} is in neither the read list nor notOnThisMac: refresh the snapshot`);
  for (const name of read) if (!m.siblingRepos.includes(name)) p.push(`siblings.json holds ${name}, which the manifest does not list`);
  if (!snap.tierRules?.own || !snap.tierRules?.friend) p.push("siblings.json has no tier table from search-loop src/tier.mjs");
  const sl = m.processes.find((x) => x.id === "search-loop");
  if (read.includes("search-loop") && sl?.uses?.chainsKind !== undefined) {
    if (snap.engineKind == null) p.push("siblings.json holds no ENGINE_KIND from search-loop src/llm.mjs: refresh the snapshot");
    else if (String(snap.engineKind) !== String(sl.uses.chainsKind)) p.push(`the manifest types Search Loop's kind as ${sl.uses.chainsKind} but search-loop's ENGINE_KIND is ${snap.engineKind}`);
  }
  if (!(snap.workersMain?.accountCeiling > 0)) p.push("siblings.json has no main-account ceiling from search-loop");
  return p;
}

/** The printed page must carry every "masked text only" step (West Peek OS real LP data may reach free lanes only masked). */
export function renderProblems({ chains, wpos, model, md, html }) {
  const p = [];
  const need = (what, mdText, htmlText) => {
    if (!md.includes(mdText)) p.push(`the markdown prints ${what} without "${MASKED}"`);
    if (!html.includes(htmlText)) p.push(`the web page prints ${what} without "${MASKED}"`);
  };
  for (const [id, k] of Object.entries(chains?.kinds || {})) asArray(k.order).forEach((s, i) => {
    if (!isMasked(s)) return;
    const cell = model.kinds.find((x) => x.id === id)?.order[i] || "";
    const what = `kind ${id} step ${i + 1} (${s.lane})`;
    if (!cell.includes(MASKED)) p.push(`the kinds table prints ${what} without "${MASKED}"`);
    else need(what, cell, esc(cell));
  });
  for (const pr of model.processes) for (const r of pr.reaches) {
    if (!r.masked || !(r.via.startsWith("kind") || r.via.startsWith("West Peek OS") || r.via === "direct call")) continue;
    need(`${pr.name}, ${r.via} step ${r.step} (${r.lane})`, `\`${r.lane}\` ${MASKED}`, `<code>${esc(r.lane)}</code> ${MASKED}`);
  }
  return p;
}

/** Everything a CI run can check with boss-os alone. */
export function allProblems({ chains, m, wpos, kindsText, files, tracked, workflowSecrets, bindings, snapshot, localRead, extraText }) {
  const seenSecrets = [...new Set([...workflowSecrets, ...Object.values(snapshot?.repos || {}).flatMap((r) => asArray(r.secrets))])].filter((n) => isAiSecretName(n, m));
  return [
    ...shapeProblems(m),
    ...laneProblems(chains, m, wpos),
    ...kindProblems(chains, m, kindsText),
    ...scanProblems(files, m, tracked),
    ...secretProblems(seenSecrets, m),
    ...staleSecretProblems(seenSecrets, m, extraText),
    ...bindingProblems([...bindings, ...Object.entries(snapshot?.repos || {}).filter(([, r]) => r.aiBinding).map(([repo, r]) => ({ repo, file: r.aiBinding.file }))], m),
    ...evidenceProblems(m, localRead, snapshot),
    ...siblingProblems(snapshot, m),
  ];
}

// ─── live read ──────────────────────────────────────────────────────────────

export const NOT_READ = "not read";

/** Workers AI neurons per UTC day and model, last `days` days. { rows } or { notRead }. Reads only; the token never leaves this call. */
export async function workersUsage({ fetchImpl = fetch, account, token, now = new Date(), days = 3 }) {
  if (!account || !token) return { notRead: "no key set in the vault" };
  const since = new Date(now.getTime() - (days - 1) * 864e5).toISOString().slice(0, 10) + "T00:00:00Z";
  const query = "query($a:String!,$s:Time!,$u:Time!){viewer{accounts(filter:{accountTag:$a}){aiInferenceAdaptiveGroups(limit:500,filter:{datetime_geq:$s,datetime_lt:$u}){count sum{totalNeurons} dimensions{modelId date}}}}}";
  let res;
  try {
    res = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { a: account, s: since, u: now.toISOString() } }), signal: AbortSignal.timeout(20000) });
  } catch (e) { return { notRead: `network: ${String(e?.message || e).slice(0, 60)}` }; }
  const j = await res.json().catch(() => null);
  const rows = j?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
  if (!Array.isArray(rows)) return { notRead: String(j?.errors?.[0]?.message || `HTTP ${res.status}`).slice(0, 80) };
  return { rows: rows.map((r) => ({ date: r.dimensions.date, model: r.dimensions.modelId, calls: r.count, neurons: Math.round(Number(r.sum?.totalNeurons || 0)) })) };
}

/** OpenRouter's own report of free-model requests today. { used, limit } or { notRead }. */
export async function openrouterUsage({ fetchImpl = fetch, key }) {
  if (!key) return { notRead: "no key set in the vault" };
  let res;
  try { res = await fetchImpl("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { return { notRead: `network: ${String(e?.message || e).slice(0, 60)}` }; }
  const j = await res.json().catch(() => null);
  const f = j?.data?.free_model_daily_requests;
  if (!f || typeof f.used !== "number" || typeof f.limit !== "number") return { notRead: `HTTP ${res.status}, no free-model count in the answer` };
  return { used: f.used, limit: f.limit };
}

/** The Today cell for one account from what the live read returned. Never blank, never guessed. */
export function todayCell(account, live, m, todayUtc) {
  if (!live || !Object.hasOwn(live, account.id)) return NOT_READ + (account.live ? " (run with --live)" : ": this provider has no read-only usage key here");
  const r = live[account.id];
  if (r.notRead) return `${NOT_READ}: ${r.notRead}`;
  if (r.rows) {
    const day = r.rows.filter((x) => x.date === todayUtc);
    const n = day.reduce((s, x) => s + x.neurons, 0);
    const cap = m.cloudflareFree.neuronsPerDay;
    return `${n.toLocaleString("en-US")} of ${cap.toLocaleString("en-US")} neurons today (${Math.round((n / cap) * 100)}%, UTC ${todayUtc})`;
  }
  if (typeof r.used === "number") return `${r.used} of ${r.limit} free-model requests today`;
  return NOT_READ;
}

// ─── render ─────────────────────────────────────────────────────────────────

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const accountName = (m, id) => m.accounts.find((a) => a.id === id)?.name || (id === ACCOUNT_UNRECORDED ? "account not recorded" : id);
const shortAcct = (m, id) => (m.accounts.find((a) => a.id === id)?.name || id).replace(/ \(.*$/, "").replace(/, Workers Paid.*/, "");

function orderCells(chains, m, kindId) {
  const owner = laneOwners(m);
  return asArray(chains.kinds[kindId].order).map((s, i) => `${i + 1}. ${s.lane}${s.model ? ` (${s.model})` : ""}${isMasked(s) ? ` ${MASKED}` : ""} [${shortAcct(m, owner[s.lane])}]`);
}

/** Build the whole model the two renderers print. */
export function buildModel({ chains, m, wpos, kindsText, snapshot, live, workflowSecretsBy, bindings, now = new Date() }) {
  const owner = laneOwners(m);
  const share = sharing(chains, m, wpos);
  const todayUtc = now.toISOString().slice(0, 10);
  const accounts = m.accounts.map((a) => ({
    ...a,
    today: todayCell(a, live, m, todayUtc),
    sharedBy: share[a.id].map((s) => ({
      name: s.process.name, id: s.process.id,
      via: [...new Set(s.via.map((v) => (v.via === "direct call" ? "direct call" : `${v.via}, step ${v.step} of ${v.of}`)))],
      neverReaches: false,
    })),
    secrets: Object.entries(m.secrets).filter(([, id]) => id === a.id).map(([n]) => n).sort(),
    models: [...new Set(asArray(a.lanes).flatMap((l) => laneModels(chains, l)))],
  }));
  // Claims the page makes about what a process does NOT reach: derived, so a plan change flips them.
  const processes = m.processes.map((pr) => {
    const hits = reach(pr, chains, wpos);
    const accts = [...new Set(hits.map((h) => owner[h.lane]).filter(Boolean))];
    return { ...pr, reaches: hits.map((h) => ({ ...h, account: owner[h.lane] })), accounts: accts };
  });
  const tierRules = snapshot?.tierRules || {};
  const sites = Object.entries(snapshot?.repos || {}).filter(([, r]) => r.searchLoop).map(([name, r]) => ({ name, ...r.searchLoop }))
    .sort((a, b) => (a.tier === b.tier ? a.name.localeCompare(b.name) : a.tier === "own" ? -1 : 1));
  // Which Search Loop sites pass each account's key, against whether the plan order reaches that account at all.
  const KEY_FIELD = { cf_main: "mainWorkersAi", cf2: "cf2", gemini: "gemini", openrouter: "openrouter" };
  for (const a of accounts) {
    const f = KEY_FIELD[a.id];
    if (!f || !sites.length) continue;
    const holders = sites.filter((x) => x[f] && !(f === "gemini" && x.tier === "friend")).map((x) => x.name);
    const reached = a.sharedBy.some((x) => x.id === "search-loop");
    a.siteKeys = { holders: holders.length, of: sites.length, reached, names: holders };
  }
  const aiBindings = [...bindings.map((b) => ({ ...b })), ...Object.entries(snapshot?.repos || {}).filter(([, r]) => r.aiBinding).map(([repo, r]) => ({ repo, file: r.aiBinding.file, accountPrefix: r.aiBinding.accountPrefix }))];
  return {
    chains, m, wpos, kindsText, accounts, processes, sites, tierRules, aiBindings, live, todayUtc,
    kinds: Object.entries(chains.kinds).map(([id, k]) => ({ id, name: k.name, label: k.label, words: kindsText?.kinds?.[id] || {}, order: orderCells(chains, m, id) })),
    claudeKeys: Object.entries(chains.claudeApiPool?.keys || {}).map(([id, k]) => ({ id, account: k.account, warn: k.warnCents / 100, stop: k.stopCents / 100, day: k.cycleStartDay })),
    claudeOrder: chains.claudeApiPool?.order || {},
    secretsByAccount: Object.entries(m.secrets).map(([name, id]) => ({ name, account: id, repos: Object.entries(workflowSecretsBy).filter(([, ns]) => ns.includes(name)).map(([r]) => r).sort() })),
    macJobs: asArray(snapshot?.macJobs), notOnThisMac: asArray(snapshot?.notOnThisMac), wposKinds: Object.keys(wpos?.kinds || {}).filter((k) => k !== "$comment"),
    readAt: snapshot?.readAt || null, geminiKeys: asArray(chains.geminiKeyPool), cooldown: chains.cooldownMinutes, workersMain: snapshot?.workersMain || null, engineKind: snapshot?.engineKind || null,
    owner,
  };
}
function laneModels(chains, lane) {
  const out = new Set();
  const m = chains.models || {};
  if (lane === "workers_ai_main" || lane === "workers_ai_cf2") {
    if (m.workers_ai) out.add(m.workers_ai);
    for (const k of Object.values(chains.kinds || {})) for (const s of asArray(k.order)) if (s.lane === lane && s.model) out.add(s.model);
  }
  return [...out];
}

export function renderMarkdown(model) {
  const { m } = model;
  const L = [];
  const h = (n, t) => L.push("", `${"#".repeat(n)} ${t}`, "");
  L.push("<!-- GENERATED by `npm run ai-map` from src/shared/aiMap/manifest.json and the code it names. Do not edit by hand: `npm run ai-map:check` fails when this file differs from a fresh generation. -->");
  L.push("# AI and accounts map");
  L.push("", "Which AI lane and account every process uses, what each account allows, what happens at its limit, and who pays. Read from code; a new lane, account, AI secret, `[ai]` binding or model-calling file fails CI until it is on the map.");
  L.push("", `Cloudflare's free allowance is ${m.cloudflareFree.neuronsPerDay.toLocaleString("en-US")} neurons a day per account on Workers Free and on Workers Paid, reset at ${m.cloudflareFree.resets}; Workers Paid then bills ${m.cloudflareFree.overagePer1000Neurons} per 1,000 neurons (read ${m.cloudflareFree.readAt} from ${m.providerDocs.cloudflare}).`);
  h(2, "1. By account: what shares it");
  for (const a of model.accounts) {
    L.push(`### ${a.name}`, "");
    L.push(`- **Provider:** ${a.company}${a.idPrefix ? `; account id starts \`${a.idPrefix}\`` : ""}`);
    L.push(`- **Lanes:** ${a.lanes.map((l) => `\`${l}\``).join(", ")}${a.models.length ? `; models: ${a.models.map((x) => `\`${x}\``).join(", ")}` : ""}`);
    L.push(`- **Limit:** ${a.limit}`);
    L.push(`- **At the limit:** ${a.atLimit}`);
    L.push(`- **Who pays:** ${a.pays}`);
    L.push(`- **Today:** ${a.today}`);
    if (a.secrets.length) L.push(`- **Secret names (never values):** ${a.secrets.map((s) => `\`${s}\``).join(", ")}`);
    if (a.id === "claude_api") for (const k of model.claudeKeys) L.push(`- **Key \`${k.id}\`** (${k.account}): warns at $${k.warn}, stops at $${k.stop}, credit month starts on the ${k.day}th`);
    if (a.id === "gemini") L.push(`- **Key pool (names):** ${model.geminiKeys.map((s) => `\`${s}\``).join(", ")}; a 429 cools a key ${model.cooldown} minutes`);
    if (a.siteKeys) L.push(`- **Search Loop sites that pass this account's key:** ${a.siteKeys.holders} of ${a.siteKeys.of}${a.siteKeys.reached ? "" : (a.siteKeys.holders ? `; the plan order (kind ${model.engineKind || "4"}) never reaches this account, so those keys are unused today and these sites would join it only if the order lists \`${a.lanes[0]}\``  : "; and the plan order never reaches it")}`);
    L.push(`- **Shared by ${a.sharedBy.length} process${a.sharedBy.length === 1 ? "" : "es"}:**`);
    if (!a.sharedBy.length) L.push("  - none reaches this account on the current plan");
    for (const s of a.sharedBy) L.push(`  - ${s.name}: ${s.via.join("; ")}`);
    L.push("");
  }
  h(2, "2. By process: what it uses, in order");
  for (const p of model.processes) {
    L.push(`### ${p.name}`, "", p.plain, "");
    L.push(`- **Repo:** \`${p.repo}\``);
    const steps = p.reaches.filter((r) => r.via.startsWith("kind") || r.via.startsWith("West Peek OS") || r.via === "direct call");
    const kindsUsed = [...new Set(steps.map((r) => r.via))];
    for (const v of kindsUsed) L.push(`- **${v}:** ${steps.filter((r) => r.via === v).map((r) => `${r.step}. \`${r.lane}\`${r.masked ? ` ${MASKED}` : ""} [${shortAcct(m, r.account)}]`).join(" → ")}`);
    L.push(`- **Accounts it can draw on:** ${p.accounts.map((id) => shortAcct(m, id)).join(", ") || "none"}`);
    L.push(`- **Limit:** ${p.limit}`);
    L.push(`- **At the limit:** ${p.atLimit}`);
    if (p.id === "search-loop" && model.tierRules.own) {
      const t = model.tierRules;
      L.push(`- **Tier ceilings (search-loop \`src/tier.mjs\`):** own sites: Gemini yes, main-account Workers AI stops at ${t.own.workersCeiling.toLocaleString("en-US")} neurons; friend sites: Gemini never, main-account stops at ${t.friend.workersCeiling.toLocaleString("en-US")} and at most ${t.friend.workersRunShare.toLocaleString("en-US")} in one run. These bind only a kind that lists \`workers_ai_main\`.`);
    }
    if (p.id === "workers-ai-bindings") for (const b of model.aiBindings) L.push(`- \`${b.repo}\` \`${b.file}\`${b.accountPrefix ? `: account id starts \`${b.accountPrefix}\`` : ": account set by the deploy token"}`);
    L.push("");
  }
  h(2, "3. The kinds (plain words and order, from chains.json)");
  L.push("| Kind | Used for | Order (account) |", "|---|---|---|");
  for (const k of model.kinds) L.push(`| ${k.words.title || k.label} | ${k.words.examples || ""} | ${k.order.join("<br>")} |`);
  h(2, "4. Search Loop sites and the lanes each can reach");
  L.push(model.sites.length ? "Read from each site's `search-loop.config.json` and its workflow's secret names (names only; whether a secret has a value is not read)." : "No site snapshot.", "");
  L.push("| Site | Tier | Gemini key passed | OpenRouter key passed | CF2 keys passed | Main-account keys passed |", "|---|---|---|---|---|---|");
  const yn = (b) => (b ? "yes" : "**no**");
  for (const s of model.sites) L.push(`| ${s.name} | ${s.tier} | ${s.tier === "friend" ? "never (friend tier)" : yn(s.gemini)} | ${yn(s.openrouter)} | ${yn(s.cf2)} | ${s.mainWorkersAi ? "yes" : "no"} |`);
  h(2, "5. Mac jobs that start a model");
  L.push(model.macJobs.length ? "Read from the installed launchd plists on her Mac." : "No Mac snapshot.", "");
  for (const j of model.macJobs) L.push(`- \`${j.label}\` runs \`${j.script}\``);
  h(2, "6. Secret names and the account each belongs to");
  L.push("| Secret name | Account | Read by workflows in |", "|---|---|---|");
  for (const s of model.secretsByAccount) L.push(`| \`${s.name}\` | ${accountName(m, s.account)} | ${s.repos.join(", ") || "vault or code only"} |`);
  h(2, "7. Not read, and open questions");
  L.push("- **Gemini free keys:** Google counts quota per project, not per key (daily quota resets midnight Pacific). Which project each pooled key belongs to is not recorded anywhere in code, so the real shared quota is unknown. There is no read-only usage key.");
  L.push("- **Claude seat, Codex, Antigravity:** no read-only usage key; the plan limits are the providers' own.");
  L.push("- **Claude API spend:** the ledger needs the Boss OS owner session; this page does not read it.");
  L.push("- **Account not recorded:** " + (Object.entries(m.secrets).filter(([, id]) => id === ACCOUNT_UNRECORDED).map(([n]) => `\`${n}\``).join(", ") || "none") + " name a Cloudflare account the map does not know.");
  L.push("- **Per-process Workers AI use:** Cloudflare's analytics group by model and day, not by caller, so a process's own use cannot be read, only the account's.");
  h(2, "8. Sources");
  L.push(`Cloudflare: ${m.providerDocs.cloudflare} · OpenRouter: ${m.providerDocs.openrouter} · Google AI Studio: ${m.providerDocs.gemini}`);
  L.push("", `Sibling repos last read ${model.readAt || "never"} (\`npm run ai-map -- --refresh-siblings\`).`);
  L.push("", "Read from: `src/shared/models/chains.json`, `docs/model-plan/west-peek-os-modelOrder.json`, `docs/model-plan/kinds.json`, `src/shared/aiMap/manifest.json`, `src/shared/aiMap/siblings.json` (her other checkouts, written by `npm run ai-map -- --refresh-siblings`), `wrangler.toml` and `.github/workflows/*` here.");
  return L.join("\n") + "\n";
}

export function renderHtml(model) {
  const { m } = model;
  const yn = (b) => (b ? "yes" : "<b>no</b>");
  const parts = [];
  const todayBlock = (a) => `<p class="today"><b>Today:</b> ${esc(a.today)}</p>`;
  parts.push(`<section><h2>1. By account: what shares it</h2>`);
  for (const a of model.accounts) {
    parts.push(`<article class="card"><h3>${esc(a.name)}</h3>`);
    parts.push(`<p class="meta">${esc(a.company)}${a.idPrefix ? ` · account id starts <code>${esc(a.idPrefix)}</code>` : ""} · lanes ${a.lanes.map((l) => `<code>${esc(l)}</code>`).join(", ")}</p>`);
    parts.push(todayBlock(a));
    parts.push(`<dl><dt>Limit</dt><dd>${esc(a.limit)}</dd><dt>At the limit</dt><dd>${esc(a.atLimit)}</dd><dt>Who pays</dt><dd>${esc(a.pays)}</dd></dl>`);
    if (a.id === "claude_api") parts.push(`<p>${model.claudeKeys.map((k) => `Key <code>${esc(k.id)}</code> (${esc(k.account)}): warns at $${k.warn}, stops at $${k.stop}, credit month from the ${k.day}th`).join("<br>")}</p>`);
    if (a.id === "gemini") parts.push(`<p>Key pool: ${model.geminiKeys.map((s) => `<code>${esc(s)}</code>`).join(" ")}; a 429 cools a key ${model.cooldown} minutes.</p>`);
    if (a.siteKeys) parts.push(`<p><b>Search Loop sites that pass this account's key:</b> ${a.siteKeys.holders} of ${a.siteKeys.of}${a.siteKeys.reached ? "" : (a.siteKeys.holders ? `. The plan order (kind ${esc(model.engineKind || "4")}) never reaches this account, so those keys are unused today; the sites would join it only if the order lists <code>${esc(a.lanes[0])}</code>.` : ". The plan order never reaches it.")}</p>`);
    parts.push(`<h4>Shared by ${a.sharedBy.length} process${a.sharedBy.length === 1 ? "" : "es"}</h4>`);
    parts.push(a.sharedBy.length ? `<ul>${a.sharedBy.map((s) => `<li><b>${esc(s.name)}</b><span class="via">${esc(s.via.join("; "))}</span></li>`).join("")}</ul>` : "<p>None reaches this account on the current plan.</p>");
    if (a.secrets.length) parts.push(`<details><summary>Secret names (never values)</summary><p>${a.secrets.map((s) => `<code>${esc(s)}</code>`).join(" ")}</p></details>`);
    parts.push(`</article>`);
  }
  parts.push(`</section><section><h2>2. By process: what it uses, in order</h2>`);
  for (const p of model.processes) {
    const steps = p.reaches.filter((r) => r.via.startsWith("kind") || r.via.startsWith("West Peek OS") || r.via === "direct call");
    const kindsUsed = [...new Set(steps.map((r) => r.via))];
    parts.push(`<article class="card"><h3>${esc(p.name)}</h3><p>${esc(p.plain)}</p><p class="meta">Repo <code>${esc(p.repo)}</code> · draws on ${esc(p.accounts.map((id) => shortAcct(m, id)).join(", ") || "none")}</p>`);
    for (const v of kindsUsed) parts.push(`<p class="chain"><b>${esc(v)}</b> ${steps.filter((r) => r.via === v).map((r) => `<span class="step">${r.step}. <code>${esc(r.lane)}</code>${r.masked ? ` ${MASKED}` : ""} <i>${esc(shortAcct(m, r.account))}</i></span>`).join('<span class="arrow">→</span>')}</p>`);
    parts.push(`<dl><dt>Limit</dt><dd>${esc(p.limit)}</dd><dt>At the limit</dt><dd>${esc(p.atLimit)}</dd></dl>`);
    if (p.id === "search-loop" && model.tierRules.own) {
      const t = model.tierRules;
      parts.push(`<p><b>Tier ceilings</b> (search-loop <code>src/tier.mjs</code>): own sites use Gemini and stop the main account at ${t.own.workersCeiling.toLocaleString("en-US")} neurons; friend sites never use Gemini, stop at ${t.friend.workersCeiling.toLocaleString("en-US")}, at most ${t.friend.workersRunShare.toLocaleString("en-US")} in one run. These bind only a kind that lists <code>workers_ai_main</code>.</p>`);
    }
    if (p.id === "workers-ai-bindings") parts.push(`<ul>${model.aiBindings.map((b) => `<li><code>${esc(b.repo)}</code> <code>${esc(b.file)}</code> ${b.accountPrefix ? `account id starts <code>${esc(b.accountPrefix)}</code>` : "account set by the deploy token"}</li>`).join("")}</ul>`);
    parts.push(`</article>`);
  }
  parts.push(`</section><section><h2>3. The kinds (from chains.json)</h2><div class="scroll"><table><thead><tr><th>Kind</th><th>Used for</th><th>Order [account]</th></tr></thead><tbody>`);
  for (const k of model.kinds) parts.push(`<tr><td>${esc(k.words.title || k.label)}</td><td>${esc(k.words.examples || "")}</td><td>${k.order.map(esc).join("<br>")}</td></tr>`);
  parts.push(`</tbody></table></div></section><section><h2>4. Search Loop sites and the lanes each can reach</h2><p>From each site's <code>search-loop.config.json</code> and the secret names its workflow passes (names only).</p><div class="scroll"><table><thead><tr><th>Site</th><th>Tier</th><th>Gemini</th><th>OpenRouter</th><th>CF2</th><th>Main account</th></tr></thead><tbody>`);
  for (const s of model.sites) parts.push(`<tr><td>${esc(s.name)}</td><td>${esc(s.tier)}</td><td>${s.tier === "friend" ? "never (friend tier)" : yn(s.gemini)}</td><td>${yn(s.openrouter)}</td><td>${yn(s.cf2)}</td><td>${s.mainWorkersAi ? "yes" : "no"}</td></tr>`);
  parts.push(`</tbody></table></div></section><section><h2>5. Mac jobs that start a model</h2>`);
  parts.push(model.macJobs.length ? `<ul>${model.macJobs.map((j) => `<li><code>${esc(j.label)}</code> runs <code>${esc(j.script)}</code></li>`).join("")}</ul>` : "<p>No Mac snapshot.</p>");
  parts.push(`</section><section><h2>6. Secret names and their account</h2><div class="scroll"><table><thead><tr><th>Secret name</th><th>Account</th><th>Read by workflows in</th></tr></thead><tbody>`);
  for (const s of model.secretsByAccount) parts.push(`<tr><td><code>${esc(s.name)}</code></td><td>${esc(accountName(m, s.account))}</td><td>${esc(s.repos.join(", ") || "vault or code only")}</td></tr>`);
  parts.push(`</tbody></table></div></section><section><h2>7. Not read, and open questions</h2><ul>
<li><b>Gemini free keys:</b> Google counts quota per project, not per key (daily quota resets midnight Pacific). Which project each pooled key belongs to is not recorded in code, so the real shared quota is unknown. No read-only usage key.</li>
<li><b>Claude seat, Codex, Antigravity:</b> no read-only usage key; the plan limits are the providers' own.</li>
<li><b>Claude API spend:</b> the ledger needs the Boss OS owner session; this page does not read it.</li>
<li><b>Account not recorded:</b> ${Object.entries(m.secrets).filter(([, id]) => id === ACCOUNT_UNRECORDED).map(([n]) => `<code>${esc(n)}</code>`).join(", ") || "none"} name a Cloudflare account the map does not know.</li>
<li><b>Per-process Workers AI use:</b> Cloudflare's analytics group by model and day, not by caller, so only the account's use is read.</li></ul></section>`);
  const liveRows = liveTables(model);
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI and accounts map</title><style>${CSS}</style></head><body><main>
<h1>AI and accounts map</h1>
<p class="lede">Which AI lane and account every process uses, what each account allows, what happens at its limit, and who pays. Generated from code, so it cannot drift: a new lane, account, AI secret or <code>[ai]</code> binding fails CI until it is on this page.</p>
<p class="rule">Cloudflare gives each account ${m.cloudflareFree.neuronsPerDay.toLocaleString("en-US")} free neurons a day (Workers Free and Workers Paid alike), reset at ${esc(m.cloudflareFree.resets)}. Workers Paid then bills ${esc(m.cloudflareFree.overagePer1000Neurons)} per 1,000 neurons; a free account's calls just fail.</p>
${model.live ? "" : `<p class="note">Today cells say "not read" unless this page was generated with <code>--live</code>.</p>`}${liveRows}`;
  const foot = `<footer><p>Sibling repos last read ${esc(model.readAt || "never")}. Sources: <a href="${esc(m.providerDocs.cloudflare)}">Cloudflare Workers AI pricing</a> · <a href="${esc(m.providerDocs.openrouter)}">OpenRouter limits</a> · <a href="${esc(m.providerDocs.gemini)}">Google AI Studio rate limits</a>. Read from <code>chains.json</code>, the West Peek OS order snapshot, <code>manifest.json</code>, <code>siblings.json</code>, wrangler files and workflows.</p></footer></main></body></html>\n`;
  return head + parts.join("") + foot;
}

function liveTables(model) {
  if (!model.live) return "";
  const out = [`<section><h2>Today, read live (${esc(model.todayUtc)} UTC)</h2><div class="scroll"><table><thead><tr><th>Account</th><th>Day (UTC)</th><th>Model</th><th>Calls</th><th>Neurons</th></tr></thead><tbody>`];
  for (const a of model.accounts) {
    const r = model.live[a.id];
    if (!r) continue;
    if (r.notRead) { out.push(`<tr><td>${esc(shortAcct(model.m, a.id))}</td><td colspan="4">not read: ${esc(r.notRead)}</td></tr>`); continue; }
    if (r.rows) {
      if (!r.rows.length) out.push(`<tr><td>${esc(shortAcct(model.m, a.id))}</td><td colspan="4">no calls in the last 3 days</td></tr>`);
      for (const x of [...r.rows].sort((p, q) => q.date.localeCompare(p.date) || q.neurons - p.neurons)) out.push(`<tr><td>${esc(shortAcct(model.m, a.id))}</td><td>${esc(x.date)}</td><td><code>${esc(x.model)}</code></td><td>${x.calls}</td><td>${x.neurons.toLocaleString("en-US")}</td></tr>`);
    } else if (typeof r.used === "number") out.push(`<tr><td>${esc(shortAcct(model.m, a.id))}</td><td>${esc(model.todayUtc)}</td><td>free models</td><td>${r.used}</td><td>limit ${r.limit} requests</td></tr>`);
  }
  out.push(`</tbody></table></div><p class="note">Cloudflare groups by model and day, not by caller, and can lag a few minutes: it shows an account's use, not which process made it.</p></section>`);
  return out.join("");
}

const CSS = `:root{color-scheme:light dark;--bg:#fbfaf7;--fg:#1c1b19;--mut:#5d5a54;--card:#fff;--line:#dcd8cf;--acc:#1f5f8b}
@media(prefers-color-scheme:dark){:root{--bg:#161513;--fg:#ece9e2;--mut:#a29e94;--card:#201f1c;--line:#37352f;--acc:#7fb4d9}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:980px;margin:0 auto;padding:20px 16px 48px}h1{font-size:1.7rem;margin:.2em 0}h2{font-size:1.25rem;margin:1.8em 0 .6em;border-bottom:1px solid var(--line);padding-bottom:.25em}h3{margin:.1em 0 .3em;font-size:1.05rem}h4{margin:.8em 0 .2em;font-size:.95rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:12px 0}.meta,.lede,.note,.via{color:var(--mut)}.via{display:block;font-size:.9rem}
.today{background:rgba(31,95,139,.1);border-left:3px solid var(--acc);padding:6px 10px;margin:8px 0;border-radius:4px}.rule{border-left:3px solid var(--acc);padding-left:10px}
dl{margin:.4em 0}dt{font-weight:600;margin-top:.5em}dd{margin:0}code{font:.85em ui-monospace,Menlo,monospace;background:rgba(127,127,127,.15);padding:1px 4px;border-radius:4px;overflow-wrap:anywhere}
.chain{margin:.4em 0;line-height:2}.step{display:inline-block;border:1px solid var(--line);border-radius:6px;padding:0 6px;margin:2px 0}.arrow{margin:0 4px;color:var(--mut)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}th{white-space:nowrap}
ul{padding-left:1.2em}li{margin:.3em 0}details{margin:.5em 0}footer{margin-top:2em;color:var(--mut);font-size:.85rem}a{color:var(--acc)}`;
