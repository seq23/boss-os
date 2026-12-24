/**
 * EVERY LINK IN A BRIEFING IS THE PUBLISHER'S OWN, AND IT ANSWERS (her order, 24 Dec 2026).
 *
 * Antigravity's search hands back `vertexaisearch.cloud.google.com` redirect links: they are not an article a person can
 * check, and they expire. Each one is followed to where it lands. A link that does not land on a publisher's page that
 * answers is removed from the source list, the `[n]` citations are renumbered, and a claim that rested only on removed
 * links is removed with them. A bot wall's 403 or a rate limit's 429 still counts as answering (the page exists), the
 * same rule `sourcesReachable` applies in the worker. If NOTHING answered, the check itself could not look: `blind`, and
 * the caller must treat the run as failed, never as checked.
 */
export const REDIRECT_HOSTS = ["vertexaisearch.cloud.google.com"];
const URL_RE = /https?:\/\/[^\s"'<>\]\[()]+[^\s"'<>\]\[().,;:!?]/g;
const CITE_RE = /\s?\[(\d+(?:\s*,\s*\d+)*)\]/g;
const DROP = Symbol("dropped");

const isRedirect = (url) => {
  try { return REDIRECT_HOSTS.includes(new URL(url).hostname); } catch { return true; }
};

/** The publisher URL a link lands on, or null. `answered` says whether anything came back at all. */
async function land(url, fetchImpl, timeoutMs) {
  try {
    const res = await fetchImpl(url, {
      method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "Mozilla/5.0 (compatible; source-check/1.0)", accept: "text/html,*/*" },
    });
    await res.body?.cancel?.().catch(() => {});
    const final = res.url || url;
    const gone = res.status === 404 || res.status === 410 || res.status >= 500 || isRedirect(final);
    return { to: gone ? null : final, answered: true };
  } catch {
    return { to: null, answered: false };
  }
}

const stringsIn = (node, out = []) => {
  if (typeof node === "string") out.push(node);
  else if (node && typeof node === "object") for (const v of Object.values(node)) stringsIn(v, out);
  return out;
};

export async function resolveReportLinks(report, { fetchImpl = fetch, timeoutMs = 10_000, max = 80 } = {}) {
  const sources = Array.isArray(report?.sources) ? report.sources : [];
  /* A source link is taken whole: one with brackets in it (a Wikipedia title) is not cut short by the pattern. */
  const urls = [...new Set([
    ...sources.map((s) => (typeof s?.url === "string" ? s.url.trim() : "")).filter((u) => /^https?:/.test(u)),
    ...stringsIn(report).flatMap((s) => s.match(URL_RE) ?? []),
  ])];
  const landed = new Map();
  let answered = 0;
  const queue = urls.slice(0, max);
  while (queue.length) {
    await Promise.all(queue.splice(0, 8).map(async (u) => {
      const r = await land(u, fetchImpl, timeoutMs);
      if (r.answered) answered++;
      landed.set(u, r.to);
    }));
  }
  if (urls.length && answered === 0) return { report, blind: true, checked: urls.length, droppedSources: 0, droppedClaims: 0 };

  /* OLD 1-BASED INDEX -> NEW, or null for a removed source. */
  const renumber = new Map();
  const kept = [];
  const gone = [];
  sources.forEach((s, i) => {
    const url = typeof s?.url === "string" ? s.url.trim() : "";
    const to = landed.get(url) ?? null;
    if (to) { kept.push({ ...s, url: to }); renumber.set(i + 1, kept.length); }
    else { gone.push(s); renumber.set(i + 1, null); }
  });

  let droppedClaims = 0;
  const liveCite = (text) => [...text.matchAll(CITE_RE)].some((m) => m[1].split(",").some((n) => renumber.get(Number(n))))
    || (text.match(URL_RE) ?? []).some((u) => landed.get(u));
  const deadOnly = (text) => {
    const cites = [...text.matchAll(CITE_RE)].flatMap((m) => m[1].split(",").map(Number)).filter((n) => renumber.has(n));
    const links = text.match(URL_RE) ?? [];
    return (cites.length + links.length > 0) && !liveCite(text);
  };
  const line = (text) => {
    if (deadOnly(text)) { droppedClaims++; return DROP; }
    return text
      .replace(CITE_RE, (whole, list) => {
        const next = list.split(",").map((n) => (renumber.has(Number(n)) ? renumber.get(Number(n)) : Number(n))).filter(Boolean);
        return next.length ? `${whole.startsWith(" ") ? " " : ""}[${next.join(", ")}]` : "";
      })
      .replace(URL_RE, (u) => landed.get(u) ?? "");
  };
  const walk = (node) => {
    if (typeof node === "string") return line(node);
    if (Array.isArray(node)) return node.map((v) => (v && typeof v === "object" && !Array.isArray(v) ? item(v) : walk(v))).filter((v) => v !== DROP);
    if (node && typeof node === "object") {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]).map(([k, v]) => [k, v === DROP ? "" : v]));
    }
    return node;
  };
  /* An item (a headline) is one claim: when everything it cites is gone, the whole item goes. */
  const item = (node) => {
    const all = stringsIn(node).join("\n");
    if (deadOnly(all)) { droppedClaims++; return DROP; }
    return walk(node);
  };

  const section = (sec) => {
    if (!sec || typeof sec !== "object") return sec;
    const refs = Array.isArray(sec.sources) ? sec.sources : [];
    const nextRefs = refs.map((r) => {
      if (typeof r === "number") return renumber.has(r) ? renumber.get(r) : r;
      const lost = gone.some((s) => s?.url === r || s?.name === r);
      return lost ? null : landed.get(r) ?? r;
    }).filter(Boolean);
    const restsOnGone = refs.length > 0 && nextRefs.length === 0;
    const out = {};
    for (const [k, v] of Object.entries(sec)) {
      if (k === "key" || k === "heading") { out[k] = v; continue; }
      if (k === "sources") { out[k] = nextRefs; continue; }
      let value = v;
      if (restsOnGone) {
        /* Nothing under this section's own list survived, so only a line with a live citation of its own stays. */
        const stays = (x) => liveCite(stringsIn(x).join("\n"));
        if (Array.isArray(value)) { droppedClaims += value.filter((x) => !stays(x)).length; value = value.filter(stays); }
        else if (value && !stays(value)) { droppedClaims++; value = typeof value === "string" ? "" : null; }
      }
      const next = walk(value);
      out[k] = next === DROP ? "" : next;
    }
    return out;
  };

  const out = {};
  for (const [k, v] of Object.entries(report ?? {})) {
    if (k === "sources") out[k] = kept;
    else if (k === "sections" && Array.isArray(v)) out[k] = v.map(section);
    else { const next = walk(v); out[k] = next === DROP ? "" : next; }
  }
  if (gone.length || droppedClaims) {
    out.gaps = [...(Array.isArray(out.gaps) ? out.gaps : []), {
      wanted: "Claims whose only source link did not open",
      why: `${gone.length} source link(s) did not open on a publisher's page and were removed, with ${droppedClaims} line(s) that rested only on them.`,
    }];
  }
  return { report: out, blind: false, checked: urls.length, droppedSources: gone.length, droppedClaims };
}
