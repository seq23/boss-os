import { addressParser } from "postal-mime";
import { findEntry, reasonOf } from "../businessMap.mjs";
/**
 * BOSS OS'S OWN INBOX. `boss@sequoiataylor.com`, and nothing to do with West Peek.
 *
 * Owner, 10 September 2026: "why are u sharing anything with west peek's os? why? this is a separate
 * repo and domain." Then, on how to build it: "u can copy the code thats fine."
 *
 * So this file is a COPY of the ideas in West Peek's own trigger table (in west-peek-os; the copy
 * that lived here retired with the fund code on 22 Nov 2026) and never an import of them. The MIME decoding, the forwarded-origin parsing and the sender-is-the-authorisation rule are
 * all worth keeping and are kept. The ROUTING TABLE is not shared, and that is the whole point: a
 * shared table is two businesses' mail deciding each other's fate, and a change to West Peek's tags
 * would silently move hers. Two copies that diverge is the correct outcome here — these are two
 * companies, not two features.
 *
 * ─── WHAT A TAG IS, AND WHAT IT IS NOT ─────────────────────────────────────
 *
 * `#monique` NAMES AN EMPLOYEE. IT DOES NOT GRANT ANYTHING. A hashtag is a public word — anyone who
 * learns it can type it — so it may route and must never authorise. Authorisation is the VERIFIED
 * SENDER and only the verified sender: her own addresses, checked against the message's DMARC
 * result, in `src/worker/boss/intake/inboundMail.ts`. Mail from anybody else is recorded and
 * refused, whatever tag it carries.
 *
 * That rule is the reason the tag list can be published, put on a business card, or guessed.
 *
 * ─── THE TAGS ARE THE ROSTER, NOT A LIST BESIDE IT ─────────────────────────
 *
 * There is no table of tags in this file, deliberately. `#firstname` is DERIVED from the `employees`
 * table in D1 at the moment mail arrives, so hiring somebody gives them a working address with no
 * code change and retiring somebody takes theirs away in the same breath.
 *
 * This repo's most-named defect is "two components each keeping their own list with no link" — it
 * has produced a duty runner that never queued, an approval gate that could not see its own
 * approvals, and a nudge cadence invented out of two emails. A hardcoded `#monique` would be exactly
 * that defect with a friendly face: the day she renames a seat, mail addressed to it would route to
 * a person who no longer holds the work, and nothing would say so.
 */

/**
 * The mailbox itself, named once.
 *
 * ON THE APEX OF sequoiataylor.com, AND THAT IS SAFE HERE. Cloudflare Email Routing installs its own
 * MX at the zone apex, so enabling it on a domain that already receives mail takes that mail away.
 * Checked against the live zone on 10 Sep 2026 rather than assumed: `sequoiataylor.com` has NO apex
 * MX record at all — only `send.sequoiataylor.com`, which is Resend's bounce path and is a different
 * name that Email Routing does not touch. Nothing is currently delivered to this domain, so nothing
 * can be lost.
 */
export const BOSS_INTAKE_MAILBOX = "boss@sequoiataylor.com";
/** Simone's own address. The same front door as boss@ (owner, 26 Oct 2026): see routeToSeat. */
export const SIMONE_MAILBOX = "simone@sequoiataylor.com";

/** Everything Boss OS answers for. Mail to any other domain is not this system's business. */
export const BOSS_INTAKE_DOMAIN = "sequoiataylor.com";

