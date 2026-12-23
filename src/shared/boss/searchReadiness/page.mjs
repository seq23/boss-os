/**
 * THE PINNED CHECKLIST PAGE, RENDERED FROM THE MANIFEST — so the page and the weekly checks are one
 * definition (owner, 25 Oct 2026). `page-template.html` is the page as published with each phase's
 * items cut out and a `<!--PHASE:X-->` marker left in their place; every item, its why, its how and
 * what the Monday audit does with it come from `checklist.json`. Pure: `renderChecklistPage(checklist,
 * template)` returns the HTML. `scripts/ops/search-readiness-page.mjs` writes it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { siteSection } from "./audit.mjs";
import { knownLimit, knownWords } from "./verdicts.mjs";

export const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), "page-template.html");
export const loadTemplate = () => readFileSync(TEMPLATE_PATH, "utf8");

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const STYLE = `
  .check { margin: 6px 0 0; font-size: 13px; color: var(--muted, #666); }
  .check b { font-weight: 600; }
  .check.manual b { color: var(--muted, #666); }
  .standings td:first-child { white-space: nowrap; }
  .standings .ok { color: var(--ok, #2b7a4b); }
  .gold { color: var(--warn); }
  .diag { margin: 4px 0 0; padding-left: 18px; font-size: 13px; white-space: normal; }`;

export function renderItem(item) {
  const label = item.title_html ?? esc(item.title);
  const burned = item.burned ? ' <span class="bad">burned</span>' : "";
  const c = item.check;
  const check = c.mode === "auto"
    ? `<p class="check"><b>Checked every Monday on every grid repo site it applies to:</b> ${esc(c.how)}</p>`
    : `<p class="check manual"><b>Checked by hand:</b> ${esc(c.reason)}</p>`;
  return `    <div class="item" data-id="${item.id}"><input type="checkbox" id="${item.id}"><div><label class="t" for="${item.id}">${label}${burned}</label><p class="why">${item.why_html}</p><p class="how">${item.how_html}</p>${check}</div></div>`;
}

export function renderPhase(phase, items) {
  return [
    `<section class="phase" data-phase="${phase.id}">`,
    `    <div class="phase-head"><h2>${esc(phase.title)}</h2><span class="when">${esc(phase.when)}</span><span class="count"></span></div>`,
    ...items.map(renderItem),
    "  </section>",
  ].join("\n");
}

/**
 * "WHERE EVERY SITE STANDS" — one row per grid repo site from a Monday results file
 * (`~/.boss-os/search-readiness/results-<day>.json`): its repo, the automatic checks that passed of
 * those with a verdict, and each failing item by id and title. Counts are computed here, never typed.
 */
export function standingsSummary(results, { categories = null, section = "mine" } = {}) {
  // Her sites and her friends' sites are counted apart (repo categories, personal brain; 1 Nov 2026).
  const sites = (results?.sites ?? []).filter((s) => siteSection(s.site, categories) === section);
  let pass = 0, failing = 0, notChecked = 0;
  for (const s of sites) for (const r of s.results ?? []) {
    if (r.status === "pass") pass++; else if (r.status === "fail") failing++; else if (r.status === "not_checked") notChecked++;
  }
  return { sites: sites.length, checks: pass + failing, failing, notChecked, day: results?.day ?? null };
}

