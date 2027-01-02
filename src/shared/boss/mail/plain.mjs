/**
 * EVERY EMAIL SHE GETS FROM BOSS OS, IN ONE PLAIN LAYOUT (owner, 22 Oct 2026; Decide-first, 23 Oct 2026).
 *
 * Her words, 22 Oct: "U need to fix the massive problem of all the emails from the boss OS agents being
 * confusing hard to read hard to understand. Lots of jargon not formatted well." Her inbox review on
 * 22–23 Oct then found nine Boss OS emails in two days and none useful to a busy executive: raw Gmail
 * ids ("Open 1a08831e… in Gmail"), shell commands, /api paths, PR numbers, UTC times, `#simone` tags,
 * jargon ("friction", "seat", "That is an answer, not an empty run"), "Needs a look" next to "Nothing
 * needed", the same bounce line three times, and a "Stopped" email three hours after the fix.
 *
 * ONE MODULE, EVERY SENDER. The Mac sends through `scripts/ops/notify.mjs` (`employeeMail` →
 * `postEmployeeMail`, which every Mac sender reaches), and the Worker answers her mail with
 * `message.reply()` through `plainReply` (src/worker/boss/intake/mailRefs.ts). Both lay out here, and
 * both run THE GATE (`plainProblems`) on what was laid out: an email that fails it is HELD — logged and
 * turned into a fix job for the team — and never sent (`postEmployeeMail`, `plainReply`). The gate is
 * also a registered validator (`npm run validate:email-plain`) run over blurred copies of the 22–23 Oct
 * emails (each must fail) and a sample of every sender (each must pass).
 *
 * THE LAYOUT, in this order (rule 2, 23 Oct 2026):
 *   1. the first line says what happened, in everyday words;
 *   2. "Decide (N)" — at most three things only she can decide, each with one-tap buttons
 *      (Yes / No / Call / Open the email / Approve the draft / Send as is / Edit, then send / Skip) — or
 *      "Nothing to decide — this is just so you know.";
 *   3. the sections (a deal grid, a "Done for you" list, Valerie's boxed list …);
 *   4. the employee's name, once; then an optional small postscript (the 8Raise line).
 *
 * A PROBLEM EMAIL (`layoutProblem`, rule 3) is three labelled parts instead — What happened → What we
 * did → Status (done, or when) — sent only once the fix is running; a Decide item (one button) comes
 * first only when she alone can act.
 *
 * THE REPLY TOKENS LEAVE THE VISIBLE TEXT. `[rc_…]`, `[dd_…]`, `[tsk_…]`, `[cw_…]` and `[kml_…]`
 * are pulled out into `refs`, sent in the `X-Boss-Ref` header, and recorded against the sent message's
 * Message-ID (`boss_mail_refs`); her reply quotes that Message-ID and the inbound handler reads the refs
 * back from it (`refsForChain`). Nothing she sees carries a code.
 */
import { AI_LINE_STYLE } from "./aiLine.mjs";
import { wallClock } from "../schedule/clock.mjs";

/** Words that stay in capitals: real acronyms, not shouting. */
export const ACRONYMS = new Set([
  "AI", "API", "CEO", "CFO", "CI", "CSV", "DKIM", "DMARC", "DNS", "FAQ", "FYI", "GP", "HTML", "ID", "IDS", "IPO", "IRA",
  "KDP", "LLC", "LP", "LPS", "NYC", "OK", "PDF", "PR", "PRS", "SEO", "SMS", "SPF", "TLC", "TV", "UK", "URL", "US", "USA",
  "UTC", "VC", "PNG", "AM", "PM", "ET", "CT", "PT", "Q1", "Q2", "Q3", "Q4", "ABA", "ADHD", "TRT", "IV", "LGCV", "OS",
  "SPV", "ESOP", "RSU", "IRS", "SEC", "FINRA", "BD", "AUM", "HNW", "YC", "ISBN", "DMs", "HQ", "ASAP", "EOD", "USCIS",
  // 24 Oct 2026: the briefing came through as "wti", "php", "cvss", "uae". Real names, kept as written.
  "WTI", "PHP", "CVSS", "CVE", "UAE", "OPEC", "GDP", "CPI", "PCE", "ETF", "ETFS", "FDA", "FTC", "DOJ", "EU", "IMF", "NATO",
  "NAV", "IPOS", "M&A", "SPCX", "S&P", "GPU", "GPUS", "CFO", "COO", "CTO", "LLM", "LLMS", "RCE", "FOMC", "ECB", "BOJ", "UN",
  "EV", "EVS", "ARR", "YTD", "QOQ", "YOY", "LPS", "GPS", "VCS", "SPVS", "NYSE", "NASDAQ", "TSMC", "AMD", "IBM", "AWS", "CEOS",
  // 5 Nov 2026: her own businesses' names came through as "ket" and "asmr" in the Scooter catch-up.
  "KET", "ASMR",
]);

/**
 * THE JARGON LIST — THE ONE PLACE IT IS KEPT.
 *
 * `ban` is what the gate refuses in anything she sees; `plain` is what the cleaner writes instead;
 * `sample` is a phrase the gate must catch (tests/plainEmail.test.ts and validate:email-plain feed every
 * sample through the gate, so an entry whose `ban` cannot match is caught). Add a word here and the
 * cleaner, the gate and both checks pick it up; there is no second list to forget.
 */
export const JARGON = [
  { ban: /\bledger hunt\b/i, find: /\bledger hunt\b/gi, plain: "check of your new messages", sample: "the ledger hunt ran" },
  { ban: /\bledgers?\b/i, find: /\bledger(s?)\b/gi, plain: "records", sample: "the ledger" },
  { ban: /\bpairings?\b/i, find: /\bpairing(s?)\b/gi, plain: (m, s) => (s ? "possible matches" : "possible match"), sample: "673 pairings" },
  { ban: /\bcross(es)?\b/i, find: /\bcross(es)?\b/gi, plain: (m, es) => (es ? "matches" : "match"), sample: "5 crosses" },
  { ban: /\broutes?\b/i, find: /\broute(s?)\b/gi, plain: (m, s) => (s ? "places" : "place"), sample: "a route" },
  { ban: /\blanes?\b/i, find: /\blane(s?)\b/gi, plain: (m, s) => (s ? "jobs" : "job"), sample: "the ops lane" },
  { ban: /\bslugs?\b/i, find: /\bslug(s?)\b/gi, plain: (m, s) => (s ? "names" : "name"), sample: "a slug" },
  { ban: /\bseats?\b/i, find: /\bseat(s?)\b/gi, plain: (m, s) => (s ? "teammates" : "teammate"), sample: "the seat" },
  { ban: /\bduty_/i, find: /\bduty_[a-z0-9_]*/gi, plain: "", sample: "duty_x" },
  { ban: /\bNAMED STOP\b/i, find: /\bNAMED STOP\b(?:\s*\[[A-Z0-9_]+\])?:?/gi, plain: "Stopped:", sample: "NAMED STOP" },
  { ban: /\bexecutor\b/i, find: /\bexecutor\b/gi, plain: "the teammate who runs it", sample: "the executor" },
  { ban: /\bpayload\b/i, find: /\bpayload\b/gi, plain: "details", sample: "the payload" },
  // 23 Oct 2026, from her inbox review.
  { ban: /\bN-?PORT\b/i, find: /\bN-?PORT\b/gi, plain: "fund filings", sample: "N-PORT search" },
  { ban: /\bfriction\b/i, find: /\bfriction\b/gi, plain: "snags", sample: "friction fixed" },
  { ban: /\bempty run\b/i, find: /[^.!?\n]*\bempty run\b[^.!?\n]*[.!?]?/gi, plain: "", sample: "That is an answer, not an empty run." },
  { ban: /\btail\b/i, find: /\btail\b/gi, plain: "follow-up", sample: "Tail: your email" },
  // 25 Oct 2026 (owner: "no code words reach her"): build and code words, in plain words.
  { ban: /\bvalidators?\b/i, find: /\bvalidator(s?)\b/gi, plain: (m, s) => (s ? "checks" : "check"), sample: "the validator ran" },
  { ban: /\bworktrees?\b/i, find: /\bworktree(s?)\b/gi, plain: (m, s) => (s ? "working copies" : "working copy"), sample: "a worktree" },
  { ban: /\btypecheck\b/i, find: /\btypecheck\b/gi, plain: "code check", sample: "typecheck passed" },
  { ban: /\bstd(?:err|out)\b/i, find: /\bstd(?:err|out)\b/gi, plain: "the output", sample: "stderr said" },
  { ban: /\bstack trace\b/i, find: /\bstack trace\b/gi, plain: "error details", sample: "the stack trace" },
  { ban: /\bexit code\b/i, find: /\bexit code\b/gi, plain: "result", sample: "exit code 1" },
  { ban: /\bmerge commit\b/i, find: /\bmerge commit\b/gi, plain: "change", sample: "the merge commit" },
  { ban: /\bregex\b/i, find: /\bregex\b/gi, plain: "pattern", sample: "a regex" },
];

/** The reply tokens a lane reads back from her answer. Pulled out of the text into `refs`. */
export const REF_RE = /\b(?:rc|dd|tsk|cw|kml|yd|cmd)_[a-z0-9]{3,40}\b/gi;

/**
 * THE REF CODE SHE SEES (owner, 7 Nov 2026: "subject says what it is, plus a REF code where a reply
 * matters"). The job token (`tsk_…`, `rc_…`) stays out of sight, in `X-Boss-Ref`; what she sees is a
 * short code made from it, `BOS-` and six letters or digits with no 0/O/1/I to misread. The Worker
 * finds the job from it (`boss_mail_refs.ref_code`) when a reply has lost its thread. Pure, the same
 * on her Mac and in the Worker.
 */
export const REF_CODE_RE = /\bBOS-[2-9A-HJ-NP-Z]{6}\b/;
const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export function refCode(jobRef) {
  const s = String(jobRef ?? "").trim().toLowerCase();
  if (!s) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  let out = "";
  for (let i = 0; i < 6; i += 1) { out += REF_ALPHABET[h & 31]; h = (h >>> 5) | ((Math.imul(h, 0x9e3779b1) & 31) << 27); h >>>= 0; }
  return `BOS-${out}`;
}
/**
 * AN EMAIL TO HER SAYS "YOU" (7 Nov 2026 live read: a Decide card read "senders in her personal Gmail
 * she never opens"). Task titles are written by agents about her; on her own email they are turned to
 * the second person: her own things, and what she does. Narrow on purpose: "her" alone may be anyone.
 */
export function toYou(text) {
  return String(text ?? "")
    .replace(/\bher (own |personal )?(Gmail|inbox|email|emails|calendar|Mac|account|accounts|phone|word|list|seat|reply)\b/gi, (_, a = "", b) => `your ${a}${b}`)
    .replace(/\bshe (never|always|often|rarely) ([a-z]+?)(e?s)\b/g, (_, adv, verb, end) => `you ${adv} ${end === "es" && /(?:sh|ch|ss|x|o)$/.test(verb) ? verb : `${verb}${end === "es" ? "e" : ""}`}`)
    .replace(/\bshe (asked|said|wrote|wanted|sent|approved|chose|opened|replied)\b/g, "you $1")
    .replace(/\bshe is\b/g, "you are").replace(/\bshe has\b/g, "you have").replace(/\bshe does\b/g, "you do");
}

/** The words that say she has nothing to do; an owner line ends with them, or with what to do. */
export const NOTHING_TO_DO = "Nothing to do.";