/**
 * Built-in addresses that may give this system instructions. The coordinator may extend them
 * through BOSS_EXTRA_OWNER_SENDERS without putting private addresses in this public repository.
 *
 * THIS IS THE AUTHORISATION. Not the tag, not the mailbox, not the subject line. The same three
 * addresses `boss/routes/packets.ts` already treats as hers, kept as a copy for the same reason the
 * routing table is a copy: an intake that reads its allowlist out of another feature's module
 * inherits that feature's next change.
 *
 * `staylor@spry.vc` is on it because she reads and forwards from her Rainmaker mailbox and it is
 * genuinely her. Being ALLOWED TO SEND HERE is not the same as this system being allowed to send
 * FROM there, which it never may — see `validate:no-spry-sender`.
 *
 * HER WEST PEEK ADDRESS IS DELIBERATELY NOT ON IT, and this was a change of mind rather than an
 * oversight. `sequoia@westpeek.ventures` is on the equivalent list in `boss/routes/packets.ts` and
 * copying it here felt obviously right — until `validate:boss-intake-is-boss-only` named it on its
 * first run. The guard is correct and the instinct was wrong: Boss OS is her personal system, West
 * Peek is a fund, and putting the fund's address on the list of things that can instruct her
 * personal employees is the exact blend she has now corrected three times. It also costs nothing —
 * she has other personal addresses here, and adding one is a line she can ask for — which she did
 * on 2026-09-12, for `sequoiataylor@icloud.com`, while saying in the same breath to KEEP WEST PEEK
 * OFF. So the list grew and this exclusion survived the growth, which is the test of it.
 */
export const BOSS_INTAKE_SENDERS = [
  "seq.taylor@gmail.com",
  "staylor@spry.vc",
  // Added 2026-09-12 on her instruction, after a `#simone` mail from her iPhone was
  // REFUSED_SENDER: she sends from Mail on the phone, which uses this address, not Gmail.
  "sequoiataylor@icloud.com",
];

/** The seat that takes mail nobody could place. Resolved from D1 by this role, never by name. */
export const BOSS_DEFAULT_ROUTE_ROLE = "Chief of Staff";

/** One active employee, as this module needs them. */
/**
 * The tag that reaches a seat, derived from the seat's own name.
 *
 * ONE FUNCTION, so the tag a reply advertises and the tag the router matches can never be two
 * different rules. Lower-cased and stripped of everything that is not a letter or a digit: a mail
 * client will happily turn `#Monique` into `#Monique's` or wrap it in punctuation, and a router that
 * only matched the exact spelling would drop mail that plainly said who it was for.
 */