function standingRows(sites, title, now) {
  return [...sites]
    // Grouped by business (owner, 7 Nov 2026: an Industry Guides vertical such as dentistryguides.com
    // is never a business of its own), then the most failing first within it.
    .sort((a, b) => String(a.site?.business ?? a.site?.domain).localeCompare(String(b.site?.business ?? b.site?.domain)) || (b.failing?.length ?? 0) - (a.failing?.length ?? 0) || String(a.site?.domain).localeCompare(String(b.site?.domain)))
    .map((s) => {
      const res = s.results ?? [];
      const passed = res.filter((r) => r.status === "pass").length;
      const judged = res.filter((r) => r.status === "pass" || r.status === "fail").length;
      const fails = res.filter((r) => r.status === "fail");
      const cell = fails.length
        ? fails.map((r) => { const k = knownLimit(s.site, r.id, now); return `<b>${esc(r.id)}</b> ${esc(title[r.id] ?? "")}${k ? ` <span class="muted">(${esc(knownWords(k))})</span>` : ""}`; }).join("<br>")
        : '<span class="ok">nothing failing</span>';
      // Not on the search loop yet: said once, informational (the rollout owns adoption, wave by wave).
      const loopNote = res.find((r) => r.status === "skipped" && !r.offOnPurpose)?.detail;
      // Switched off on purpose: said in the site's row with the config's own reason.
      const off = res.find((r) => r.offOnPurpose);
      // The leads line under the site's name (3 Nov 2026): her own sites only; a client site has none.
      const leads = s.leads?.line ? `<br><span class="${s.leads.red ? "bad" : "muted"}" data-leads="${esc(s.leads.status)}">${esc(s.leads.line)}</span>` : "";
      // Which searches win (engine v1.6.0 lanes, 3 Nov 2026): "not read" or "lanes start with engine v1.6", never 0.
      const lanes = s.lanes?.line ? `<br><span class="muted" data-lanes>${esc(s.lanes.line)}</span>` : "";
      return `      <tr data-site="${esc(s.site?.domain ?? "")}"><td>${siteName(s.site)}${leads}${lanes}${outcomeCell(s)}</td><td><code>${esc(s.site?.repo ?? "no repo")}</code></td><td>${passed} of ${judged}</td><td>${cell}${loopNote ? `<br><span class="muted">${esc(loopNote)}</span>` : ""}${off ? `<br><span class="muted" data-off-on-purpose><b>${esc(off.id)}</b> ${esc(off.detail)}</span>` : ""}</td></tr>`;
    });
}

/** "Industry Guides · dentistryguides.com", with a "sunsetting" note when the site is being let go. */
export function siteName(site) {
  const d = esc(site?.domain ?? "");
  const name = site?.business ? `<b>${esc(site.business)}</b> · ${d}` : d;
  return site?.sunsetting ? `${name} <span class="muted" data-sunsetting>sunsetting</span>` : name;
}

/**
 * The outcome under the site's name (3 Nov 2026): red (more than half gone) or gold (slipping) with
 * the diagnosis, at most six lines, in the site's OWN row; "not read: <reason>" when Google's numbers
 * were not read. A client's numbers never leave its row.
 */
function outcomeCell(s) {
  const o = s.outcome;
  if (!o) return "";
  if (o.status === "not_read") return `<br><span class="muted" data-outcome="not_read">Google's numbers: not read: ${esc(o.why ?? "")}</span>`;
  if (o.status !== "red" && o.status !== "gold") return "";
  const cls = o.status === "red" ? "bad" : "gold";
  const label = o.status === "red" ? "Google dropped it" : "Slipping in Google";
  const diag = (s.diagnosis?.text ?? []).slice(0, 7).map((l) => `<li>${esc(l)}</li>`).join("");
  return `<br><span class="${cls}" data-outcome="${o.status}">${label}: ${esc(o.reasons.map((r) => r.text).join("; "))}</span>${diag ? `<ul class="diag" data-diagnosis="${esc(s.diagnosis.status)}">${diag}</ul>` : ""}`;
}

function table(rows) {
  return [
    `  <div class="tbl"><table class="standings">`,
    `    <thead><tr><th>Site</th><th>Repo</th><th>Passed</th><th>Failing</th></tr></thead>`,
    `    <tbody>`,
    ...rows,
    `    </tbody>`,
    `  </table></div>`,
  ];
}

/**
 * "Where every site stands" (her own sites), then "Friends' sites" apart: a friend's or client's site
 * is audited the same and its standing is visible, but it is clearly not hers (repo categories,
 * personal brain, 1 Nov 2026). Unreadable categories are said, and every site then shows as hers.
 */