/** Every internal id shape: a known prefix, or a short prefix and an underscore with a digit in it. */
const ID_RE = /\b(?:(?:rc|dd|tsk|wc|cw|kml|apr|iml|emp|cred|yd|mail|run|cmd)_[a-z0-9_]{3,}|[a-z]{2,5}_[a-z0-9]*\d[a-z0-9]*)\b/gi;
const BRACKETED_ID_RE = /\[[a-z]{2,5}_[^\]\s]*\]/i;
const SNAKE_RE = /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/;
const CRON_RE = /(?:^|\s)(?:[\d*/,-]+\s+){4}[\d*/,-]+(?=\s|$)/;
const TZ_RE = /\b(?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Etc)\/[A-Za-z_]+\b/g;
const URL_RE = /\b(?:https?:\/\/|mailto:)[^\s<>()"']+[^\s<>()"'.,;:!?]/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET_LINE_RE = /\bSECRET [A-Z][A-Z0-9_]*=(?:<value>)?/g;
const MAC_PATH_RE = /(?:~|\/Users\/[^\s/]+)(?:\/[^\s,;)]+)+/g;
/** A Gmail message id, a commit, any bare hex code: 7+ lowercase hex with a digit and a letter in it. */
const HEX_ID_RE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b…?/;
/**
 * Something to type at a terminal. A flag's left boundary includes a backtick, bracket or quote —
 * not only whitespace — so "`--self-test`" reads as a command instead of unwrapping into one once
 * its backticks are stripped (23 Oct 2026 held mail: a plan's own table row carried `--self-test`
 * inside backticks, which this regex's old `(?:^|\s)` boundary never saw).
 */