export function seatTag(name) {
  return `#${String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
}

/** Every `#word` in the text, lower-cased, in the order they appear, without duplicates. */
export function hashtagsIn(text) {
  const found = String(text ?? "").toLowerCase().match(/#[a-z0-9][a-z0-9_-]*/g) ?? [];
  return [...new Set(found.map((t) => `#${t.slice(1).replace(/[^a-z0-9]+/g, "")}`))].filter((t) => t.length > 1);
}

/**
 * Which employee this message is for.
 *
 * NEVER RETURNS "NOBODY". Owner's rule, carried from the mailbox that came before this one: an inbox
 * that loses mail without saying so is worse than one that does not exist. So every branch here ends
 * on a real seat, and the branch that could not read a tag says as much in the reply rather than
 * quietly picking one and hoping.
 *
 * The DEFAULT is the Chief of Staff, resolved by role out of the same D1 rows as everything else.
 * That is the seat whose charter already is "read what comes in and decide what the Boss actually
 * needs to see" — so an unrouted message is not a fallback, it is her actual job.
 */
/**
 * The seat a To: address names — `danielle@sequoiataylor.com` is Danielle's desk. The local part is
 * matched the way a tag is (`seatTag` without the `#`), so the address and the tag can never name
 * different people. `boss@` names nobody: it is the mailbox, not a seat.
 */
export function seatByAddress(to, roster) {
  const local = String(to ?? "").trim().toLowerCase().split("@")[0].replace(/\+.*$/, "");
  if (!local || local === BOSS_INTAKE_MAILBOX.split("@")[0]) return null;
  const hits = roster.filter((s) => s && s.id && s.name && seatTag(s.name) === `#${local}`);
  return hits.length === 1 ? hits[0] : null;
}

/** Seats a salutation reaches without a tag (H3a): Noelle, Director of Growth. */
export const SALUTATION_SEATS = Object.freeze(["emp_growth"]);

/** The seat whose first name is a word of the subject (line 1) or opens the first line of the body. */
export function seatBySalutation(text, roster) {
  const lines = String(text ?? "").split("\n");
  const subject = (lines[0] ?? "").toLowerCase();
  const first = (lines.slice(1).find((l) => l.trim()) ?? "").trim().toLowerCase();
  const hits = roster.filter((s) => SALUTATION_SEATS.includes(s.id) && s.name).filter((s) => {
    const n = String(s.name).trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, "");
    if (!n) return false;
    const word = new RegExp(`(^|[^a-z])${n}([^a-z]|$)`);
    return word.test(subject) || new RegExp(`^(hi|hey|hello|dear|good morning|morning)?[ ,]*${n}([^a-z]|$)`).test(first);
  });
  return hits.length === 1 ? hits[0] : null;
}

export function routeToSeat(text, roster, to = null) {
  const active = roster.filter((s) => s && s.id && s.name);
  if (active.length === 0) return null;

  const fallback =
    active.find((s) => String(s.role ?? "").toLowerCase() === BOSS_DEFAULT_ROUTE_ROLE.toLowerCase())
    ?? active[0];

  const typed = hashtagsIn(text);
  const byTag = new Map();
  for (const s of active) {
    const t = seatTag(s.name);
    if (!byTag.has(t)) byTag.set(t, []);
    byTag.get(t).push(s);
  }

  const unknownTags = typed.filter((t) => !byTag.has(t));

  for (const t of typed) {
    const hit = byTag.get(t);
    if (!hit) continue;
    /*
     * TWO SEATS, ONE FIRST NAME. Not a hypothetical — the roster is first names by design, and the
     * ninth hire could be a second Simone. Guessing would send her instruction to the wrong desk and
     * look exactly like it worked, so this asks instead. It is the one case where the mail does not
     * get worked on arrival, and it is still not dropped: the Chief of Staff holds it and the reply
     * names both candidates.
     */
    if (hit.length > 1) {
      return {
        outcome: "AMBIGUOUS", seat: fallback, tag: t, unknownTags, candidates: hit,
        why: `${t} matches ${hit.length} active employees (${hit.map((s) => `${s.name}, ${s.role}`).join("; ")}). `
          + `${fallback.name} is holding it until you say which.`,
      };
    }
    return {
      outcome: "ROUTED", seat: hit[0], tag: t, unknownTags, candidates: hit,
      why: `${t} is ${hit[0].name}, ${hit[0].role}.`,
    };
  }

  /*
   * ─── THE ADDRESS SHE WROTE TO IS A TAG SHE DID NOT HAVE TO TYPE ────────
   *
   * 21 Sep 2026: every employee email goes out from `<name>@sequoiataylor.com` and says "REPLY
   * WITH ONE WORD" — her "approved" to danielle@ carried no `#danielle`, and before the routing
   * rules existed it bounced 550. Now a message with NO tag routes by its To: local part; a typed
   * tag still wins (it is a decision she made), and `boss@` still defaults to the Chief of Staff.
   */
  /*
   * SIMONE@ IS BOSS@ (owner, 26 Oct 2026). Simone is the Chief of Staff, the seat boss@ already
   * defaults to, so her own address is the same front door: untagged mail to simone@ is triaged into
   * its asks exactly like boss@, not filed whole on her desk. Every other name@ still goes straight
   * to that person. Pinned by tests/boss/tellSimone.test.ts.
   */
  /*
   * ─── HER NAME IN THE SUBJECT OR THE FIRST LINE (Noelle, 24 Nov 2026, brief noelle-builds H3a) ────
   * "Noelle, can you …" or a subject naming her reaches her desk without a tag, as a salutation does in
   * any office. Only the seats in SALUTATION_SEATS (a name like Camille is also the name of her
   * briefing, so it would misroute); a typed tag still wins, and it never grants anything.
   */
  const named = typed.length === 0 ? seatBySalutation(text, active) : null;
  if (named && named.id !== fallback.id) {
    return {
      outcome: "ROUTED", seat: named, tag: seatTag(named.name), unknownTags, candidates: [named],
      why: `Your message is addressed to ${named.name}, ${named.role}.`,
    };
  }

  const addressed = typed.length === 0 ? seatByAddress(to, active) : null;
  if (addressed && addressed.id !== fallback.id) {
    return {
      outcome: "ROUTED", seat: addressed, tag: seatTag(addressed.name), unknownTags, candidates: [addressed],
      why: `Sent to ${String(to).trim().toLowerCase()}, which is ${addressed.name}, ${addressed.role}.`,
    };
  }

  return {
    outcome: "DEFAULTED", seat: fallback, tag: null, unknownTags, candidates: [],
    why: unknownTags.length
      ? `No employee answers to ${unknownTags.join(" or ")}, so ${fallback.name} (${fallback.role}) has it.`
      : `No employee tag was in the message, so ${fallback.name} (${fallback.role}) has it.`,
  };
}

/**
 * An agent the one business map says is not live, in words for her reply ("off until you switch her on");
 * null when the seat is live or is not an agent on the map (a smart worker is never held). Pure.
 */
export function offDesk(name, map) {
  const e = findEntry(name, map);
  if (!e || e.kind !== "agent" || e.status === "live") return null;
  return e.until ? `${e.status} ${reasonOf(e)}` : `${e.status} until you switch her on`;
}

/**
 * WORK FOR A DESK THAT CANNOT TAKE IT GOES TO SIMONE, WITH A NOTE (her rulings 4 Dec 2026: the business-kit
 * desks fold into Noelle, and "WE CAN TURN ON NOELLE WHEN I DECIDE WE HAVE EVERYTHIGN FUCKING RIGHT").
 *
 * After routeToSeat, two things it cannot see are settled here:
 *   - a desk that FOLDED (a merged seat, `merged` = [{ name, into_id }] read from D1): her old tag or address
 *     reaches the seat it merged into, instead of "no employee answers to …";
 *   - a desk that is OFF on the business map (offDesk): the work goes to the Chief of Staff instead, held with
 *     a note naming who it was for and why, so it never sits on a desk nobody is working.
 * The note is the route's `why`, which rides on the task and the reply. `held` is the seat it was meant for.
 * Never invents a seat: no fold and no off desk returns the route unchanged. Pure.
 */
export function holdForOffDesk(route, { to = null, text = "", roster = [], merged = [], map } = {}) {
  if (!route || route.outcome === "AMBIGUOUS") return route;
  const active = roster.filter((s) => s && s.id && s.name);
  const byId = (id) => active.find((s) => s.id === id) ?? null;
  const fallback = active.find((s) => String(s.role ?? "").toLowerCase() === BOSS_DEFAULT_ROUTE_ROLE.toLowerCase()) ?? null;
  if (!fallback) return route;
  let meant = null, via = route.why, folded = null, tag = route.tag;
  if (route.outcome === "ROUTED") meant = route.seat;
  else {
    const folds = merged.filter((m) => m && m.name && byId(m.into_id)).map((m) => ({ id: `fold:${m.name}`, name: m.name, into: byId(m.into_id) }));
    const byTag = (route.unknownTags ?? []).map((t) => [t, folds.find((f) => seatTag(f.name) === t)]).find(([, f]) => f);
    const byAddr = hashtagsIn(text).length === 0 ? seatByAddress(to, folds) : null;
    const f = byTag?.[1] ?? byAddr;
    if (f) {
      folded = f.name; meant = f.into;
      tag = byTag ? byTag[0] : null;
      via = `${byTag ? byTag[0] : `Sent to ${String(to).trim().toLowerCase()}, which`} was ${f.name}'s desk; it folded into ${meant.name} (${meant.role}).`;
    }
  }
  if (!meant) return route;
  const unknownTags = (route.unknownTags ?? []).filter((t) => t !== tag);
  const off = offDesk(meant.name, map);
  if (!off) {
    return folded ? { ...route, outcome: "ROUTED", seat: meant, tag: seatTag(meant.name), unknownTags, candidates: [meant], why: via, folded } : route;
  }
  if (meant.id === fallback.id) return route;
  return {
    ...route, outcome: "DEFAULTED", seat: fallback, tag: null, unknownTags, candidates: [], held: meant.id, folded,
    why: `${via} ${meant.name} is ${off}, so ${fallback.name} (${fallback.role}) has it, with this note; nothing waits on ${meant.name}.`,
  };
}

/**
 * What to write back, so she is never guessing where her own mail went.
 *
 * ALWAYS SENT, including on the happy path. A reply only on failure trains her to read silence as
 * success, and silence is also what a broken handler produces — the two become indistinguishable at
 * the exact moment she needs them not to be.
 */
export function replyBody(route, roster, subject) {
  const tags = [...roster].sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => `  ${seatTag(s.name).padEnd(12)} ${s.name} — ${s.role}`);
  const head = route.outcome === "ROUTED" || route.held
    ? [`${route.seat.name} has it.`, "", route.why]
    : route.outcome === "AMBIGUOUS"
      ? ["I did not route this, because I could not tell which of them you meant.", "", route.why]
      : ["I could not tell who this was for, so it went to the desk that sorts things.", "", route.why];

  return [
    ...head,
    ...(route.unknownTags.length && route.outcome !== "DEFAULTED"
      ? ["", `Also unrecognised: ${route.unknownTags.join(", ")}.`] : []),
    "",
    `Subject: ${subject || "(none)"}`,
    "",
    "Anyone here answers to their first name with a # in front of it:",
    "",
    ...tags,
    "",
    "The tag only says who. It never grants anything — this mailbox works because it knows your",
    "address, so a tag nobody recognises costs you a reply and never a mistake.",
    "",
    "— Boss OS",
  ].join("\n");
}