export function renderStandings(results, checklist, { categories = null } = {}) {
  const title = Object.fromEntries(checklist.items.map((i) => [i.id, i.title]));
  const sum = standingsSummary(results, { categories });
  const all = results?.sites ?? [];
  const mine = all.filter((s) => siteSection(s.site, categories) === "mine");
  const friends = all.filter((s) => siteSection(s.site, categories) === "friends");
  const fsum = standingsSummary(results, { categories, section: "friends" });
  // A known limit is said only while it still held on the day of the results.
  const now = results?.day ? Date.parse(`${results.day}T12:00:00Z`) : Date.now();
  return [
    `  <h2 id="standings">Where every site stands</h2>`,
    // Outcome and quality red lines first (2 Nov 2026): did Google keep showing the site, are the pages worth quoting.
    ...((results?.red_lines ?? []).length ? [`  <ul class="red-lines" data-red="${results.red_lines.length}">`, ...results.red_lines.map((r) => `    <li class="bad">${esc(r.line)}</li>`), `  </ul>`] : []),
    // Gold, her own sites only up here (a friend's stays in its own row below).
    ...(() => { const g = (results?.gold_lines ?? []).filter((r) => mine.some((s) => s.site?.domain === r.domain)); return g.length ? [`  <ul class="gold-lines" data-gold="${g.length}">`, ...g.map((r) => `    <li class="gold">Slipping: ${esc(r.line)}</li>`), `  </ul>`] : []; })(),
    ...(categories?.problem ? [`  <p class="muted">Your repo categories could not be read (${esc(categories.problem)}), so every site is listed here.</p>`] : []),
    `  <p data-standings="${sum.sites}/${sum.checks}/${sum.failing}">The Monday audit of ${esc(sum.day ?? "the latest week")}: <b>${sum.sites} sites, ${sum.checks} automatic checks with a verdict, ${sum.failing} failing</b>${sum.notChecked ? ` (${sum.notChecked} could not be checked that week)` : ""}. Every failure is a fix brief Danielle works on Tuesday.</p>`,
    ...table(standingRows(mine, title, now)),
    ...(friends.length ? [
      `  <h2 id="friends-sites">Friends' sites</h2>`,
      `  <p data-friends-standings="${fsum.sites}/${fsum.checks}/${fsum.failing}">Friends' and clients' sites, audited the same way. Their results stay in their own repos; you hear about one only when it needs you. <b>${fsum.sites} sites, ${fsum.failing} checks failing.</b></p>`,
      ...table(standingRows(friends, title, now)),
    ] : []),
  ].join("\n");
}

export function renderChecklistPage(checklist, template, { results = null, categories = null } = {}) {
  let html = template;
  if (!html.includes("<!--STANDINGS-->")) throw new Error("the page template has no <!--STANDINGS-->");
  html = html.replace("<!--STANDINGS-->", results ? renderStandings(results, checklist, { categories }) : "");
  for (const phase of checklist.phases) {
    const marker = `<!--PHASE:${phase.id}-->`;
    if (!html.includes(marker)) throw new Error(`the page template has no ${marker}`);
    html = html.replace(marker, renderPhase(phase, checklist.items.filter((i) => i.phase === phase.id)));
  }
  const left = html.match(/<!--PHASE:\w+-->/);
  if (left) throw new Error(`the manifest has no phase for ${left[0]}`);
  const auto = checklist.items.filter((i) => i.check.mode === "auto").length;
  html = html.replace("</style>", `${STYLE}\n</style>`);
  return html.replace("<!--MANIFEST-->", "").replace(/(<body[^>]*>)/i, `$1\n<!-- Rendered from boss-os src/shared/boss/searchReadiness/checklist.json: ${checklist.items.length} items, ${auto} checked automatically every Monday, ${checklist.items.length - auto} by hand. -->`);
}