const COMMAND_RE = /\bnpm (?:run|i|install|ci|test)\b|\bnpx\s|\bnode\s+scripts\/|\bgit\s+(?:push|pull|merge|checkout|rebase|commit)\b|\bwrangler\s|\bcurl\s|\blaunchctl\b|\bvault:run\b|(?:^|[\s`'"(\[])--[a-z][a-z-]{2,}\b/i;
const COMMAND_SPAN = /`[^`]*`|\b(?:npm (?:run|i|install|ci|test)|npx|node scripts\/|launchctl|wrangler|curl|git (?:push|pull|merge|checkout|rebase|commit))\s*[^\s.,;)]*(?:\s+--?\s*[^\s.,;)]*)*/gi;
const API_PATH_RE = /(?:^|[\s("'])\/api\/[\w/:.-]*/;
/**
 * A bare PR number ("#737", "(#737 lands)"). ONE pattern, read by the cleaner (which strips it) and by
 * the gate's PR_NUMBER_RE (which refuses it), so the two can never drift again (5 Dec 2026: the gate's
 * left boundary took "(" and the cleaner's did not, so "main (#737 lands)" was refused and never cleaned).
 */
export const BARE_PR_RE = /(^|[\s(])#\d+\b/;
const PR_NUMBER_RE = new RegExp(`\\bPRs?\\s*#?\\d+\\b|\\bpull request\\s*#?\\d+\\b|${BARE_PR_RE.source}`, "i");
const UTC_RE = /\bUTC\b|\bGMT\b|\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z\b/;
const TAG_RE = /(?:^|\s)#[a-z][a-z0-9_-]*/i;
const COULD_NOT_READ_RE = /\bI could(?: not|n['’]t) read\b/i;
/**
 * A LINK TO HER RESEARCH PAGE IS WRITTEN AS THE PAGE, NEVER THE /api PATH IT REACHES (repair,
 * 1 Nov 2026 — held mail 9755e2553df7b488.json, f1ea62c2edaacc01.json: the research lane's own
 * closing line, "Page: https://boss.sequoiataylor.com/api/boss/research/pages/<id>", tripped rule
 * 13 every time and held the whole email). The inverse of `researchPageToBossPath`
 * (src/worker/bossMount.ts). Applied inside `protect()`, below, so every sender's text AND the HTML
 * built from it carry the rewrite — including the two emails already written and held, repaired on
 * their way out rather than losing their link into an attachment.
 */
const RESEARCH_PAGE_API_RE = /^(https?:\/\/[^/\s]+)\/api\/boss\/research\/pages\/([A-Za-z0-9_-]{3,64})$/;
function pageLinkFor(url) {
  const m = RESEARCH_PAGE_API_RE.exec(url);
  return m ? `${m[1]}/research/${m[2]}` : url;
}
/**
 * AN ABSOLUTE LINK WHOSE PATH STARTS /api/ (repair, 1 Nov 2026). `API_PATH_RE` above only sees a
 * BARE /api/ path — in "…sequoiataylor.com/api/boss/…" the slash is preceded by "m", not
 * whitespace — so a full link carrying one never failed the per-line checks `simplifyForOwner`
 * uses (`contentProblems` runs on text that has already had every URL stripped by `visibleText`,
 * so it can never see the link itself). Read with `linksIn`, below, on the RAW line and the whole
 * email alike, so one shared rule decides both "move this line" and "hold this email". The CAN-SPAM
 * unsubscribe link is the one exception.
 */
const isApiLink = (u) => /^https?:\/\/[^/]+\/api\//.test(u) && !/\/api\/outreach\/u\//.test(u);

/** The caps the gate holds an email to. */
export const MAX_TEXT_CHARS = 9000;
/**
 * THE MORNING EMAIL CARRIES CAMILLE'S WHOLE BRIEFING (owner, 24 Oct 2026: "must come FULLY in the
 * email"), so it has its own cap; every other email keeps 9,000.
 */
export const MORNING_MAX_TEXT_CHARS = 60000;
/**
 * PROSE IS HER RESEARCH, NOT OUR SYSTEM TALKING. Camille's briefing is about the world: "crude
 * crossed $100", "shipping routes", "WTI", "the #1 holder". The jargon list, the capitals rule and
 * the "#12" rule are about Boss OS's own words, so inside a prose run they neither rewrite nor hold.
 * Ids, commands, /api paths and "I could not read" are still refused everywhere. A prose run is
 * marked in the text with an invisible separator (U+2063) at each end, and in the HTML with
 * `<!--prose-->…<!--/prose-->`; the gate reads the marks.
 */
export const PROSE_MARK = "\u2063";
const PROSE_TEXT_RE = /\u2063[^\u2063]*\u2063/g;
const PROSE_HTML_RE = /<!--prose-->[\s\S]*?<!--\/prose-->/g;
export const MAX_SUBJECT_CHARS = 90;
export const MAX_DECIDE = 3;

export const DECIDE_HEADING = "Decide";
export const NOTHING_TO_DECIDE = "Nothing to decide — this is just so you know.";
export const PROBLEM_PARTS = Object.freeze({ happened: "What happened:", did: "What we did:", status: "Status:", lost: "What was lost:" });

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "13:00" → "1 pm", "09:30" → "9:30 am". Only zero-padded 24-hour times; "6:05" is already plain. */
export function clockWords(h, m) {
  const hour = Number(h);
  const min = Number(m);
  const ampm = hour >= 12 ? "pm" : "am";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return min === 0 ? `${h12} ${ampm}` : `${h12}:${String(min).padStart(2, "0")} ${ampm}`;
}

/** "14:05 UTC" → her clock ("9:05 am"), on today's offset (CDT or CST). */
export function utcClockWords(h, m, now = Date.now()) {
  const d = new Date(now);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), Number(h), Number(m));
  const w = wallClock(at);
  return clockWords(w.h, w.min);
}

/** Drop any whole sentence that reads as a command to type (the one place this rule lives). */
function dropCommandSentences(s) {
  return s.split(/(?<=[.!?])\s+/).filter((sentence) => !COMMAND_RE.test(sentence)).join(" ");
}

/**
 * The phrases that stay in capitals wherever she reads them — ONE list, read by the cleaner (`protect`)
 * and by the gate's subject check (`plainProblems`), so the cleaner never keeps what the gate refuses
 * (29 Nov 2026: "NOT WORKING: Simone's run produced nothing" was held as unrepairable, because the cleaner
 * kept the phrase and the gate called its "NOT" shouting). "NOT WORKING" is the live check's verdict word,
 * in capitals by her rule (24 Nov 2026: the next-day check posts "'NOT WORKING' when it fails"). The
 * exemption is the whole phrase, never the word "NOT" on its own.
 */
export const KEPT_CAPITALS = Object.freeze(["NOT WORKING", "COULDN'T CHECK", "NOT CHECKED"]);
const KEPT_CAPITALS_RE = new RegExp(`\\b(?:${KEPT_CAPITALS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]").replace(/ /g, "\\s+")).join("|")})\\b`, "g");

function protect(s) {
  const kept = [];
  const keep = (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; };
  // `SECRET NAME=<value>` is a line she types exactly, so the key's name is kept as written.
  // A REF code ("BOS-7K2M9Q") is how her reply finds its job: kept exactly, never lower-cased as shouting.
  // Her verdict words (KEPT_CAPITALS) are kept exactly, never lower-cased as shouting.
  const out = String(s).replace(SECRET_LINE_RE, keep).replace(URL_RE, (u) => keep(pageLinkFor(u))).replace(EMAIL_RE, keep).replace(new RegExp(REF_CODE_RE.source, "g"), keep).replace(KEPT_CAPITALS_RE, keep);
  return { out, restore: (t) => t.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]) };
}

/**
 * SHORT CAPITALS ARE NAMES, LONG ONES ARE SHOUTING (6 Nov 2026 live read: "Mac disk: 15 gb free" — the
 * cleaner lowercased GB because it was not on ACRONYMS, and a report on DNA collection would have read
 * "dna", "aabb"). A run of capitals of four letters or fewer is an abbreviation unless it is an
 * ordinary English word written loud (SHOUT_WORDS); five or more is shouting unless it is on ACRONYMS.
 */
export const SHOUT_WORDS = new Set([
  "A", "ALL", "AND", "ANY", "ARE", "ASK", "BUT", "CAN", "DID", "DO", "DONE", "DONT", "FAIL", "FOR", "FROM", "GO", "HAS", "HELD",
  "HER", "HOW", "IF", "IN", "INTO", "IS", "IT", "JUST", "LAST", "MAY", "ME", "MUST", "MY", "NEED", "NEW", "NEXT", "NO", "NONE",
  "NOT", "NOW", "OF", "OFF", "ON", "ONE", "ONLY", "OR", "OUR", "OUT", "OVER", "READ", "RUN", "SEE", "SENT", "SO", "STOP", "THAT",
  "THE", "THEM", "THEN", "THIS", "TO", "TWO", "UP", "WAIT", "WAS", "WE", "WHAT", "WHEN", "WHO", "WHY", "WILL", "WITH", "YES", "YOU",
  "YOUR", "BE", "AT", "BY", "AN", "AS", "LIVE", "DEAD", "LATE", "SAFE", "SEND", "SKIP", "KEEP", "HOLD", "NOTE", "WARN", "TODO",
]);
export function isShouting(bare) {
  if (bare.length < 2 || !/^[A-Z][A-Z0-9]*$/.test(bare) || !/[A-Z]{2}/.test(bare)) return false;
  if (ACRONYMS.has(bare) || ACRONYMS.has(bare.toUpperCase())) return false;
  // A product code (an Amazon ASIN, "B0HQVR4HD3") is letters and digits mixed; it is not shouting, and
  // lower-cased it is wrong (8 Nov 2026: the Kindle "live" email showed the ASIN as b0hqvr4hd3).
  if ((bare.match(/[0-9]/g) ?? []).length >= 2) return false;
  const letters = bare.replace(/[0-9]/g, "");
  return letters.length >= 5 || SHOUT_WORDS.has(letters);
}
function capsWord(w) {
  return isShouting(w.replace(/[^A-Za-z0-9]/g, "")) ? w.toLowerCase() : w;
}

/** How many times cleanText repeats its rewrites at most; real text settles in two. */
export const MAX_CLEAN_ROUNDS = 4;

/**
 * One line, made plain: no ids or codes, no commands, no /api paths, no PR numbers, no UTC, no #tags,
 * no snake_case, no cron or time-zone strings, no shouting, no jargon. Idempotent, so a structured
 * sender that already wrote plainly passes through untouched.
 */
export function cleanText(input, { prose = false } = {}) {
  if (input === null || input === undefined) return "";
  if (prose) return cleanProse(input);
  const { out, restore } = protect(String(input));
  const wasAllCaps = /[A-Z]{3}/.test(out) && !/[a-z]/.test(out.replace(/\u0000\d+\u0000/g, ""));
  // CLEANED TO A FIXED POINT (5 Dec 2026: "automation_lane" became the bare word "lane" in the
  // snake_case step, long after the jargon pass had run, and the gate dropped the line). Each rewrite
  // can make a word an earlier rule removes, so the rewrites repeat until the text stops changing.
  // That is what makes cleanText idempotent by construction. If the bound is reached, the last text
  // goes on and the gate still refuses whatever is left, exactly as before.
  let s = out;
  for (let round = 0; round < MAX_CLEAN_ROUNDS; round += 1) {
    const next = cleanOnce(s);
    if (next === s) break;
    s = next;
  }
  if (wasAllCaps && s) s = s.charAt(0).toUpperCase() + s.slice(1);
  return restore(s);
}

/** One pass of the rewrites, on text whose kept spans (links, addresses, REF codes) are already protected. */
function cleanOnce(input) {
  // A byte lost upstream (a client that lied about its charset) is a replacement character here,
  // never shown as a black diamond: dropped, with the spacing around it tidied to one space.
  let s = input.replace(/\s*�\s*/g, " ");
  // "1 report(s)" is a count the code could not be bothered to agree with (6 Nov 2026 live read: the
  // morning said "1 reports did not arrive"): the count picks the word.
  s = s.replace(/\b(\d[\d,]*)\s+([A-Za-z]+)\(s\)/g, (_, n, w) => `${n} ${n === "1" ? w : `${w}s`}`);
  // A whole sentence that reads as a command to type — bare, backticked, bracketed or quoted —
  // is dropped here so every sender agrees with the gate, not only `fromLegacy`'s own line pass.
  s = dropCommandSentences(s);
  // Commands (backticked or bare) go whole; then the backticks of anything else.
  s = s.replace(COMMAND_SPAN, (m) => (m.startsWith("`") && !COMMAND_RE.test(m) ? m : ""));
  s = s.replace(/`/g, "");
  s = s.replace(/\b(\w+)\((e?s)\)/g, "$1$2");
  // A bracketed aside that is only machinery (a file, a path, the output, a result code) goes whole.
  s = s.replace(/\s*\((?=[^)]*(?:\.(?:m?js|tsx?|json|md|sql|sh|py)\b|~\/|\/Users\/|\bstd(?:err|out)\b|\bexit code\b|\bstack trace\b))[^)]*\)/gi, "");
  for (const j of JARGON) s = s.replace(j.find, j.plain);
  // /api paths, with or without their verb or brackets.
  s = s.replace(/\s*\(\s*(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?\/api\/[^)]*\)/g, "");
  // The word a removed path leaves dangling ("see /api/x." → "see.") goes with it — only right where a
  // path was cut (7 Nov 2026 live read: "Amazon needs you to sign in." had read "…to sign.").
  s = s.replace(/(\s+\b(?:via|at|see|through|in|from))?(?:\s*\(\s*(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?\/api\/[^)]*\)|\s*(?:\b(?:GET|POST|PUT|PATCH|DELETE)\s+)?(?<![\w.])\/api\/[\w/:.?=&-]*)(?=\s*(?:[.,;:]|$))/g, "");
  s = s.replace(/(?:\b(?:GET|POST|PUT|PATCH|DELETE)\s+)?(?<![\w.])\/api\/[\w/:.?=&-]*/g, "");
  // PR numbers: "(#112)" and "(PR #112)" go, "PR #12" is "the change", "(#737 lands)" is
  // "(the change lands)", and any bare "#12" left goes by the gate's own pattern (BARE_PR_RE).
  s = s.replace(/\s*\(\s*(?:PR|pull request)?\s*#\d+\s*\)/gi, "")
    .replace(/\((?:\s*(?:PR|pull request))?\s*#\d+(?=\s+\S)/gi, "(the change")
    .replace(/\b(?:PR|pull request)\s*#?\d+\b/gi, "the change")
    .replace(new RegExp(BARE_PR_RE.source, "g"), "$1");
  // #tags: "#simone" is Simone.
  s = s.replace(/(^|\s)#([a-z][a-z0-9_-]*)/gi, (m, p, w) => `${p}${w.charAt(0).toUpperCase()}${w.slice(1)}`);
  // Ids: bracketed or in parentheses go with their brackets; bare ones go alone; hex codes too.
  s = s.replace(/\s*[[(]\s*(?:[a-z]{2,5}_[a-z0-9_]+)\s*[\])]/gi, "");
  s = s.replace(ID_RE, "");
  s = s.replace(new RegExp(`\\s*${HEX_ID_RE.source}`, "g"), "");
  // UTC times become her clock before any other time is read as Central.
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s*(?:UTC|GMT)\b/g, (_, h, m) => utcClockWords(h, m));
  // A machine stamp's clock ("14:05:11Z", 13 Nov 2026: it came out "2:05 pm:11Z", the hour read as Central).
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\.\d+)?Z\b/g, (_, h, m) => utcClockWords(h, m));
  s = s.replace(/\s*\(?\b(?:UTC|GMT)\b\)?/g, "");
  // Cron, then "13:00 America/Chicago" → "1 pm".
  s = s.replace(/(?:^|\s)(?:[\d*/,-]+\s+){4}[\d*/,-]+(?=\s|$)/g, (m) => (/\*/.test(m) ? "" : m));
  s = s.replace(/\b([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?!\s*[AaPp]\.?[Mm]\b)(?:\s*(?:CT|CDT|CST|Central))?\b/g, (_, h, m) => clockWords(h, m));
  s = s.replace(/\s*\(?\s*(?:in\s+)?(?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Etc)\/[A-Za-z_]+\s*\)?/g, "");
  // ISO dates and stamps → "October 26".
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ][0-9:.]+Z?)?\b/g, (m, y, mo, d) => {
    const month = MONTHS[Number(mo) - 1];
    return month ? `${month} ${Number(d)}` : m;
  });
  s = s.replace(MAC_PATH_RE, "a file on your Mac");
  // File names ("plain.mjs", "scripts/ops/notify.mjs") say nothing to her: "a file" (25 Oct 2026).
  s = s.replace(new RegExp(FILE_NAME_RE.source, "gi"), (m) => `${/^[\s(]/.test(m) ? m[0] : ""}a file`);
  // "wrote no result.json" is "wrote no file", never "wrote no a file" (7 Nov 2026 live read).
  s = s.replace(/\b(no|any|the|that|this|each|every|one) a file\b/gi, "$1 file");
  s = s.replace(/^\s*#{1,6}\s+/gm, "").replace(/\*\*/g, "");
  // snake_case and UPPER_SNAKE become words.
  s = s.replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, (m) => m.replace(/_/g, " ").toLowerCase());
  // "🔴 STOPPED:" is the stall alert's own marker (18 Nov 2026), kept loud; any other STOPPED is calmed.
  s = s.replace(/[A-Za-z0-9][A-Za-z0-9'’-]*/g, (w, at, all) => (w === "STOPPED" && /🔴\s*$/u.test(all.slice(Math.max(0, at - 4), at)) ? w : capsWord(w)));
  s = s.replace(/\(\s*\)/g, "").replace(/\[\s*\]/g, "").replace(/\s+([,.;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
  s = s.replace(/^[—–-]\s+/, "").replace(/\s+[—–-]$/, "");
  return s;
}

/**
 * One run of research prose, cleaned only of what never belongs in her email (ids, commands, /api
 * paths, Mac paths, backticks, markdown asterisks). Capitals, "#1" and every word are kept. It only
 * deletes, never rewrites one word into another, so unlike cleanText it needs no second pass.
 */
function cleanProse(input) {
  const { out, restore } = protect(String(input));
  let s = out.replace(/\s*\ufffd\s*/g, " ").replace(/\u2063/g, "");
  s = dropCommandSentences(s);
  s = s.replace(COMMAND_SPAN, (m) => (m.startsWith("`") && !COMMAND_RE.test(m) ? m : "")).replace(/`/g, "");
  s = s.replace(/\s*\(\s*(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?\/api\/[^)]*\)/g, "").replace(/(?:\b(?:GET|POST|PUT|PATCH|DELETE)\s+)?(?<![\w.])\/api\/[\w/:.?=&-]*/g, "");
  s = s.replace(/\s*[[(]\s*(?:[a-z]{2,5}_[a-z0-9_]+)\s*[\])]/gi, "").replace(ID_RE, "");
  s = s.replace(MAC_PATH_RE, "a file on your Mac");
  // Markdown emphasis is punctuation noise in an email: "**x**", "*x*" and a stray "*" all go.
  s = s.replace(/\*+/g, "").replace(/(^|\s)_{1,2}(\S[^_]*\S)_{1,2}(?=\s|[.,;:!?]|$)/g, "$1$2");
  s = s.replace(/\(\s*\)/g, "").replace(/\s+([,.;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
  return restore(s);
}

/**
 * A briefing line as runs: `[{ text, bold?, cite?: [{ n, url }] }]`. "**Brent hit $116**, on … [5, 6]"
 * is a bold run, a plain run and one citation run whose numbers open their sources. Unbalanced
 * asterisks ("*x**") are dropped, never shown. Pure; `sourceUrl(n)` says where source n lives.
 */
export function proseRuns(line, sourceUrl = () => null) {
  const out = [];
  const raw = String(line ?? "").replace(/\u2063/g, "");
  const pieces = raw.split(/\*\*/);
  // An odd number of "**" pairs means one is stray: then nothing is bold, and every asterisk goes.
  const balanced = pieces.length % 2 === 1;
  pieces.forEach((piece, i) => {
    const bold = balanced && i % 2 === 1;
    for (const part of piece.split(/(\[\d{1,3}(?:\s*,\s*\d{1,3})*\])/)) {
      const m = /^\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]$/.exec(part);
      if (m) { out.push({ text: "", cite: m[1].split(",").map((n) => Number(n.trim())).map((n) => ({ n, url: sourceUrl(n) })) }); continue; }
      const text = cleanProse(part);
      if (text || /\s/.test(part)) out.push({ text: part.trim() ? (/^\s/.test(part) ? " " : "") + text + (/\s$/.test(part) ? " " : "") : " ", ...(bold ? { bold: true } : {}) });
    }
  });
  return out.filter((r, i, a) => r.cite || r.text.trim() || (i > 0 && i < a.length - 1));
}

const citeText = (c) => `[${c.map((x) => x.n).join(", ")}]`;
/** A prose line in the plain text: the words, the citation numbers kept, marked for the gate. */
export function proseText(runs) {
  const t = runs.map((r) => (r.cite ? ` ${citeText(r.cite)}` : webUrl(r.url) ? `${r.text}: ${r.url}` : r.text)).join("").replace(/\s+([,.;:!?])/g, "$1").replace(/ {2,}/g, " ").trim();
  return t ? `${PROSE_MARK}${t}${PROSE_MARK}` : "";
}
// A research run reads the open web: only a plain http(s) address ever becomes a link.
const webUrl = (u) => typeof u === "string" && /^https?:\/\/[^\s"'<>]+$/.test(u);
function proseHtml(runs, { marked = true } = {}) {
  const body = runs.map((r) => {
    if (r.cite) return `<sup>${r.cite.map((c) => (webUrl(c.url) ? `<a href="${esc(c.url)}">${c.n}</a>` : String(c.n))).join(",")}</sup>`;
    if (webUrl(r.url)) return `<a href="${esc(r.url)}">${esc(r.text)}</a>`;
    return r.bold ? `<b>${esc(r.text)}</b>` : esc(r.text);
  }).join("");
  return marked ? `<!--prose-->${body}<!--/prose-->` : body;
}

/** "OpenAI, OpenAI, OpenAI, Blue Origin" → "OpenAI and Blue Origin". */
/**
 * Their words, quoted at the END of one of our sentences, ending as they ended (24 Oct 2026: a
 * question came out as `answered: "Can we talk."`). A question keeps its "?", an exclamation its
 * "!", anything else ends in "." — always inside the quote, never doubled.
 */
export function quotedSentence(words) {
  const t = String(words ?? "").trim().replace(/^["“]+|["”]+$/g, "").trim();
  if (!t) return "";
  const end = /[?？]\s*[.…]*$/.test(t) ? "?" : /!\s*[.…]*$/.test(t) ? "!" : ".";
  return `"${t.replace(/[\s.!?？…,;:]+$/, "")}${end}"`;
}

export function dedupeList(segment) {
  if (!segment.includes(",")) return segment;
  const items = segment.split(",").map((x) => x.trim()).filter(Boolean);
  const seen = [];
  for (const it of items) if (!seen.some((x) => x.toLowerCase() === it.toLowerCase())) seen.push(it);
  if (seen.length === items.length) return segment;
  if (seen.length === 1) return seen[0];
  return seen.length === 2 ? `${seen[0]} and ${seen[1]}` : `${seen.slice(0, -1).join(", ")} and ${seen[seen.length - 1]}`;
}

/** A subject she can read on a phone lock screen: no tags, brackets, ids, capitals or repeats. */
export function cleanSubject(input) {
  let s = String(input ?? "").replace(/[\r\n\t]+/g, " ");
  s = s.replace(/(^|\s)#[a-z][a-z0-9_-]*/gi, " ");
  s = s.replace(/\([^)]*["“”][^)]*\)/g, "");
  s = cleanText(s);
  s = s.replace(/\bFYI\b\s*[—–:-]?\s*/g, "");
  s = s.split(/\s+[—–]\s+/).map((seg) => dedupeList(seg.trim())).filter(Boolean).join(" — ");
  s = s.replace(/\s{2,}/g, " ").replace(/^[\s—–:-]+|[\s—–:-]+$/g, "");
  if (s.length > MAX_SUBJECT_CHARS) s = `${s.slice(0, MAX_SUBJECT_CHARS - 2).replace(/\s+\S*$/, "")}…`;
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "A note from your team";
}

/** Every reply token in a text, lower-cased, de-duplicated, in order. */
export function refsIn(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(REF_RE)) {
    const r = m[0].toLowerCase();
    if (!out.includes(r)) out.push(r);
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What a link is called on screen: the thing it opens, never the address itself. */
export function linkLabel(url) {
  const u = String(url);
  if (/^mailto:/i.test(u)) return "Write the email";
  if (/mail\.google\.com/.test(u)) return "Open the email";
  if (/github\.com\/.+\/pull\//.test(u)) return "Open the change";
  if (/boss\.sequoiataylor\.com/.test(u)) return "Open Boss OS";
  if (/claude\.ai\/(?:code\/)?artifact/.test(u)) return "Open the page";
  // Where it goes, never a bare domain (23 Nov 2026 live read: "Open amazon.com" under a live book).
  if (/^https:\/\/(?:www\.)?amazon\.com\/dp\//.test(u)) return "See it on Amazon";
  if (/^https:\/\/kdp\.amazon\.com\/(?:[a-z_A-Z]+\/)?bookshelf/.test(u)) return "Open your KDP bookshelf";
  try { return `Open ${new URL(u).hostname.replace(/^www\./, "")}`; } catch { return "Open the link"; }
}
/** A Gmail search for a subject: the email itself, one tap, never a bare id (rule 2, 23 Oct 2026). */
export function gmailSearchLink(subject) {
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`subject:"${String(subject ?? "").replace(/"/g, "")}"`)}`;
}
const linkify = (s) => esc(s).replace(/\b(?:https?:\/\/|mailto:)[^\s<>()"']+[^\s<>()"'.,;:!?]/g, (u) => `<a href="${u}">${esc(linkLabel(u.replace(/&amp;/g, "&")))}</a>`);
const okUrl = (u) => typeof u === "string" && /^(?:https?:\/\/|mailto:)\S+$/.test(u.trim());

function cleanButtons(buttons) {
  return (buttons ?? []).filter((b) => b && okUrl(b.url)).map((b) => ({ label: cleanText(b.label) || linkLabel(b.url), url: b.url.trim() })).filter((b) => b.label);
}

/** A Decide item, cleaned: `{ title, body?, buttons: [{ label, url }] }`. A bare string is a title. */
function cleanCard(c) {
  if (typeof c === "string") return { title: cleanText(c), body: "", details: [], draft: null, buttons: [] };
  // `details`: plain lines under the body (who, their address, what they said, the history).
  // `draft`: the words that go out in her name, word for word — "Send as is" never sends what is not
  // shown (owner, 24 Oct 2026). The draft is her voice, so it is kept as written (prose).
  const draft = c?.draft && typeof c.draft.text === "string" && c.draft.text.trim()
    ? { heading: cleanText(c.draft.heading ?? "The reply, word for word"), text: String(c.draft.text).split("\n").map((l) => cleanText(l, { prose: true })).join("\n").replace(/\n{3,}/g, "\n\n").trim() }
    : null;
  return {
    title: cleanText(c?.title), body: cleanText(c?.body ?? ""),
    details: (c?.details ?? []).map((d) => cleanText(d)).filter(Boolean),
    draft, buttons: cleanButtons(c?.buttons),
  };
}

function cardText(c, n) {
  return [
    `${n ? `${n}. ` : ""}${c.title}`, ...(c.body ? [c.body] : []), ...c.details.map((d) => `- ${d}`),
    ...(c.draft ? [`${c.draft.heading}:`, ...c.draft.text.split("\n").map((l) => (l ? `  | ${PROSE_MARK}${l}${PROSE_MARK}` : "  |"))] : []),
    ...c.buttons.map((b) => `- ${b.label}: ${b.url}`),
  ];
}

const C = {
  ink: "#1B1F24", muted: "#5B6472", link: "#1F4E8C", line: "#E3E6EB",
  decideBorder: "#E9C46A", decideBg: "#FFFBEF", decideInk: "#8A5A00",
  doneBorder: "#BFE0CB", doneBg: "#F3FAF5", doneInk: "#1F6B3A",
  boxBorder: "#e9dfc7", boxBg: "#faf6ec", page: "#F4F5F7",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** A paragraph: size, line height and ink come from the page wrapper (one place, not every <p>). */
const P = 'style="margin:0 0 8px"';
const SEC = (color = C.muted) => `style="margin:18px 0 8px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${color}"`;
/*
 * Every tappable thing is a button at least ~44 px tall at phone width (23 Nov 2026 live read: "Drop
 * for good" and "See it" were 17 px text links, one line apart). Inline links inside a sentence stay
 * links; anything that stands alone (a row's Open / Drop, an item's link, a section's link) is a button.
 */
// A short label stays on one line ("Drop / for / good" stacked in a narrow cell); a long one may wrap but
// never runs past its card (a 48-character Spirit link pushed the page to 393 px, sr_mwtg1musb3c8).
const BTN_ONE_LINE_MAX = 28;
/*
 * A QUIET LINK (`textLinks` on a section, 13 Dec 2026 review sr_mxlf0w8fv7np: ten outlined buttons of one weight buried the
 * one real decision). A link that only points somewhere else, or a way out like Stop, reads as underlined text, still with a
 * ~44 px tall tap area, so the buttons left are the decisions.
 */
const TEXT_LINK = `style="display:inline-block;padding:12px 0;font-size:13px;color:${C.link};text-decoration:underline"`;
/** The same quiet link inside a sentence: no padding, so the paragraph keeps its lines (sr_mxlfdolda8e1). */
const INLINE_LINK = `style="color:${C.link};text-decoration:underline"`;
const BTN = (primary, label = "") => `style="display:inline-block;max-width:100%;box-sizing:border-box;margin:0 8px 8px 0;padding:11px 14px;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none;${String(label).length <= BTN_ONE_LINE_MAX ? "white-space:nowrap;" : ""}border:1px solid ${C.link};${primary ? `background:${C.link};color:#ffffff` : `background:#ffffff;color:${C.link}`}"`;

function cardHtml(c, n, tone = "decide") {
  const border = tone === "decide" ? C.decideBorder : C.line;
  const bg = tone === "decide" ? C.decideBg : "#ffffff";
  return `<div style="margin:0 0 10px;padding:14px;border:1px solid ${border};border-radius:10px;background:${bg}">`
    + `<p style="margin:0 0 6px;font-size:15px;font-weight:600">${n ? `${n}. ` : ""}${esc(c.title)}</p>`
    + (c.body ? `<p style="margin:0 0 10px">${linkify(c.body)}</p>` : "")
    + (c.details.length ? `<ul style="margin:0 0 10px;padding-left:18px;font-size:13px">${c.details.map((d) => `<li>${linkify(d)}</li>`).join("")}</ul>` : "")
    + (c.draft ? `<p style="margin:0 0 4px;font-size:12px;font-weight:600;color:${C.muted}">${esc(c.draft.heading)}</p>`
      + `<div style="margin:0 0 10px;padding:10px 12px;border-left:3px solid ${C.decideBorder};background:#ffffff;white-space:pre-wrap"><!--prose-->${esc(c.draft.text)}<!--/prose--></div>` : "")
    + (c.buttons.length ? `<div>${c.buttons.map((b, i) => `<a href="${esc(b.url)}" ${BTN(i === 0, b.label)}>${esc(b.label)}</a>`).join("")}</div>` : "")
    + `</div>`;
}

function cleanSection(sec) {
  const items = (sec.items ?? []).map((i) => (i && typeof i === "object"
    ? (Array.isArray(i.runs) ? { runs: i.runs, text: proseText(i.runs), links: cleanButtons(i.links) } : { text: cleanText(i.text), links: cleanButtons(i.links) })
    : { text: cleanText(i), links: [] })).filter((i) => i.text);
  // `full`: a long read folded under one tap (<details>) in the HTML, written out whole in the text.
  const full = sec.full && Array.isArray(sec.full.blocks) && sec.full.blocks.length ? {
    summary: cleanText(sec.full.summary ?? "Show all ▾"),
    blocks: sec.full.blocks.map((b) => ({
      heading: cleanText(b.heading ?? ""),
      lines: (b.lines ?? []).map((l) => (Array.isArray(l?.runs) ? { runs: l.runs, text: proseText(l.runs) } : { text: cleanText(l, { prose: true }) ? `${PROSE_MARK}${cleanText(l, { prose: true })}${PROSE_MARK}` : "" })).filter((l) => l.text),
    })).filter((b) => b.heading || b.lines.length),
  } : null;
  const rows = sec.rows && Array.isArray(sec.rows.data) && sec.rows.data.length ? {
    columns: (sec.rows.columns ?? []).map((c) => ({ key: c.key, label: cleanText(c.label) })),
    data: sec.rows.data.map((r) => ({ ...r, url: okUrl(r.url) ? r.url : null, url_label: cleanText(r.url_label ?? "") || null, url2: okUrl(r.url2) ? r.url2 : null, url2_label: cleanText(r.url2_label ?? "") || null })),
  } : null;
  return {
    title: cleanText(sec.title), note: sec.note ? cleanText(sec.note) : null, boxed: Boolean(sec.boxed), list: Boolean(sec.list), tone: sec.tone ?? null, textLinks: Boolean(sec.textLinks),
    items, rows, full, cards: (sec.cards ?? []).map(cleanCard).filter((c) => c.title),
    link: sec.link && okUrl(sec.link.url) ? { label: cleanText(sec.link.label) || linkLabel(sec.link.url), url: sec.link.url } : null,
    empty: sec.empty === null ? null : (sec.empty ? cleanText(sec.empty) : "Nothing here today."),
  };
}

const cell = (r, key) => cleanText(r[key] ?? "") || "—";

function sectionText(sec) {
  const out = ["", sec.title, ...(sec.note ? [sec.note] : [])];
  const body = [];
  if (sec.rows) for (const r of sec.rows.data) body.push(`- ${sec.rows.columns.map((c) => cell(r, c.key)).join(" · ")}${r.url ? ` — ${r.url_label ?? linkLabel(r.url)}: ${r.url}` : ""}${r.url2 ? ` — ${r.url2_label ?? linkLabel(r.url2)}: ${r.url2}` : ""}`);
  sec.cards.forEach((c, i) => body.push(...cardText(c, i + 1)));
  for (const i of sec.items) body.push(`- ${i.text}${i.links.map((l) => ` — ${l.label}: ${l.url}`).join("")}`);
  if (!body.length && sec.empty) body.push(sec.empty);
  if (!body.length && !sec.link) return [];
  // The plain-text copy has no fold: everything is written out (owner, 24 Oct 2026).
  const fullText = sec.full ? ["", ...sec.full.blocks.flatMap((b) => [...(b.heading ? ["", b.heading] : []), ...b.lines.map((l) => `- ${l.text}`)])] : [];
  return [...out, ...body, ...(sec.link ? [`${sec.link.label}: ${sec.link.url}`] : []), ...fullText];
}

function sectionHtml(sec) {
  const color = sec.tone === "done" ? C.doneInk : sec.tone === "decide" ? C.decideInk : C.muted;
  let inner = `<p ${SEC(color)}>${esc(sec.title)}</p>${sec.note ? `<p style="margin:0 0 8px;font-size:13px;color:${C.muted}">${esc(sec.note)}</p>` : ""}`;
  let any = false;
  if (sec.rows) {
    any = true;
    const th = `style="padding:6px;text-align:left;font-size:11px;color:${C.muted};font-weight:600;border-bottom:1px solid #D9DDE3"`;
    // A row's buttons sit on their own line under its text, across the full width: in a fourth column
    // at 390 px they stacked word by word ("Drop / for / good") and squeezed the names to one word a
    // line (ship-review sr_mwtfu3xi47nr). No media query: phone mail apps drop them.
    const td = (last) => `style="padding:7px 6px ${last ? 7 : 2}px;${last ? "border-bottom:1px solid #EEF0F3;" : ""}vertical-align:top"`;
    const n = sec.rows.columns.length;
    inner += `<table role="presentation" style="border-collapse:collapse;width:100%;margin:0 0 8px;font-size:13px">`
      + `<tr>${sec.rows.columns.map((c) => `<th ${th}>${esc(c.label)}</th>`).join("")}</tr>`
      + sec.rows.data.map((r) => {
        const links = [[r.url, r.url_label], [r.url2, r.url2_label]].filter(([u]) => u);
        return `<tr>${sec.rows.columns.map((c, i) => `<td ${td(!links.length)}>${i === 0 ? `<b>${esc(cell(r, c.key))}</b>` : esc(cell(r, c.key))}</td>`).join("")}</tr>`
          + (links.length ? `<tr><td colspan="${n}" ${td(true)}>${links.map(([u, l]) => `<a href="${esc(u)}" ${BTN(false, l ?? linkLabel(u))}>${esc(l ?? linkLabel(u))}</a>`).join("")}</td></tr>` : "");
      }).join("")
      + `</table>`;
  }
  if (sec.cards.length) { any = true; inner += sec.cards.map((c, i) => cardHtml(c, i + 1, "plain")).join(""); }
  if (sec.items.length) {
    any = true;
    // `list`: short items of one kind as bullets with a gap, so they never run together (ship-review sr_mx0wjnmo4ugb).
    if (sec.list && sec.items.every((i) => !i.links.length && !i.runs)) inner += `<ul style="margin:0 0 8px;padding-left:20px">${sec.items.map((i) => `<li style="margin:0 0 8px;line-height:1.45">${linkify(i.text)}</li>`).join("")}</ul>`;
    else if (sec.textLinks) inner += sec.items.map((i) => `<p ${P}>${i.runs ? proseHtml(i.runs) : linkify(i.text)}${i.links.map((l) => ` <a href="${esc(l.url)}" ${INLINE_LINK}>${esc(l.label)}</a>`).join("")}</p>`).join("");
    else inner += sec.items.map((i) => `<p ${P}>${i.runs ? proseHtml(i.runs) : linkify(i.text)}</p>${i.links.length ? `<p style="margin:0 0 4px">${i.links.map((l) => `<a href="${esc(l.url)}" ${BTN(false, l.label)}>${esc(l.label)}</a>`).join("")}</p>` : ""}`).join("");
  }
  if (!any && sec.empty) { any = true; inner += `<p ${P}>${esc(sec.empty)}</p>`; }
  if (sec.link) { any = true; inner += `<p style="margin:4px 0 0"><a href="${esc(sec.link.url)}" ${sec.textLinks ? TEXT_LINK : BTN(false, sec.link.label)}>${esc(sec.link.label)}</a></p>`; }
  if (sec.full) {
    any = true;
    // One prose mark around each block, not each line: the gate reads the same words, the email is lighter.
    const line = (l) => `<p ${P}>${l.runs ? proseHtml(l.runs, { marked: false }) : esc(l.text.replace(/\u2063/g, ""))}</p>`;
    inner += `<details style="margin:10px 0 0"><summary style="cursor:pointer;font-weight:600;color:${C.link};padding:8px 0">${esc(sec.full.summary)}</summary>`
      + sec.full.blocks.map((b) => `${b.heading ? `<p style="margin:14px 0 6px;font-weight:700">${esc(b.heading)}</p>` : ""}${b.lines.length ? `<!--prose-->${b.lines.map(line).join("")}<!--/prose-->` : ""}`).join("")
      + `</details>`;
  }
  if (!any) return "";
  const box = sec.boxed
    ? [C.boxBorder, C.boxBg]
    : sec.tone === "done" ? [C.doneBorder, C.doneBg] : [C.line, "#ffffff"];
  return `<div style="margin:12px 0;padding:4px 14px 10px;border:1px solid ${box[0]};border-radius:10px;background:${box[1]}">${inner}</div>`;
}

function page(inner) {
  // Links in the house blue, never the browser's default; a long link or table word breaks instead of
  // pushing the page sideways (23 Nov 2026 live read: a research email was 839 px wide on a phone).
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>a{color:${C.link}}</style></head>`
    + `<body style="margin:0;padding:0;background:${C.page}"><div style="max-width:560px;margin:0 auto;padding:16px;font-family:${FONT};font-size:14px;line-height:1.55;color:${C.ink};overflow-wrap:break-word">`
    + inner + `</div></body></html>`;
}

/**
 * THE LAYOUT. Every field is cleaned here again, so a structured sender cannot reintroduce a code.
 *
 *   decide    up to three `{ title, body?, buttons: [{ label, url }] }` (a string is a title); `needs`
 *             (strings, the older name) are Decide items too. More than three: the first three show
 *             and one line says how many more and where.
 *   sections  `{ title, note?, boxed?, list? (bullets, link-free items), tone?: "done" | "decide", items?: (string | { text, links })[],
 *             rows?: { columns: [{ key, label }], data: [{ …cells, url?, url_label? }] }, cards?: […],
 *             link?: { label, url }, empty? }` — `empty: null` drops a section with nothing in it.
 *   details   strings (bullets) or `{ heading }`, under "Details" (what `fromLegacy` writes). `detailsTitle` names
 *             that box instead; `detailsFirst` puts it above Decide, for an email whose ask is about the list
 *             itself (Noelle's post ideas to Scooter, 5 Dec 2026). Off by default: every other email keeps its order.
 *   footer    a small line above the name; `postscript` a small line below it (the 8Raise line).
 */
export function layoutEmail({ who, subject, happened, decide = [], needs = [], details = [], sections = [], refs = [], footer = null, footerLinks = [], postscript = null, aiLine = null, moreDecide = null, moreDecideUrl = null, maxDecide = MAX_DECIDE, kind = "plain", lead = null, leadNotes = [], banners = [], detailsTitle = null, detailsFirst = false, decideTitle = null }) {
  /*
   * BANNERS (18 Nov 2026): what must be seen before anything else — the "never miss twice" call-out
   * and a job that has STOPPED. In HTML a coloured block at the very top (inline styles, so Gmail
   * renders it); in text, right under line 1, each line in capitals for its title.
   */
  const bannerList = (banners ?? []).map((b) => ({ tone: b?.tone === "coach" ? "coach" : "red", title: b?.tone === "coach" ? cleanText(b?.title ?? "") : cleanText(`🔴 ${b?.title ?? ""}`).replace(/^🔴\s*/u, ""), lines: (b?.lines ?? []).map((l) => cleanText(l)).filter(Boolean), button: cleanButtons(b?.button ? [b.button] : [])[0] ?? null })).filter((b) => b.title);
  const bannerText = bannerList.flatMap((b) => ["", `${b.tone === "red" ? "🔴 " : ""}${b.title.toUpperCase()}`, ...b.lines, ...(b.button ? [`${b.button.label}: ${b.button.url}`] : [])]);
  const bannerHtml = bannerList.map((b) => `<div style="margin:0 0 12px;padding:14px 16px;border-radius:10px;background:${b.tone === "red" ? "#b3261e" : "#1d1d1f"};color:#ffffff;border-left:8px solid ${b.tone === "red" ? "#7a0f0a" : "#d93025"}"><p style="margin:0 0 6px;font-size:17px;line-height:1.35;font-weight:700;color:#ffffff">${b.tone === "red" ? "&#128308; " : ""}${esc(b.title)}</p>${b.lines.map((l) => `<p style="margin:4px 0 0;font-size:15px;line-height:1.45;color:#ffffff">${esc(l)}</p>`).join("")}${b.button ? `<p style="margin:12px 0 0"><a href="${esc(b.button.url)}" style="display:inline-block;padding:11px 14px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;white-space:nowrap;background:#ffffff;color:#b3261e">${esc(b.button.label)}</a></p>` : ""}</div>`).join("");
  const name = String(who ?? "").trim() || "Simone";
  const subj = cleanSubject(subject);
  /*
   * `lead` IS LINE 1 OF THE OWNER LAYOUT (owner, 7 Nov 2026: line 1 says why she is getting it and
   * whether she must do anything). With a lead, `happened` becomes the first paragraph after Decide
   * and the "Nothing to decide" line goes: line 1 already said so. src/shared/boss/mail/ownerLayout.mjs.
   */
  const leadLine = lead ? cleanText(lead) : "";
  const first = leadLine || cleanText(happened) || subj;
  const after = leadLine ? cleanText(happened) : "";
  // Short lines that stay above the fold, each on its own line right under line 1 (the morning's law,
  // the ancestral hour, her calendar; 7 Nov 2026: "give each its own line").
  const notes = leadLine ? (leadNotes ?? []).map((x) => cleanText(x)).filter(Boolean) : [];
  const allDecide = [...(Array.isArray(decide) ? decide : [decide]), ...(Array.isArray(needs) ? needs : [needs])].map(cleanCard).filter((c) => c.title);
  // The morning email shows EVERY decision (owner, 24 Oct 2026: "6 decisions" with 3 shown); other
  // emails keep three. The heading's count is always the number shown when nothing is held back.
  const shown = allDecide.slice(0, maxDecide);
  const extra = allDecide.length - shown.length;
  const moreLine = extra > 0 ? cleanText(moreDecide ?? `And ${extra} more on your Today page.`) : null;
  const detailListFull = (details ?? []).map((d) => (d && typeof d === "object" && "heading" in d ? { heading: cleanText(d.heading) } : cleanText(d)))
    // A markdown divider is not a detail (23 Nov 2026 live read: "---" printed as its own bullet).
    .filter((d) => (typeof d === "string" ? d && !/^[-*_\s]{3,}$/.test(d) : d.heading));
  let sectionList = (sections ?? []).map(cleanSection).filter((sec) => sec.title);
  const foot = footer ? cleanText(footer) : null;
  // `footerLinks`: small links in the footer line (Questions, Stop), so a way out never weighs as much as a decision.
  const footLinks = cleanButtons(footerLinks);
  const ps = postscript ? cleanText(postscript) : null;
  // The AI line is the LAST line of the email, under the name and the postscript (owner, 1 Jan 2027).
  const ai = aiLine ? cleanText(aiLine) : null;
  const cap = kind === "morning" || kind === "report" ? MORNING_MAX_TEXT_CHARS : MAX_TEXT_CHARS;

  // `decideTitle` (an email that asks one thing, 5 Dec 2026 review sr_mxajdnemyh1e): its own heading, no count, and a
  // lone ask carries no "1." — a count and a number on a single question read as a form.
  const askTitle = cleanText(decideTitle ?? "");
  const decideHead = askTitle || `${DECIDE_HEADING} (${allDecide.length})`;
  const numberOf = (i) => (askTitle && allDecide.length === 1 ? 0 : i + 1);
  const decideLines = shown.length
    ? [decideHead, ...shown.flatMap((c, i) => [...cardText(c, numberOf(i)), ""]), ...(moreLine ? [moreDecideUrl && webUrl(moreDecideUrl) ? `${moreLine} ${moreDecideUrl}` : moreLine] : [])]
    : leadLine ? [] : [NOTHING_TO_DECIDE];
  let sectionLines = sectionList.flatMap(sectionText);
  const boxTitle = cleanText(detailsTitle ?? "") || "Details";
  // A line that is the only one under its heading is a sentence, not a list of one (5 Dec 2026 review sr_mxajcn5tr010:
  // eleven headings of one bullet each read as a generated report).
  const loneAt = (list, i) => typeof list[i] === "string" && typeof list[i - 1] === "object" && list[i - 1] !== null && (i + 1 >= list.length || typeof list[i + 1] !== "string");
  const detailLines = (list, cutNote) => (list.length || cutNote ? ["", `${boxTitle}:`, ...list.map((d, i) => (typeof d === "string" ? (/^\d+\. /.test(d) ? `  ${d}` : loneAt(list, i) && !(cutNote && i === list.length - 1) ? d : `- ${d}`) : `${d.heading}`)), ...(cutNote ? [`- ${cutNote}`] : [])] : []);
  const buildText = (list, cutNote) => [first, ...notes, ...bannerText, ...(detailsFirst ? detailLines(list, cutNote) : []), "", ...decideLines, ...(after && after !== first ? ["", after] : []), ...sectionLines, ...(detailsFirst ? [] : detailLines(list, cutNote)), "", ...(footLinks.length ? [`— ${name}`, ""] : []), ...(foot ? [foot, ""] : []), ...(footLinks.length ? footLinks.map((l) => `${l.label}: ${l.url}`) : [`— ${name}`]), ...(ps ? ["", ps] : []), ...(ai ? ["", ai] : [])]
    .join("\n").replace(/\n{3,}/g, "\n\n");

  /*
   * THE CAP HOLDS BY CONSTRUCTION, NEVER BY HOPING A WRITER IS BRIEF (23 Oct 2026, 25 Oct 2026 held
   * mail: a plan ran to 9,152 characters with nothing bounding it). Trailing detail lines are
   * dropped — never a Decide item, never a section — until the body fits, and the last line says
   * how many are missing. Every caller of this one function is covered, including `fromLegacy`'s.
   */
  let detailList = detailListFull;
  let text = buildText(detailList, null);
  let cutNote = null;
  while (text.length > cap && detailList.length) {
    detailList = detailList.slice(0, -1);
    while (detailList.length && typeof detailList[detailList.length - 1] !== "string") detailList = detailList.slice(0, -1);
    const dropped = detailListFull.length - detailList.length;
    cutNote = `${dropped} more line${dropped === 1 ? "" : "s"} not shown here.`;
    text = buildText(detailList, cutNote);
  }

  /*
   * …AND SECTIONS TOO (5 Nov 2026 held mail: "Sellers for what your LPs want to buy" wrote its body
   * as sections, 18,797 characters, and the detail loop above had nothing to cut, so the gate held
   * it). Still over the cap: section items are dropped from the tail, last section first, keeping
   * at least one item in each so no section turns into "Nothing here today". Each section that lost
   * lines ends with one line saying how many. A Decide-toned section is never cut, nor is the
   * summary line or a Decide item. The HTML below is built from this same trimmed list.
   */
  if (text.length > cap) {
    const fullItems = sectionList.map((sec) => sec.items);
    const kept = fullItems.map((items) => items.length);
    const withNotes = () => sectionList.map((sec, i) => {
      const dropped = fullItems[i].length - kept[i];
      if (!dropped) return sec;
      return { ...sec, items: [...fullItems[i].slice(0, kept[i]), { text: `And ${dropped} more line${dropped === 1 ? "" : "s"} not shown here.`, links: [] }] };
    });
    for (let i = sectionList.length - 1; i >= 0 && text.length > cap; i -= 1) {
      if (sectionList[i].tone === "decide") continue;
      while (kept[i] > 1 && text.length > cap) {
        kept[i] -= 1;
        sectionLines = withNotes().flatMap(sectionText);
        text = buildText(detailList, cutNote);
      }
    }
    sectionList = withNotes();
  }

  let detailHtml = "";
  if (detailList.length || cutNote) {
    let open = false;
    detailHtml += `<div style="margin:12px 0;padding:4px 14px 10px;border:1px solid ${C.line};border-radius:10px;background:#ffffff"><p ${SEC()}>${esc(boxTitle)}</p>`;
    // One plain line is a sentence, not a list of one (23 Nov 2026 live read: a lone bullet read as a form).
    const lone = detailList.length === 1 && typeof detailList[0] === "string" && !cutNote;
    if (lone) detailHtml += `<p style="margin:0 0 8px">${linkify(detailList[0])}</p>`;
    for (const [i, d] of (lone ? [] : detailList).entries()) {
      if (typeof d === "string" && loneAt(detailList, i) && !(cutNote && i === detailList.length - 1)) { if (open) { detailHtml += "</ul>"; open = false; } detailHtml += `<p style="margin:0 0 8px">${linkify(d)}</p>`; continue; }
      if (typeof d === "string") { if (!open) { detailHtml += `<ul style="margin:0 0 8px;padding-left:20px">`; open = true; } detailHtml += `<li style="margin:0 0 6px">${linkify(d)}</li>`; }
      else { if (open) { detailHtml += "</ul>"; open = false; } detailHtml += `<p style="margin:12px 0 4px;font-weight:600">${esc(d.heading)}</p>`; }
    }
    if (cutNote) { if (!open) { detailHtml += `<ul style="margin:0 0 8px;padding-left:20px">`; open = true; } detailHtml += `<li style="margin:0 0 6px">${esc(cutNote)}</li>`; }
    if (open) detailHtml += "</ul>";
    detailHtml += "</div>";
  }
  const html = page(
    bannerHtml + `<div style="background:#ffffff;border-radius:10px;padding:12px 14px;border:1px solid ${C.line}"><p style="margin:0;font-size:16px;line-height:1.45;font-weight:600">${linkify(first)}</p>${notes.map((x) => `<p style="margin:8px 0 0">${linkify(x)}</p>`).join("")}</div>`
    + (detailsFirst ? detailHtml : "")
    + (shown.length
      ? `<p ${SEC(C.decideInk)}>${esc(decideHead)}</p>${shown.map((c, i) => cardHtml(c, numberOf(i))).join("")}${moreLine ? `<p style="margin:0 0 8px;font-size:13px;color:${C.muted}">${moreDecideUrl && webUrl(moreDecideUrl) ? `<a href="${esc(moreDecideUrl)}" ${INLINE_LINK}>${esc(moreLine)}</a>` : esc(moreLine)}</p>` : ""}`
      : leadLine ? "" : `<p style="margin:14px 2px;font-size:14px;color:${C.muted}">${NOTHING_TO_DECIDE}</p>`)
    + (after && after !== first ? `<p style="margin:14px 2px">${linkify(after)}</p>` : "")
    + sectionList.map(sectionHtml).join("")
    + (detailsFirst ? "" : detailHtml)
    // With footer links (a way out such as Stop) the letter is signed first and the small print comes last
    // (round-8 review sr_mxlxl8uoy3kq); other emails keep their order.
    + (footLinks.length ? `<p style="margin:16px 2px 0">— ${esc(name)}</p>` : "")
    + (foot ? `<p style="margin:16px 2px 0;font-size:13px;color:${C.muted}">${linkify(foot)}</p>` : "")
    // One footer link per line: two joined by " · " wrapped mid-line at 390 px (round-7 review sr_mxlffx9sq24i).
    + footLinks.map((l, i) => `<p style="margin:${i ? 0 : 4}px 2px 0;font-size:13px;color:${C.muted}"><a href="${esc(l.url)}" ${TEXT_LINK}>${esc(l.label)}</a></p>`).join("")
    + (footLinks.length ? "" : `<p style="margin:12px 2px 0">— ${esc(name)}</p>`)
    + (ps ? `<p style="margin:14px 2px 0;font-size:12px;color:${C.muted}">${esc(ps)}</p>` : "")
    + (ai ? `<p style="${AI_LINE_STYLE}">${esc(ai)}</p>` : ""),
  );

  return finish({ subject: subj, text, html, refs: [...new Set(refs.map((r) => String(r).toLowerCase()))], kind: kind === "morning" || kind === "report" ? kind : "plain", ...(leadLine ? { layout: "note" } : {}) });
}

/**
 * A PROBLEM EMAIL (rule 3, 23 Oct 2026): What happened (one line) → What we did → Status (done, or
 * when). Sent only once the fix is running. `decide` — one item, one button — only when she alone can
 * act (an account or key only she holds); it then comes first, as every Decide does.
 */
export function layoutProblem({ who, subject, happened, did, status, done = false, decide = [], refs = [], happenedLabel = PROBLEM_PARTS.happened, lead = null, lost = null }) {
  const name = String(who ?? "").trim() || "Simone";
  const subj = cleanSubject(subject);
  // A sentence the cleaner had to drop whole (a command, a code dump) never leaves a bare label.
  const what = cleanText(happened) || "The work stopped before it finished; the technical details are on your Mac.";
  const didLine = cleanText(did) || "The team has it.";
  const statusLine = cleanText(status) || (done ? "Done. Nothing needed from you." : "");
  const ask = (Array.isArray(decide) ? decide : [decide]).map(cleanCard).filter((c) => c.title).slice(0, 1);
  const statusWord = done ? "Status: done." : PROBLEM_PARTS.status;
  // The owner layout's alarm (C): line 1 says why and the one thing to do; "What was lost:" when anything was.
  const leadLine = lead ? cleanText(lead) : "";
  const lostLine = lost ? cleanText(lost) : "";
  const text = [
    ...(leadLine ? [leadLine, ""] : []),
    ...(ask.length ? [`${DECIDE_HEADING} (1)`, ...cardText(ask[0], 1), ""] : []),
    `${happenedLabel} ${what}`,
    ...(lostLine ? [`${PROBLEM_PARTS.lost} ${lostLine}`] : []),
    `${PROBLEM_PARTS.did} ${didLine}`,
    `${statusWord} ${statusLine}`,
    "", `— ${name}`,
  ].join("\n");
  const part = (label, body, tone) => {
    const [border, bg, ink] = tone === "done" ? [C.doneBorder, C.doneBg, C.doneInk] : [C.line, "#ffffff", C.muted];
    return `<div style="margin:0 0 10px;padding:14px;border:1px solid ${border};border-radius:10px;background:${bg}">`
      + `<p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${ink}">${esc(label)}</p>`
      + `<p style="margin:0;font-size:14px;line-height:1.55;color:${C.ink}">${linkify(body)}</p></div>`;
  };
  const html = page(
    (leadLine ? `<div style="margin:0 0 12px;background:#ffffff;border-radius:10px;padding:12px 14px;border:1px solid ${C.line}"><p style="margin:0;font-size:16px;line-height:1.45;font-weight:600">${linkify(leadLine)}</p></div>` : "")
    + (ask.length ? `<p ${SEC(C.decideInk)}>${DECIDE_HEADING} (1)</p>${cardHtml(ask[0], 1)}` : "")
    + part(happenedLabel.replace(/:$/, ""), what)
    + (lostLine ? part(PROBLEM_PARTS.lost.replace(/:$/, ""), lostLine) : "")
    + part(PROBLEM_PARTS.did.replace(/:$/, ""), didLine)
    + part(done ? "Status: done" : "Status", statusLine, done ? "done" : null)
    + `<p style="margin:12px 2px 0;font-size:14px;color:${C.ink}">— ${esc(name)}</p>`,
  );
  return finish({ subject: subj, text, html, refs: [...new Set(refs.map((r) => String(r).toLowerCase()))], kind: "problem", ...(leadLine ? { layout: "alarm" } : {}) });
}

/** Every laid-out email carries the gate's verdict, so the sender holds it rather than sends it. */
function finish(laid) {
  return { ...laid, problems: plainProblems(laid) };
}

const ASK_LINE = /^(reply|answer|approve|say|tap|open|send|tell me|choose|pick)\b|\breply (with|")|\bneeds you\b|\bwhat i need\b|\bonly you can do\b/i;
/*
 * A LINE THAT SAYS NOTHING IS NEEDED IS NOT AN ASK (13 Nov 2026). "Nothing needs you today" and
 * "Open loops: 3" matched the ask words and became Decide items on emails that asked for nothing. A
 * line that denies the need, or that counts her open loops, is a detail. A labelled tap ("Tap to
 * approve: <link>") is still an ask.
 */
const NO_ASK = /\b(nothing|no one|nobody|none|never|not|no need|don['’]t|doesn['’]t|without)\b[^.!?]{0,60}\b(needs? you|needed|what i need|only you can do|reply|to do|to decide)\b|^open loops?\b/i;
const NEED_LINE = { test: (line) => ASK_LINE.test(line) && !NO_ASK.test(line) };
const DROP_LINE = [
  /^(hi |hello |dear )?sequoia,?$/i,
  /^[—–-]{1,2}\s*[A-Z][a-z]+(\s*[,·].*)?$/,          // "— Danielle, Technical Program Manager"
  /^[─━=_\-–—\s]{6,}$/,                              // separators
  /^run log on your mac\b/i,
  /^\(keep \[/i,
  /^(merge )?commit:\s*\S+$/i,                       // a commit hash is a code
];

/**
 * AN EMAIL WRITTEN BEFORE THE LAYOUT, MADE TO FIT IT.
 *
 * Every sender that has not been rewritten field by field still reaches her through this: the
 * greeting and signature go, a line that is a command goes, the first sentence becomes the first line,
 * the lines that ask her for something become Decide items, and the rest become short bullets — all
 * of it cleaned.
 */
export function fromLegacy(input) {
  return layoutEmail(legacyParts(input));
}

/** The parts `fromLegacy` reads out of one block of text, for a sender that adds its own owner line. */
export function legacyParts({ who, subject, text, refs = [] }) {
  const raw = String(text ?? "").replace(/\r/g, "");
  const allRefs = [...new Set([...refs, ...refsIn(subject), ...refsIn(raw)])];
  const name = String(who ?? "").trim();
  /*
   * A HARD-WRAPPED PARAGRAPH IS ONE LINE (26 Oct 2026: Monique's weekly note showed "pick out the
   * people worth a" and then a bullet "- Conversation — not everyone…"). A line that does not end a
   * sentence, followed by one that starts in lower case, is the same sentence: joined, never bulleted.
   */
  const lines = [];
  for (const l of raw.split("\n").map((x) => x.replace(/\s+$/, ""))) {
    const prev = lines[lines.length - 1];
    if (prev && prev.trim() && !/[.!?:]$/.test(prev.trim()) && !/^>/.test(prev.trim()) && /^\s*[a-z]/.test(l)) lines[lines.length - 1] = `${prev} ${l.trim()}`;
    else lines.push(l);
  }
  const needs = [];
  const details = [];
  let happened = "";
  for (const original of lines) {
    const trimmed = original.trim();
    /*
     * A QUOTED LINE ("> …") IS WORDS THAT GO OUT IN HER NAME, WORD FOR WORD (25 Oct 2026: the
     * redrafted prospect email's own opt-out line read as an ask). Never an ask, never reworded.
     */
    if (/^>\s?/.test(trimmed)) { const q = trimmed.replace(/^>\s?/, ""); if (q && happened) details.push(`“${q}”`); continue; }
    if (!trimmed || DROP_LINE.some((re) => re.test(trimmed))) continue;
    if (name && new RegExp(`^[—–-]\\s*${name}\\b`, "i").test(trimmed)) continue;
    // A line she would have to type at a terminal is not for her (23 Oct 2026: "npm run capital:match -- --not").
    // Only the sentences that hold one go; the rest of the line stays.
    const kept = dropCommandSentences(trimmed);
    if (!kept) continue;
    const wasHeading = /[A-Z]{3}/.test(kept) && !/[a-z]/.test(kept.replace(/\bhttps?:\S+/g, "")) && kept.length < 90;
    // A NUMBERED line keeps its number (15 Nov 2026: a Got it said "reply by number" over bullets with no numbers).
    const num = kept.match(/^(\d+)[.)]\s+/)?.[1] ?? null;
    let line = kept.replace(/^(?:[-*•·]|\d+[.)])\s+/, "").replace(new RegExp(`^This is ${name || "[A-Z][a-z]+"}\\.\\s*`), "");
    line = cleanText(line);
    if (!line) continue;
    line = line.charAt(0).toUpperCase() + line.slice(1);
    if (wasHeading) { details.push({ heading: line.replace(/[:.]?$/, "") }); continue; }
    if (!happened) {
      const cut = line.match(/^(.{20,240}?[.!?])\s+(.+)$/);
      if (cut) { happened = cut[1]; (NEED_LINE.test(cut[2]) ? needs : details).push(cut[2]); } else happened = line;
      continue;
    }
    if (needs.length < MAX_DECIDE && NEED_LINE.test(line)) {
      const ask = line.replace(/^what (?:i need(?: from you)?|only you can do):\s*/i, "");
      needs.push(ask.charAt(0).toUpperCase() + ask.slice(1));
      continue;
    }
    details.push(num ? `${num}. ${line}` : line);
  }
  // A trailing heading with nothing under it says nothing.
  while (details.length && typeof details[details.length - 1] === "object") details.pop();
  return { who: name || "Simone", subject, happened: happened || subject, needs, details, refs: allRefs };
}

/** The words she sees: subject, the plain text, and the HTML with its tags, urls and addresses removed. */
export function visibleText({ subject, text, html }, { prose = "keep" } = {}) {
  // prose: "keep" (everything), "drop" (our own words only), "only" (the research prose only).
  const pick = (all, re) => (prose === "keep" ? all : prose === "drop" ? all.replace(re, " ") : (all.match(re) ?? []).join("\n"));
  text = pick(String(text ?? ""), PROSE_TEXT_RE);
  html = pick(String(html ?? ""), PROSE_HTML_RE);
  const fromHtml = String(html ?? "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  return [subject ?? "", text ?? "", fromHtml].join("\n").replace(SECRET_LINE_RE, " ").replace(URL_RE, " ").replace(EMAIL_RE, " ");
}

/** Every link in an email: the urls in its text and the hrefs in its HTML. */
export function linksIn({ text, html }) {
  const out = [...String(text ?? "").matchAll(URL_RE)].map((m) => m[0]);
  for (const m of String(html ?? "").matchAll(/href="([^"]+)"/g)) out.push(m[1].replace(/&amp;/g, "&"));
  return out;
}

/**
 * THE GATE. Every banned pattern in what she would see, by name. Empty means it may be sent.
 *
 * Run on every email laid out here (`finish`), by `postEmployeeMail` before any Mac send, by
 * `plainReply` before the Worker's reply, by `npm run validate:email-plain` and by
 * tests/plainEmail.test.ts. Rule 13 (23 Oct 2026): codes and ids, commands, /api paths, PR numbers, UTC
 * times, #tags, the jargon list, a length cap, Decide not first, a problem email missing "what we
 * did" or its status — and the rest of her review: "I could not read", "needs a look" beside "nothing
 * needed", a dump of bare links, a link to an API path.
 */
/** What is refused inside research prose too: ids, commands, /api paths, "I could not read". */
export function proseProblems(seen) {
  const problems = [];
  const hit = (name, re) => { const m = re.exec(seen); if (m) problems.push(`${name}: "${m[0].trim()}"`); };
  hit("internal id", new RegExp(ID_RE.source, "i"));
  hit("bracketed id", BRACKETED_ID_RE);
  hit("command", COMMAND_RE);
  hit("API path", API_PATH_RE);
  hit('"I could not read"', COULD_NOT_READ_RE);
  return problems;
}

/**
 * NO CODE WORDS REACH HER (owner, 25 Oct 2026: "every email Boss OS sends her clear"). File names,
 * flags, validators, commit and build words, markdown symbols. Read by `contentProblems`, so every
 * sender is held to it, and `simplifyForOwner` moves any line that carries one into the attached
 * details instead of holding the email.
 */
const FILE_NAME_RE = /(?:^|[\s(])(?:[\w.-]+\/)*[\w-]+\.(?:m?js|tsx?|json|md|sql|sh|py|toml|ya?ml|plist|log)\b/i;
const MARKDOWN_RE = /`|\*\*|^\s*#{1,6}\s|\[[^\]]+\]\([^)]+\)/m;

function contentProblems(seen) {
  const problems = [];
  const hit = (name, re) => { const m = re.exec(seen); if (m) problems.push(`${name}: "${m[0].trim()}"`); };
  hit("internal id", new RegExp(ID_RE.source, "i"));
  hit("file name", FILE_NAME_RE);
  hit("markdown", MARKDOWN_RE);
  hit("bracketed id", BRACKETED_ID_RE);
  hit("code or Gmail id", HEX_ID_RE);
  hit("snake_case word", SNAKE_RE);
  hit("command", COMMAND_RE);
  hit("API path", API_PATH_RE);
  hit("PR number", PR_NUMBER_RE);
  hit("UTC time", UTC_RE);
  hit("#tag", TAG_RE);
  hit('"I could not read"', COULD_NOT_READ_RE);
  const cron = seen.match(new RegExp(CRON_RE.source, "gm"))?.find((m) => m.includes("*"));
  if (cron) problems.push(`cron string: "${cron.trim()}"`);
  hit("time zone string", new RegExp(TZ_RE.source));
  for (const j of JARGON) hit(`jargon "${j.ban.source}"`, j.ban);
  return problems;
}

/**
 * What is wrong with ONE line a producer wrote, after the cleaner has had it — the content checks
 * only. The morning email drops a failing line (and logs it) rather than let one producer's line hold
 * the whole email.
 */
export function lineProblems(line) {
  return contentProblems(visibleText({ text: cleanText(line) }));
}

export function plainProblems({ subject, text, html, kind = null, layout = null }) {
  const seen = visibleText({ subject, text, html }, { prose: "drop" });
  const subj = String(subject ?? "");
  const body = String(text ?? "");
  const problems = [...contentProblems(seen), ...proseProblems(visibleText({ text, html }, { prose: "only" }))];
  const hit = (name, re, where = seen) => { const m = re.exec(where); if (m) problems.push(`${name}: "${m[0].trim()}"`); };
  hit("brackets in the subject", /[[\]]/, subj);
  const shout = subj.replace(new RegExp(REF_CODE_RE.source, "g"), "").replace(KEPT_CAPITALS_RE, "").replace(/^🔴\s*STOPPED:/u, "🔴 Stopped:").split(/\s+/).map((w) => w.replace(/[^A-Za-z0-9]/g, "")).find(isShouting);
  if (shout) problems.push(`capitals in the subject: "${shout}"`);
  for (const seg of subj.split(/\s+[—–]\s+/)) {
    const items = seg.split(/,|\band\b/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const dup = items.find((x, i) => items.indexOf(x) !== i);
    if (dup) problems.push(`repeated name in the subject: "${dup}"`);
  }
  if (saysNeedsHer(seen) && /\bnothing (?:needed|to decide)\b|\bno reply needed\b/i.test(seen)) problems.push('"needs a look" beside "nothing needed"');
  if (subj.length > MAX_SUBJECT_CHARS) problems.push(`subject longer than ${MAX_SUBJECT_CHARS} characters`);
  // A research report (kind "report", 6 Nov 2026) is the whole page by design, like the morning email.
  const cap = kind === "morning" || kind === "report" ? MORNING_MAX_TEXT_CHARS : MAX_TEXT_CHARS;
  if (body.length > cap) problems.push(`longer than ${cap} characters`);
  const bare = body.split("\n").filter((l) => /^\s*(?:[-*•]\s*)?(?:https?:\/\/|mailto:)\S+\s*$/.test(l)).length;
  if (bare >= 3) problems.push(`a dump of ${bare} bare links`);
  const api = linksIn({ text, html }).find(isApiLink);
  if (api) problems.push(`a link to an API path: "${api}"`);
  // The shape: Decide first (or "nothing to decide"); a problem email in its three parts.
  const lines = body.split("\n");
  // "Stopped: …" and Danielle's "Stopped work on …" are both problem emails (combined boss fix).
  const problem = kind === "problem" || /^stopped\b/i.test(subj);
  if (problem) {
    // A repair's report says "What broke:" (25 Oct 2026); either label opens a problem email.
    if (!/^What (?:happened|broke):/m.test(body)) problems.push('a problem email without "What happened"');
    if (!/^What we did:/m.test(body)) problems.push('a problem email without "What we did"');
    if (!/^Status(?::| done)/m.test(body)) problems.push("a problem email without its status");
    // An owner-layout alarm opens with its line 1 (why, and the one thing to do), then the parts.
    const at = layout && lines[0] && !/^(?:What |Decide \()/.test(lines[0]) ? 2 : 0;
    if (!(/^What (?:happened|broke):/.test(lines[at] ?? "") || /^Decide \(\d+\)$/.test(lines[at] ?? ""))) problems.push("Decide is not first");
  } else if (layout) {
    // The owner layout (7 Nov 2026): line 1 says whether she must act, so a Decide heading, when
    // there is one, is line 3, and there is no separate "Nothing to decide" line.
    if (!String(lines[0] ?? "").trim()) problems.push("line 1 is empty");
  } else if (!(/^Decide \(\d+\)$/.test(lines[2] ?? "") || lines[2] === NOTHING_TO_DECIDE)) {
    problems.push("Decide is not first");
  }
  const decideAt = lines.findIndex((l) => /^Decide \(\d+\)$/.test(l));
  // In the owner layout line 1 already says whether she must act; its notes may sit above Decide.
  if (!layout && decideAt > 2 && !problem) problems.push("Decide is not first");
  if (!layout && html !== undefined && html !== null && !/Decide \(\d+\)|Nothing to decide|What happened|What broke/.test(String(html))) problems.push("the HTML has no Decide line");
  // A research report is real-world prose about the outside world (6 Nov 2026, the DNA report: a
  // fee table's "Route" column and "5830 Mt. Moriah Rd #9" read as jargon and a PR number). Its
  // words are the research's; ids, brackets, API links, length and shape are still checked.
  if (kind === "report") return [...new Set(problems)].filter((p) => !/^(?:jargon |PR number)/.test(p));
  return [...new Set(problems)];
}

/**
 * ─── A JARGON EMAIL IS SIMPLIFIED, NEVER SILENTLY HELD (owner, 25 Oct 2026) ───
 *
 * The send-time gate used to hold any email that failed `plainProblems`. Now the gate first makes it
 * plain: every line that carries a code word, a file name, a flag, an id, markdown or a command moves
 * into an attached "details" file; a labelled line keeps its label ("What happened: …") with "the
 * technical details are attached" in place of the jargon; the subject is cleaned. The HTML is rebuilt
 * from the plain text, so the two always agree. Only what still fails after that is held (and handed
 * to Danielle as a repair). Pure.
 */
/**
 * THE ACTIONABLE SENTENCE WINS OVER A REASSURANCE (repair, 10 Nov 2026: the morning email "Tuesday: 2
 * decisions, 8 new deals" was held whole — two decisions, eight deals, the briefing — because
 * "📊 Scorecard: 0 on track, 5 need a look" sat in one section and "5 team jobs stopped and are being
 * fixed by Danielle; nothing needed from you." in another). Two unrelated sections are no
 * contradiction, and neither line carries a code word, so the simplifier could not repair it. When an
 * email says something needs her, the inline reassurance clause ("nothing needed from you", "no reply
 * needed") is dropped and the sentence stays whole ("Status: done, nothing needed from you." →
 * "Status: done."). The structural "Nothing to decide — this is just so you know." line is NOT
 * touched: beside "needs you" that one is a real contradiction and still holds the email. Pure.
 */
const NEEDS_HER_RE = /\bneeds? (?:a look|you)\b/i;
/*
 * A NEGATED "NEEDS A LOOK" NEEDS NOTHING (repair, 10 Nov 2026, the same held "Tuesday: 2 decisions, 8
 * new deals"): the Scorecard's clear week reads "Nothing needs a look this week", which the clash check
 * read as "something needs her" — on a calm week the morning lost its reassurance, and a sender with
 * the structural "Nothing to decide" line beside it was held outright. A negating subject (nothing,
 * nobody, no one, none, neither) up to two words before "needs a look / needs you", with no comma or
 * clause break between, is removed before the test, so "Nothing has changed, but the report needs
 * you." still needs her. Pure.
 */
const NEGATED_NEEDS_RE = /\b(?:nothing|nobody|no one|none|neither)(?:\s+[^\s,;:.!?—–]+){0,2}?\s+needs? (?:a look|you)\b/gi;
export function saysNeedsHer(seen) {
  return NEEDS_HER_RE.test(String(seen ?? "").replace(NEGATED_NEEDS_RE, " "));
}
export function dropReassurance(s) {
  return String(s ?? "")
    .replace(/\s*[;,]\s*(?:and\s+)?(?:nothing needed from you|no reply needed)\b/gi, "")
    .replace(/(^|[.!?]\s+|>\s*)(?:Nothing needed from you|No reply needed)\.(?:[ \t]+|(?=\s*(?:<|$)))/gm, "$1");
}

const STRUCTURE_RE = /^(?:Decide \(\d+\)|Nothing to decide — this is just so you know\.|What (?:happened|broke|we did|was lost|you need to do):|Status(?::| done)|Details:|— [A-Z][a-z]+)/;
export function simplifyForOwner({ subject, text, html = null, kind = null }) {
  if (saysNeedsHer(visibleText({ subject, text, html }))) {
    text = dropReassurance(text);
    if (html !== null && html !== undefined) html = dropReassurance(html);
  }
  const moved = [];
  const out = [];
  for (const [i, rawLine] of String(text ?? "").split("\n").entries()) {
    /*
     * A KNOWN LINK (her research page) IS REWRITTEN BEFORE IT IS JUDGED, NEVER AFTER (repair, 1 Nov
     * 2026: held mail f1ea62c2edaacc01.json — `cleanText`'s `pageLinkFor` rewrite never ran on this
     * line here, so the line-level check below still saw the raw /api link, and the whole "Page: …"
     * line was moved into the attached file instead of surviving as her page address). Checked on
     * the line she would actually see.
     */
    const line = rawLine.replace(URL_RE, (u) => pageLinkFor(u));
    // The line as written, not as the cleaner would have it: what she would read is what is checked.
    const probs = line.trim() ? [...contentProblems(visibleText({ text: line }, { prose: "drop" })), ...(linksIn({ text: line }).some(isApiLink) ? ["API path"] : [])] : [];
    if (!probs.length) { out.push(line); continue; }
    /*
     * SAID PLAINLY BEFORE IT IS MOVED (7 Nov 2026 live read: a research line about the STALE_TASK
     * alarm became "1. One item; its technical details are in the attached file."). The line cleaned
     * in place, its number or bullet kept, stays when that passes; only a line still failing moves.
     */
    const lead = /^\s*(?:\d+\.|[-*•])\s+/.exec(line)?.[0] ?? "";
    const cleaned = cleanText(line.slice(lead.length));
    if (cleaned && i > 0 && !contentProblems(visibleText({ text: cleaned }, { prose: "drop" })).length && !linksIn({ text: cleaned }).some(isApiLink)) {
      moved.push(line); out.push(`${lead}${cleaned}`); continue;
    }
    moved.push(line);
    const label = /^((?:\d+\. )?[A-Z][A-Za-z ]{2,30}:)\s/.exec(line)?.[1];
    // The opening line is what the email is about: it is never left out, only said plainly.
    if (i === 0) out.push(label && STRUCTURE_RE.test(label) ? `${label} the technical details are in the attached file.` : "An update for you; the technical details are in the attached file.");
    else if (label && STRUCTURE_RE.test(label)) out.push(`${label} the technical details are in the attached file.`);
    else if (/^\d+\. /.test(line)) out.push(`${line.match(/^\d+\. /)[0]}This point is technical, so it is in the attached file for the team.`);
  }
  if (moved.length) {
    const sign = out.findLastIndex((l) => /^— [A-Z]/.test(l));
    out.splice(sign === -1 ? out.length : sign, 0, "Technical details are in the attached file, for the team.", "");
  }
  const plainText = out.join("\n").replace(/\n{3,}/g, "\n\n");
  const subj = cleanSubject(String(subject ?? "").replace(/\[[^\]]*\]/g, "").replace(/`/g, ""));
  const rebuilt = moved.length || html === null
    ? page(plainText.split(/\n{2,}/).map((para) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55">${esc(para).replace(/\n/g, "<br>")}</p>`).join(""))
    : html;
  return { subject: subj, text: plainText, html: rebuilt, kind, details: moved };
}