/** The bare address out of a `From:` header, which may be `Name <a@b.c>` or just `a@b.c`. */
export function extractAddress(header) {
  if (!header) return null;
  const raw = String(header);
  // A real From line names one sender, so it holds exactly one "@"; anything else is nobody.
  if ((raw.match(/@/g) ?? []).length !== 1) return null;
  // THE MAIL STANDARD'S READING, NOT OURS ALONE (27 Nov 2026, four review rounds): postal-mime's RFC 5322
  // parser decides what the address is, and our own simple reading must agree with it. Quotes, comments and
  // display names a sender types (`"attacker"seq.taylor@gmail.com` reads as attackerseq.taylor@gmail.com)
  // can never make the line read as her, because any disagreement is refused.
  let parsed;
  try { parsed = addressParser(raw); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length !== 1 || parsed[0].group || typeof parsed[0].address !== "string") return null;
  const standard = parsed[0].address.trim().toLowerCase();
  if (!/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(standard)) return null;
  const angled = raw.match(/<([^<>]*)>/g) ?? [];
  if (angled.length > 1) return null;
  const ours = (angled.length ? angled[0].slice(1, -1) : raw).trim().toLowerCase();
  return ours === standard ? standard : null;
}

/**
 * A subject with the tags and every stacked forwarding prefix removed, so the title of the work she
 * sees reads like a subject and not like a mail client's audit trail.
 */
export function strippedSubject(subject) {
  let out = String(subject ?? "").replace(/#[a-z0-9][a-z0-9_-]*/gi, "").trim();
  for (let i = 0; i < 6; i += 1) {
    const next = out.replace(/^\s*(re|fwd?|fw)\s*:\s*/i, "").trim();
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

/**
 * Whether the message actually came from who it claims to.
 *
 * THE AUTHORISATION IS THE SENDER, SO THE SENDER HAS TO BE PROVEN. A `From:` header is a string
 * anybody can type; `seq.taylor@gmail.com` is trivial to forge, and an allowlist checked against a
 * forgeable header is not a control, it is a comment.
 *
 * Cloudflare Email Routing runs SPF, DKIM and DMARC before delivery and PREPENDS its verdict as
 * `Authentication-Results`. Two things are required, and both come from that one verdict only:
 *   1 · DMARC PASSED (not merely present, not SPF alone: `dmarc=pass` is the one result that binds the
 *       authenticated identity to the `From:` header this system trusts);
 *   2 · DMARC passed FOR THE SENDER'S OWN DOMAIN (`header.from` equals the domain of the address
 *       `isOwner` is asked about). Without this, `"<seq.taylor@gmail.com>" <x@evil.example>` reads as
 *       hers while DMARC passed for evil.example.
 *
 * NOT ANY HEADER THE SENDER COULD ADD (27 Nov 2026 audit, critical). `Authentication-Results` is an
 * ordinary header: a sender can put `Authentication-Results: x; dmarc=pass` in the mail they compose.
 * `Headers.get()` joins it after Cloudflare's real one, so the old bare `/dmarc=pass/` matched the
 * forged half of the string. The trust rules below are copied from West Peek OS, which met this
 * attack first: exactly one verdict from `mx.cloudflare.net`, it must be the first one, and only its
 * own segment is read.
 * Copied from: west-peek-os src/shared/intake/partnerAuthority.ts @ 096eec743ac2204fce8845686d18a51e0a6630ff
 * (TRUSTED_AUTHSERV_ID and authenticationVerdict's resolver checks). Stricter here: quoted strings are
 * removed as well as comments, and EVERY dmarc result in that segment must pass for this domain, so
 * text a sender gets into Cloudflare's own line (a quoted envelope address) can add a result but can
 * never hide Cloudflare's real `dmarc=fail`.
 *
 * ABSENT IS A FAIL. A missing header means nothing checked it, which is exactly the state a
 * forgery arrives in. Every refusal carries its reason in words.
 */
export const TRUSTED_AUTHSERV_ID = "mx.cloudflare.net";

const refusedVerdict = (reason) => ({ passed: false, reason });

export function authenticationVerdict(authResults, fromAddress) {
  const header = String(authResults ?? "").trim();
  if (!header) {
    return refusedVerdict("it carries no Authentication-Results from the receiving server, so nothing about its sender is proven");
  }
  // Comments (nested ones too) and quoted strings are not verdicts: drop them before reading anything.
  let plain = header.replace(/"(?:[^"\\]|\\.)*"/g, " ");
  for (let i = 0; i < 8; i += 1) {
    const next = plain.replace(/\([^()]*\)/g, " ");
    if (next === plain) break;
    plain = next;
  }
  const lower = plain.toLowerCase();
  const claims = lower.split(TRUSTED_AUTHSERV_ID).length - 1;
  if (claims === 0) {
    return refusedVerdict(`its Authentication-Results was not written by ${TRUSTED_AUTHSERV_ID}, so the verdict in it is the sender's own claim`);
  }
  if (claims > 1) {
    return refusedVerdict(`it carries more than one Authentication-Results claiming to be ${TRUSTED_AUTHSERV_ID}, which only happens when somebody forges one`);
  }
  if (!lower.trimStart().startsWith(`${TRUSTED_AUTHSERV_ID};`)) {
    return refusedVerdict(`the verdict from ${TRUSTED_AUTHSERV_ID} is not the first in the header, so it is not the one the receiving server wrote`);
  }
  // Only the receiving server's own segment: anything after the first comma is another header's.
  const segment = lower.split(",")[0];
  const fromDomain = String(fromAddress ?? "").includes("@") ? String(fromAddress).slice(String(fromAddress).lastIndexOf("@") + 1).trim().toLowerCase() : "";
  const results = [...segment.matchAll(/(?:^|[;\s])dmarc\s*=\s*([a-z]+)([^;]*)/g)].map((m) => ({
    result: m[1],
    headerFrom: /header\.from\s*=\s*([^\s;]+)/.exec(m[2] ?? "")?.[1] ?? null,
  }));
  if (results.length === 0) return refusedVerdict(`${TRUSTED_AUTHSERV_ID} reported no DMARC result`);
  const notPass = results.find((r) => r.result !== "pass");
  if (notPass) return refusedVerdict(`DMARC ${notPass.result}: the sender's domain did not vouch for it`);
  if (!fromDomain) return refusedVerdict("its sender address could not be read");
  const misaligned = results.find((r) => r.headerFrom !== fromDomain);
  if (misaligned) {
    return refusedVerdict(`DMARC passed for ${misaligned.headerFrom ?? "an unnamed domain"}, not for ${fromDomain}, the domain of the address it claims`);
  }
  return { passed: true, reason: "" };
}

/**
 * Is this address one of hers? Worker callers pass the binding explicitly; Mac callers read the
 * same name from their environment (including vault:run). Never infer authority from the body.
 */
export function isOwner(address, extraOwnerSenders = typeof process === "undefined" ? "" : process.env.BOSS_EXTRA_OWNER_SENDERS) {
  const a = String(address ?? "").trim().toLowerCase();
  const extra = String(extraOwnerSenders ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return a.length > 0 && (BOSS_INTAKE_SENDERS.includes(a) || extra.includes(a));
}
