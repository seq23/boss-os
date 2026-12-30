#!/usr/bin/env node
/**
 * Gmail callers ask for headers unless a named and checked content reader requires more.
 *
 * ─── What this used to be, and why that was not enough ──────────────────────
 *
 * It guarded ONE named file, `scripts/ops/gmail-metadata.mjs`, and asserted that it requests
 * `format=metadata` with an explicit four-header allowlist. That claim is load-bearing: OPERATIONS
 * states it in her language, and the privacy promise is what the request ASKS FOR rather than
 * something applied to the answer afterwards.
 *
 * The hole was the shape of the check. A second extractor — a new script, a copy of the first with
 * one line changed — would have been governed by nothing at all. A guard that names one file only
 * guards one file, and this system's whole history is second copies drifting from first ones.
 *
 * So it now scans EVERY script in `scripts/ops/` that touches the Gmail API and applies the rules to
 * all of them. That is strictly stronger than what it replaced.
 *
 * ─── What widening the scan immediately found ───────────────────────────────
 *
 * `scripts/ops/holdings-lookup.mjs` requests `format=full` and reads message BODIES. It has done so
 * since it was written, deliberately and with the reason in its own header — "this reads message
 * bodies; it must, since the answer lives in prose" — and nothing anywhere asserted a single thing
 * about it. Meanwhile OPERATIONS said, in her language, that the mailbox request asks for four
 * headers and nothing else. Both sentences were true about the file each was thinking of, and
 * together they were a claim about the repository that was not.
 *
 * That is not fixed by deleting the tool. It is a good tool, she uses it, and it answers a question
 * that cannot be answered from headers. It is fixed by making it a NAMED EXCEPTION whose narrowness
 * is checked: on demand only, one company at a time, printed and never written down.
 *
 * ─── The exceptions, named, with their reasons in the code ──────────────────
 *
 * Simone's publication chase genuinely needs SUBJECTS AND BODIES. You cannot determine from
 * From/To/Date whether a support agent resolved a case, and "keep the replies coming until this
 * resolves" is a determination about content or it is nothing.
 *
 * It is not an exception to the rule below, because it does not call the Gmail API at all.
 * `scripts/ops/kdp-watch.sh` runs `claude -p` on her Mac against the Gmail connector she is already
 * signed into; the reading happens inside that process and the mail never touches this repository,
 * this database, or any script here. What crosses is a determination — a sentinel, a sentence in
 * the run's own words, and four counts — and the endpoint refuses one containing an `@`.
 *
 * That distinction is exactly why the exception is safe and why it is checked rather than trusted:
 * the rules below assert that the KDP reporter never acquires a Gmail API call of its own, that the
 * prompt still forbids quoting, and that its mail search stays scoped to this case rather than
 * becoming a general mailbox read. A narrow exception that is not held narrow is just a hole.
 */
import { rainmakerHeaderOnly } from "../lib/rainmaker-mail-privacy.mjs";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
/** `private: MASKED` counts only when MASKED is the shared masker's own constant, never a local look-alike. */
const masksMail = (src) => /import \{[^}]*\bMASKED\b[^}]*\} from "[^"]*shared\/boss\/mail\/maskNames\.mjs"/.test(src) && !/\b(?:const|let|var) MASKED\b/.test(src);

let fail = 0;
const bad = (why) => { console.error("  ✗", why); fail = 1; };

// ─── 1. Every Gmail API caller in scripts/ops, not one named file ─────────────

const opsDir = join(ROOT, "scripts/ops");
/*
 * scripts/ops/lib IS SCANNED TOO (22 Oct 2026). The duty kit Zora's and Toni's jobs share reads
 * headers from Gmail from inside lib/; a scan of the top directory only would have been a guard that
 * cannot reach what it governs.
 */
const opsFiles = [
  ...readdirSync(opsDir).filter((f) => /\.(mjs|js|sh)$/.test(f)),
  ...readdirSync(join(opsDir, "lib")).filter((f) => /\.(mjs|js)$/.test(f)).map((f) => `lib/${f}`),
];
const callers = opsFiles.filter((f) => /gmail\.googleapis\.com/.test(read(`scripts/ops/${f}`)));

/*
 * RULE 0. Finding no Gmail caller means the extractor was renamed, moved, or the API host changed —
 * not that the repository suddenly reads no mail. A scan that examined nothing must not pass.
 */
if (callers.length === 0) {
  console.error("GMAIL SCAN EXAMINED NOTHING: no script in scripts/ops calls gmail.googleapis.com.");
  console.error("The extractor has moved or been renamed. That is a broken scan, not a clean repo.");
  process.exit(2);
}

const MUST = [
  [/u\.searchParams\.set\("format", "metadata"\)/, "requests format=metadata"],
  [/for \(const h of \["From", "To", "Date", "List-Unsubscribe"\]\)/,
   "allowlists exactly From, To, Date and List-Unsubscribe — the last is a bulk-sender marker, not content"],
  [/gmail\.readonly/, "asks for a read-only scope"],
];
const MUST_NOT = [
  [/metadataHeaders", "Subject/i, "must not request Subject"],
  [/format=full|"format", "full"|format=raw|"format", "raw"/i, "must not request full or raw messages"],
  [/\.snippet/, "must not read snippets"],
  [/gmail\.modify|gmail\.send|mail\.google\.com|gmail\.compose/, "must not ask for a write scope"],
];

/**
 * The scripts permitted to read more than headers, each with the reason and the invariants that
 * keep the permission narrow.
 *
 * A NAME HERE IS A DESIGN DECISION, NOT A WAY PAST A FAILING BUILD. It says: this tool needs
 * content, the need is real, and here is what must stay true for that to be acceptable. If the
 * invariants stop holding, the exception has widened into a general mailbox read and the build
 * fails on the specific thing that changed.
 */
const CONTENT_EXCEPTIONS = new Map([
  ["lib/toni-mail.mjs", {
    why: "Toni's failed-payment and account-restriction notices can only be recognized reliably from their full threads.",
    invariants: [
      [(src) => /const READONLY = "https:\/\/www\.googleapis\.com\/auth\/gmail\.readonly"/.test(src)
        && /const mailbox = brokerageMailbox\(\);/.test(src)
        && /googleToken\(READONLY, mailbox,/.test(src)
        && /grant\.scope !== READONLY/.test(src),
      "the business mailbox is pinned and both token paths require Gmail read-only access"],
      [(src) => /endpoint\.origin !== "https:\/\/gmail\.googleapis\.com" \|\| !GMAIL_READ_PATH\.test\(endpoint\.pathname\)/.test(src)
        && /fetch\(endpoint, \{\s*method: "GET",[\s\S]+?redirect: "error"/.test(src)
        && !/messages\/send|drafts\/send|gmail\.(?:modify|compose|send)/.test(src),
      "Gmail access is GET only, checks the exact host and read paths and refuses redirects"],
      // 4 Dec 2026: Toni's reads go through toniGmailRead, which is readGmailJson with more tries and nothing else.
      [(src) => /export const toniGmailRead = \(url, access, options = \{\}\) => readGmailJson\(url, access, \{ tries: TONI_GMAIL_TRIES, \.\.\.options \}\);/.test(src)
        && /listLpTargets\(access, query, toniGmailRead\)/.test(src)
        && /lpReplyThread\(id, access, toniGmailRead\)/.test(src)
        && /read = readAnyModel/.test(src) && !/writeFileSync|console\.log/.test(src),
      "use the existing paginated Gmail and full-thread readers, use the shared model route and do not log or write raw messages"],
      // Rule private-data-routes (her ruling 25 Dec 2026): paid lanes first, then free lanes with names masked.
      [(src) => masksMail(src) && /worker: "toni", private: MASKED,\s*instruction: `Read the entire email thread/.test(src),
      "the full-thread read must be private: MASKED, so a free lane only ever gets her mail with names masked"],
      // Only her personal Gmail may use a free lane (18 Dec 2026); brokerage mail never does (17 Dec 2026).
      [(src) => {
        const fn = /export async function classifyToniPreviews[\s\S]*?\n\}\n/.exec(src)?.[0] ?? "";
        return /preview: String\(row\.snippet \?\? ""\)\.slice\(0, PREVIEW_CHARS\)/.test(fn)
          && masksMail(src) && /worker: "toni", private: rule\.freeLanes === true \? false : MASKED,\s*instruction: `Each line is one email's sender, date, subject and Gmail's short preview/.test(fn)
          && !/lpReplyThread|thread|format=full|format=raw/i.test(fn.replace(/no thread/gi, ""))
          && /worker: "toni", private: rule\.freeLanes === true \? false : MASKED,\s*instruction: `Each line is one email's sender domain/.test(src)
          && (src.match(/freeLanes:/g) ?? []).length === 1 && /freeLanes: mailbox\.id === "personal"/.test(src);
      },
      "only the personal mailbox may be sorted unmasked on a free lane, from capped previews, and the preview reader must never read a thread"],
    ],
  }],
  ["lib/simone-tools.mjs", {
    why: "Simone can read the owner’s brokerage inbox on the Mac during the owner’s verified temporary grant.",
    invariants: [
      [(src) => /if \(settingProblem\("BROKERAGE_MAILBOX"\)\) return refused/.test(src)
        && /googleAccess\([^\n]+gmail\.readonly", brokerageMailbox\(\)\)/.test(src),
      "the delegated token is read-only and pinned to the read-only brokerage mailbox"],
      [(src) => /if \(!await recheck\(\)\) return refused\("GOOGLE_ACCOUNT_OFF"\);\s*const response = await boundedFetch/.test(src)
        && /return current\.ok && current\.brokerageRead === path/.test(src),
      "the live account gate by the leased Worker tool must reauthorize before the Mac reads mail"],
      [(src) => /url\.origin !== GMAIL_API/.test(src) && /redirect: "manual"/.test(src) && /size > 240_000/.test(src)
        && !/messages\/send|drafts\/send|batchDelete/.test(src),
      "the Mac call stays on Gmail, bounds responses and supports reads only"],
    ],
  }],

  [
    /*
     * ── lp-outcomes.mjs · WHAT ACTUALLY HAPPENED TO EVERY EMAIL TWIN SENT ────
     *
     * ADDED AS A NAMED EXCEPTION RATHER THAN BY LOOSENING THE RULE, which is the whole point of this
     * list existing: the general prohibition is untouched and this one file's narrowness is checked
     * on every build.
     *
     * Replies are read as full threads through the shared LP reader. The Sent Log provides the
     * exact addresses and delivery-status fields identify hard bounces.
     *
     * WHY THE ANSWER MATTERS ENOUGH TO GRANT IT. The Sent Log's Status column has said "sent" on all
     * 571 rows since July — a tracker where every row carries the same value is not tracking
     * anything. Her own Open Items tab flagged it: "Zero hard bounces across 217 pattern-guessed
     * addresses is not plausible." There are 72.
     *
     * WHAT KEEPS IT NARROW, and each of these is asserted below rather than promised.
     */
    "lp-outcomes.mjs",
    {
      why:
        "Reconciles what happened to 571 sent addresses — bounced, replied, asked to be removed — " +
        "against the Sent Log that has recorded 'sent' for every one of them since July. The answer " +
        "lives in bounce reports and reply bodies, which no arrangement of From/To/Date produces, and " +
        "the addresses it matches against come from the spreadsheet rather than from the mail.",
      invariants: [
        // DRY RUN BY DEFAULT. The first thing this does to her spreadsheet should be printable, and
        // a body-reading job that writes on its first run is one nobody reviewed before it ran.
        [(src) => /--commit/.test(src) && /const COMMIT = process\.argv\.includes\("--commit"\)/.test(src),
         "it must require --commit to write anything; without it, it prints what would change and stops"],
        // THE MAILBOX IS NAMED IN THE JWT, so it cannot silently become a different one. The previous
        // attempt routed through the claude.ai connector, which is bound to her PERSONAL account —
        // it searched the wrong mailbox and filed a confident, quiet, wrong answer.
        [(src) => /sub:\s*MAILBOX|sub: *mailbox|"sub":\s*MAILBOX|sub: MAILBOX/.test(src) || /const MAILBOX = /.test(src),
         "the mailbox it impersonates must be a named constant, not inferred from whatever session it finds"],
        [(src) => /scanLpReplies\(/.test(src) && /excerpt: ""/.test(src),
         "read through the shared LP reader and persist only outcome metadata, without excerpts"],
        [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src),
         "make no direct model provider request"],
      ],
    },
  ],
  /*
   * ── lp-bounces.mjs · THE BOUNCE READ FOR THE WEST PEEK MAILBOX (24 Oct 2026) ──
   *
   * "a lot of 2nd emails went out to emails that were already bounced or blocked." It reads ONLY
   * mailer-daemon / postmaster notices (the query names them) and takes the addresses their
   * Final-Recipient / X-Failed-Recipients fields say failed with a 5.x.x code. Content is needed
   * because the failed address is inside the notice, never in From/To/Date.
   */
  [
    "lp-bounces.mjs",
    {
      why:
        "Reads delivery-failure notices only, so Twin's drip and Monique's prospect sequence stop " +
        "writing to an address that has already bounced. The failed address is inside the notice.",
      invariants: [
        [(src) => /const COMMIT = process\.argv\.includes\("--commit"\)/.test(src),
         "it must require --commit to write anything"],
        [(src) => /const MAILBOX = /.test(src) && /accessToken\(creds, "https:\/\/www\.googleapis\.com\/auth\/gmail\.readonly", MAILBOX\)/.test(src),
         "it must read the one named mailbox, read-only"],
        [(src) => /from:mailer-daemon OR from:postmaster/.test(src),
         "it must read delivery-failure notices only, never the rest of the mailbox"],
        [(src) => /slice\(0, ?200_000\)/.test(src),
         "it must bound how much of a message it reads"],
        [(src) => !/writeFileSync\([^)]*(body|raw|msg|message)/i.test(src),
         "it must never write a message to disk — only a list of addresses"],
        [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src),
         "it must send nothing to any model"],
        [(src) => (src.match(/[\w.+'-]+@[\w.-]+\.\w+/g) ?? [])
          .every((a) => /@(?:[\w.-]+\.)?(westpeek\.ventures|sequoiataylor\.com|joinwestpeek\.com|spry\.vc)$/i.test(a)),
         "it must carry no email address at a domain outside our own — the repository is public"],
      ],
    },
  ],
  /*
   * ── lp-positive.mjs · THE LPs WHO SAID YES ──────────────────────────────
   *
   * ADDED AS A NAMED EXCEPTION RATHER THAN BY LOOSENING THE RULE, same as its neighbours. The
   * general prohibition is untouched; this one file's narrowness is asserted on every build.
   *
   * WHY IT NEEDS RAW. She asked for it in these words: "find the ones that either want to have a
   * call with us or keep in touch. all the positive replies." Whether someone wants a call is a
   * statement inside the message. From/To/Date cannot produce it, and neither can a subject line —
   * "Re: Regina — your Swimming with Allocators episode" is identical whether the reply says
   * "happy to connect" or "please remove me".
   *
   * AND IT NEEDS THE DECODED BODY SPECIFICALLY, which is the part the first attempt got wrong. A
   * regex over the RAW message finds nothing when the body is base64 — which, in this mailbox, is
   * a large share of them, because Outlook and several corporate gateways encode by default. That
   * is how a mailbox containing "Happy to connect in the coming weeks" reported zero positive
   * replies: not a crash, a confident wrong answer.
   *
   * THIS ONE PERSISTS A QUOTE, AND THAT IS THE DIFFERENCE FROM ITS NEIGHBOURS. lp-outcomes.mjs
   * writes only addresses the Sent Log already holds. This writes one short sentence per POSITIVE
   * reply, because a list of names without what they said sends her back to the mailbox — which is
   * the work being removed. It is bounded to 220 characters, taken only from replies classified
   * positive, and never from a decline, an autoresponder or an unrelated message. Everything else
   * read is discarded when the process exits.
   *
   * WHAT REACHES THE WORKER: counts. The endpoint refuses any payload containing an `@`, and that
   * guard is not bent — it is simply not in this path. Addresses and quotes live in a file on her
   * Mac and in an email to her own inbox.
   */
  [
    "lp-positive.mjs",
    {
      why:
        "Finds the LPs who want a call or want to keep in touch, out of every reply to the outreach. " +
        "Intent is a statement inside the message; no arrangement of From/To/Date produces it, and a " +
        "subject line reads identically for a yes and a no. Persists one short quote per positive " +
        "reply because a name without what they said sends her back to the mailbox.",
      invariants: [
        // THE MAILBOX IS NAMED IN THE JWT so it cannot silently become a different one. The earlier
        // attempt routed through the claude.ai connector — bound to her PERSONAL account — and
        // reported 3 inbound where the real mailbox held 123.
        [(src) => /const MAILBOX = /.test(src) && /sub:\s*MAILBOX|sub, *$|accessToken\(.*MAILBOX/s.test(src),
         "the mailbox it impersonates must be a named constant, not inferred from whatever session it finds"],
        [(src) => /excerpt\.slice\(0, ?220\)/.test(src) && /excerpt: positive \? record\.excerpt : ""/.test(src),
         "keep excerpts only for positive replies, with a short quote for the tracker"],
        [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src),
         "use the shared free reader, with no direct provider request"],
        // RECALL IS CHECKED AGAINST HER OWN RECORDS, not against itself. A scan that quietly loses a
        // warm LP is worse than no scan, and every other check this file could run is marking its
        // own homework.
        [(src) => /KNOWN_REPLIES/.test(src) && /RECALL_FAILED/.test(src),
         "it must check recall against the owner-supplied list of known replies and fail loudly when it cannot find one"],
        // THE GROUND TRUTH IS NOT IN THE REPOSITORY. Until 5 Oct 2026 the twelve known replies —
        // real LP names and addresses — sat in this file as a literal, in a repository made public
        // the day before. The list is read from her Mac, and no address at a domain outside our
        // own may appear in this file, in code or in comment. A name in a comment is still a name.
        [(src) => /known-replies\.json/.test(src),
         "the owner-supplied list of known replies must be read from her Mac, never carried in the source"],
        [(src) => (src.match(/[\w.+'-]+@[\w.-]+\.\w+/g) ?? [])
          .every((a) => /@(?:[\w.-]+\.)?(westpeek\.ventures|sequoiataylor\.com|joinwestpeek\.com|spry\.vc)$/i.test(a)),
         "it must carry no email address at a domain outside our own — LP identities are confidential and this repository is public"],
        [(src) => /\/threads\/\$\{encodeURIComponent\(id\)\}\?format=full/.test(src) && /readAnyModel/.test(src) && /targetMessageId/.test(src)
          && masksMail(src) && /worker: "monique", private: MASKED, instruction, source: JSON\.stringify\(\{ targetMessageId/.test(src),
         "LP decisions must go through the shared reader with their complete thread and target message, private: MASKED (a free lane only with names masked, rule private-data-routes)"],
        [(src) => /scan\.unread/.test(src) && /LP_REPLY_UNREAD/.test(src) && /receipts\[record.id\]/.test(src),
         "unread LP replies must remain pending, with receipts only for completed reads"],
      ],
    },
  ],
  // Monique reads full threads on the Mac. Only the shared worker router can classify them.
  [
    "interest-ledger.mjs",
    {
      why: "Reads complete brokerage threads to find new buy and sell interest.",
      invariants: [
        [(src) => /sub: brokerageMailbox\(\),/.test(src) && !/sub: (?!brokerageMailbox\(\),)/.test(src),
         "it must impersonate the mailbox named in the JWT"],
        [(src) => /gmail\.readonly/.test(src) && !/gmail\.send|gmail\.compose|gmail\.modify|mail\.google\.com/.test(src),
         "it must hold only the read-only mail scope"],
        [(src) => masksMail(src) && /readAnyModel\(\{ \.\.\.input, deal: true, private: MASKED \}, process\.env/.test(src)
          && !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|api\.cloudflare\.com|openrouter\.ai|spawn\(/i.test(src),
         "model access must go through the shared reader, private: MASKED (whole threads reach a free lane only with names masked, rule private-data-routes)"],
        [(src) => !/boss\.sequoiataylor\.com|\/api\/boss\//.test(src),
         "candidate threads must not be posted to Boss OS"],
      ],
    },
  ],
  [
    "holdings-lookup.mjs",
    {
      why:
        "Answers 'do I have access to <this one named company>' from her own mail. The answer lives " +
        "in prose — someone writing 'we have 40k shares of X available' — and no arrangement of " +
        "From/To/Date can produce it. She types the company; the company IS the search.",
      invariants: [
        // ON DEMAND ONLY. The moment a launchd job runs this, a body-reading tool becomes a
        // scheduled body-reading tool, which is a materially different thing to consent to.
        [(src, ctx) => !ctx.installer.includes("holdings-lookup"),
         "it must not be run by any launch agent — it is a question she asks, not a job that runs"],
        // NOTHING SURVIVES THE PROCESS. No index, no cache, no corpus: the result is printed and
        // the process exits. A file would be a body-derived artefact sitting on disk for ever.
        [(src) => !/writeFile|appendFile|createWriteStream|mkdir\(/.test(src),
         "it must write nothing to disk — the result is printed and the process exits"],
        // ONE COMPANY, NOT A SWEEP. The Gmail query must carry the name she typed.
        [(src) => /\$\{QUERY\}|"\$\{QUERY\}"/.test(src) || /\"\$\{QUERY\}\"/.test(src),
         "its Gmail query must be scoped to the single company she named"],
        /*
         * Nothing content-derived may reach a model. Matched on PROVIDER HOSTS, not on brand names:
         * the first version tested for the word "anthropic" and failed on this file's own usage
         * example, `npm run holdings -- "Anthropic"`. A validator that fires on a doc comment is one
         * that gets switched off.
         */
        [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src),
         "it must send nothing to any model — the matching is her string and a fixed vocabulary"],
      ],
    },
  ],
  /*
   * ── warm-references.mjs · HER OWN WARM LINES, FOR MEETING PREP (owner, 26 Oct 2026) ──
   * Reads HER OWN sent words (quoted text and signature cut, through lp-positive's messageWords) to
   * find the line where she referenced someone's episode or article and its link, and To/Cc headers
   * to know whom it went to. Stores only that one line and the link, per recipient.
   */
  [
    "warm-references.mjs",
    {
      why: "Simone's meeting prep quotes back the exact warm line she sent someone; the line is inside the message.",
      invariants: [
        [(src) => /in:sent/.test(src), "it must search her SENT mail only"],
        [(src) => /quoted: false/.test(src), "it must read her own words, never the quoted thread"],
        [(src) => /metadataHeaders=To&metadataHeaders=Cc/.test(src) && !/metadataHeaders=Subject/.test(src), "its header read must be To and Cc only"],
        [(src) => /ids\.length < 2000/.test(src), "it must bound how many messages it reads"],
      ],
    },
  ],
  /*
   * ── preseed-watch.mjs · MONIQUE'S PRE-SEED WATCH (owner-approved 26 Oct 2026) ──
   * Which company a pitch is about, its sector and round are in the subject and the first line; no
   * arrangement of From/To/Date says "pre-seed". Reads subject and snippet only (never a body),
   * bounded, and keeps company, sector, round, sender and date.
   */
  [
    "preseed-watch.mjs",
    {
      why: "The pre-seed list she asked for needs each pitch's subject and first line; a body is never read.",
      invariants: [
        [(src) => /format=metadata/.test(src) && !/format=full|format=raw|messageWords/.test(src), "it must read metadata and the snippet only, never a body"],
        [(src) => /gmail\.readonly/.test(src), "it must ask for a read-only scope"],
        [(src) => /ids\.length < 1500/.test(src), "it must bound how many messages it reads"],
      ],
    },
  ],
]);

const installer = existsSync(join(ROOT, "scripts/ops/install-agent-launchd.sh"))
  ? read("scripts/ops/install-agent-launchd.sh")
  : "";

/** Metadata readers with their own exact header allowlists. */
const HEADER_READERS = new Map([
  ["pnp-inbox-test.mjs", {
    why: "The weekly Porch & Party inbox test reads where Gmail filed its OWN TEST email: it searches for that run's token and reads only the Subject and labels, never marking, moving or answering it (that would bias the measurement).",
    invariants: [
      [(src) => /new URLSearchParams\(\{ format: "metadata", metadataHeaders: "Subject" \}\)/.test(src) && !/format=full|format=raw|format: "(?:full|raw)"|\.snippet/.test(src), "it must request format=metadata with the Subject header only, never a body, a raw message or a snippet"],
      [(src) => /q: `subject:\$\{token\}`/.test(src), "its search must be scoped to this run's own TEST token"],
      [(src) => (src.match(/\$\{GMAIL\}[^`]*/g) ?? []).every((u) => /^\$\{GMAIL\}\/(?:profile$|messages\?|messages\/\$\{encodeURIComponent\(m\.id\)\}\?)/.test(u)) && !/\/(?:modify|batchModify|trash|untrash|drafts|labels)\b|messages\/send/.test(src), "its only Gmail calls are the profile, the search and one message read: it never marks, moves, sends or answers"],
      [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src), "nothing it reads from Gmail may reach a model host"],
    ],
  }],
  ["rainmaker-repliers.mjs", {
    why: "RR repliers require message references as well as From; reads only those four metadata headers through the existing read-only token tooling.",
    invariants: [[rainmakerHeaderOnly, "RR reads must remain metadata-only with exactly From, Message-ID, In-Reply-To and References, and never send or reach a model"]],
  }],
  ["lib/duty-kit.mjs", {
    why: "The shared duty kit has a metadata-only reader for operational evidence probes.",
    invariants: [
      [(src) => /format=metadata/.test(src) && /metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date/.test(src), "it must request format=metadata with exactly From, Subject and Date"],
      [(src) => !/format=full|"format", "full"|format=raw|"format", "raw"|\.snippet/.test(src), "it must never request a body, a raw message or a snippet"],
      [(src) => !/gmail\.modify|gmail\.send|gmail\.compose|mail\.google\.com|\/send\b/.test(src), "it must hold no scope and call no endpoint that writes or sends"],
      [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src), "nothing it reads from Gmail may reach a model host"],
    ],
  }],
]);

/**
 * DRAFT WRITERS (22 Oct 2026). Monique's follow-up drafts for the positive replies Sequoia has not
 * answered — owner-approved: "a DRAFT follow-up for each placed in her Gmail Drafts … Never sends."
 * gmail.compose is the scope drafts need, and compose ALSO permits sending, so the narrowness is
 * asserted here: drafts only, no send endpoint, and reads complete threads through the LP reader.
 */
const DRAFT_WRITERS = new Map([
  ["lp-followups.mjs", {
    why: "Places one draft per unanswered positive reply in her own Drafts; she sends or labels pass.",
    invariants: [
      [(src) => /const MAILBOX = /.test(src) && /sub: MAILBOX/.test(src), "the mailbox it impersonates must be a named constant in the JWT's sub claim"],
      [(src) => /\/drafts`/.test(src), "it must write through the drafts endpoint"],
      [(src) => !/drafts\/send|messages\/send|\/send[`"']|gmail\.send|gmail\.modify|mail\.google\.com/.test(src), "it must never call a send endpoint or hold a send/modify scope — drafts only"],
      [(src) => !/format=full|"format", "full"|format=raw|"format", "raw"|\.snippet/.test(src), "content reads must use the existing LP read-only client"],
      [(src) => /classifyReply\(target, thread, process\.env, reader\)/.test(src)
        && masksMail(src) && /export const privateRead = \(input, env, deps\) => readAnyModel\(\{ \.\.\.input, private: MASKED \}, env, undefined, deps\);/.test(src)
        && /reader = privateRead/.test(src)
        && !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|api\.cloudflare\.com|openrouter\.ai|spawn(Sync)?\(/i.test(src),
        "reply meaning must use the shared model reader, private: MASKED (a free lane only with names masked, rule private-data-routes), without direct provider or CLI calls"],
      [(src) => /export function draftBody/.test(src), "the draft body must be a fixed template in code (draftBody)"],
    ],
  }],
]);

/**
 * THE PROSPECT SENDER (owner, 23 Oct 2026, ruling 11: "those need to be going out regularly"). It
 * sends — that is its job — so it is held narrower than a draft writer in every other respect:
 * headers only, the West Peek mailbox pinned in the JWT, only what the Boss OS plan returns (which
 * refuses without her approved template), dry-run unless --live, no model.
 */
const PROSPECT_SENDERS = new Map([
  ["lp-prospects.mjs", {
    why: "Sends the soft prospect email she approved, and its follow-ups (four emails at most), under the outreach brakes.",
    invariants: [
      [(src) => /const MAILBOX = "[^"]+@westpeek\.ventures"/.test(src) && /sub: MAILBOX/.test(src), "the mailbox must be the pinned westpeek.ventures constant in the JWT's sub claim"],
      [(src) => /gmail\.compose/.test(src) && !/gmail\.send|gmail\.modify|mail\.google\.com/.test(src), "compose and nothing wider"],
      [(src) => !/format=full|"format", "full"|format=raw|"format", "raw"|\.snippet/.test(src), "it reads headers only — replies are read by lp-positive.mjs, the content exception"],
      [(src) => /api\.get\("\/lp\/prospects\/plan"\)/.test(src) && /for \(const s of plan\.sends\)/.test(src), "it sends only what the Boss OS plan returns"],
      [(src) => /const LIVE = process\.argv\.includes\("--live"\)/.test(src) && /!LIVE \|\| plan\.dryRun/.test(src), "nothing is sent without --live and live outreach sending"],
      [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src) && !/spawn(Sync)?\(/.test(src), "no model sees a name"],
    ],
  }],
  // THE ONE-LIST LP EMAILS (owner, 15 Nov 2026): the four emails she approved, to her private list.
  ["lp8-drip.mjs", {
    why: "Sends the four LP emails she approved to her one private list, only while the list's approved flag is true.",
    invariants: [
      [(src) => /const MAILBOX = "[^"]+@westpeek\.ventures"/.test(src) && /from: MAILBOX/.test(src) && /await import\("\.\/lp-prospects\.mjs"\)/.test(src) && !/\bsub:/.test(src), "it sends only as the pinned westpeek.ventures mailbox, through lp-prospects.mjs's token (no JWT of its own)"],
      [(src) => !/gmail\.send|gmail\.modify|mail\.google\.com/.test(src), "compose and nothing wider"],
      [(src) => !/format=full|"format", "full"|format=raw|"format", "raw"|\.snippet/.test(src), "it reads headers and message ids only"],
      [(src) => /plan\.approved !== true/.test(src) && /if \(dry\) \{[\s\S]*?return 0;[\s\S]*messages\/send/.test(src), "nothing is sent unless the plan is approved, and a dry run returns before any send"],
      [(src) => !/api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|openrouter\.ai/i.test(src) && !/spawn(Sync)?\(/.test(src), "it has no direct model provider or subprocess"],
    ],
  }],
]);

/**
 * THE INBOX CLEAN-OUT (owner, 29 Nov 2026: "clean out my inbox daily and divide things into labels"; her yes to
 * the label permission). It holds gmail.modify, which could trash, mark read or send, so it is held narrower than
 * anything else here: ONE write call with exactly two shapes (archive = remove INBOX + add one Tidy/ label, and
 * its undo), labels created only under Tidy/, reads through Toni's read-only reader with headers and the
 * snippet, never a body, and its token read by no other file in the repository (checked below).
 */
/**
 * MAILBOX KEY MAKERS (owner, 11 Dec 2026: "u should be able to send from any one of our accounts"). Makes a
 * gmail.modify key for one of her mailboxes after her own Allow click; it reads nothing but the mailbox's
 * address, to prove the key, and sends nothing itself.
 */
const KEY_MAKERS = new Map([
  ["gmail-key.mjs", {
    why: "Makes a send key for one of her mailboxes after her Allow click; reads only the mailbox address.",
    invariants: [
      [(src) => (src.match(/gmail\.googleapis\.com[^"`']*/g) ?? []).every((u) => u === "gmail.googleapis.com/gmail/v1/users/me/profile"), "the only Gmail call is the profile (the mailbox address)"],
      [(src) => !/messages\/send|\/messages|\/threads|\/drafts/.test(src), "it reads and sends no mail"],
      [(src) => /prompt: "select_account consent"/.test(src) && /code_challenge_method: "S256"/.test(src) && /q\.get\("state"\) !== state/.test(src), "the key exists only after her consent, with PKCE and a checked state"],
      [(src) => !src.split("\n").some((l) => /console\.\w+\(/.test(l) && /\btok\.|clientSecret|verifier|q\.get\("code"\)/.test(l)), "no token, code or secret is printed"],
    ],
  }],
]);

const LABEL_FILERS = new Map([
  ["inbox-tidy.mjs", {
    why: "Archives her personal inbox under Tidy/ labels, with a ledger and an undo; never deletes, trashes, sends or marks read.",
    invariants: [
      [(src) => /export const MODIFY = "https:\/\/www\.googleapis\.com\/auth\/gmail\.modify"/.test(src) && !/gmail\.send|gmail\.compose|mail\.google\.com/.test(src),
       "gmail.modify and nothing wider"],
      [(src) => /if \(shape === "archive"\) return \{ addLabelIds: \[labelId\], removeLabelIds: \["INBOX"\] \};/.test(src)
        && /if \(shape === "undo"\) return \{ addLabelIds: \["INBOX"\], removeLabelIds: \[labelId\] \};/.test(src)
        && /if \(!tidyIds\?\.has\?\.\(labelId\)\) throw/.test(src),
       "its writes are exactly archive and undo, under a Tidy/ label only"],
      [(src) => (src.match(/method: "POST"/g) ?? []).length === 3 && /\$\{API\}\/messages\/batchModify`/.test(src)
        && !/\/trash|\/untrash|batchDelete|\/send\b|drafts|threads\/[^`"']*\/modify|messages\/[^`"']*\/modify|method: "DELETE"|method: "PUT"|method: "PATCH"/.test(src),
       "three POSTs only (the token refresh, label create, batchModify) and no trash, delete, send, draft or other modify endpoint"],
      [(src) => /const THREAD_FIELDS = "format=metadata&metadataHeaders=From&metadataHeaders=List-Id&metadataHeaders=Subject"/.test(src)
        && !/format=full|"format", "full"|format=raw|"format", "raw"/.test(src) && /import \{ personalToken, readGmailJson \} from "\.\/lib\/toni-mail\.mjs"/.test(src),
       "reads go through Toni's read-only reader, From, List-Id and Subject plus the snippet, never a body"],
      [(src) => /if \(mode === "live" && !live\) throw new TidyStop\("TIDY_NOT_LIVE"/.test(src) && /live = \(await isLive\(\)\) === true/.test(src), "live mode needs the Boss OS inbox_tidy_live setting to be exactly true (an unreadable setting is a dry run)"],
    ],
  }],
]);

/**
 * TIDY_GMAIL_REFRESH_TOKEN (gmail.modify) is read only by the clean-out and its grant.
 * scripts/vault/cloudflare-mapping.json names it only to hold it OFF the Boss OS Worker (not_synced):
 * the vault gate refuses to sync while any vault key is unclassified, so the name must appear there.
 * src/shared/boss/schedule/manifest.json may name it ONLY in the inbox-tidy container row's trigger.secrets
 * allowlist (checked below) so boss-jobs-runner hands it to inbox-tidy's container and no other job.
 */
const TIDY_TOKEN_READERS = new Set(["scripts/ops/inbox-tidy.mjs", "scripts/ops/gmail-grant-tidy.mjs", "scripts/validate/gmail-metadata-only.mjs", "scripts/vault/cloudflare-mapping.json", "src/shared/boss/schedule/manifest.json"]);
{
  const walk = (dir, out = []) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel, out); else if (/\.(mjs|js|ts|tsx|sh|json|toml)$/.test(e.name)) out.push(rel);
    }
    return out;
  };
  const readers = [...walk("scripts"), ...walk("src")].filter((f) => read(f).includes("TIDY_GMAIL_REFRESH_TOKEN"));
  for (const f of readers) if (!TIDY_TOKEN_READERS.has(f)) bad(`${f}: reads TIDY_GMAIL_REFRESH_TOKEN (gmail.modify). Only the inbox clean-out and its grant may.`);
  const sched = JSON.parse(read("src/shared/boss/schedule/manifest.json"));
  const badRows = (sched.rows ?? []).filter((r) => r.id !== "inbox-tidy" && JSON.stringify(r).includes("TIDY_GMAIL_REFRESH_TOKEN")).map((r) => r.id);
  if (badRows.length) bad(`src/shared/boss/schedule/manifest.json: TIDY_GMAIL_REFRESH_TOKEN may appear only on the inbox-tidy row, not ${badRows.join(", ")}.`);
  const cfMap = JSON.parse(read("scripts/vault/cloudflare-mapping.json"));
  if ((cfMap.secret_names ?? []).includes("TIDY_GMAIL_REFRESH_TOKEN") || !cfMap.not_synced?.TIDY_GMAIL_REFRESH_TOKEN) {
    bad("scripts/vault/cloudflare-mapping.json: TIDY_GMAIL_REFRESH_TOKEN (gmail.modify) must sit in not_synced, never secret_names — the Boss OS Worker never holds it.");
  }
  if (existsSync(join(ROOT, "scripts/ops/inbox-tidy.mjs")) && !readers.includes("scripts/ops/inbox-tidy.mjs")) bad("scripts/ops/inbox-tidy.mjs no longer names its token — this check is watching an empty room.");
}

for (const f of callers) {
  const src = read(`scripts/ops/${f}`);
  const narrow = HEADER_READERS.get(f) ?? DRAFT_WRITERS.get(f) ?? PROSPECT_SENDERS.get(f) ?? LABEL_FILERS.get(f) ?? KEY_MAKERS.get(f);
  if (narrow) {
    for (const [holds, why] of narrow.invariants) if (!holds(src)) bad(`${f}: ${why}.\n      Why it was granted: ${narrow.why}`);
    continue;
  }
  const exception = CONTENT_EXCEPTIONS.get(f);
  if (exception) {
    // Read-only is not negotiable even for an exception: content may be read, never written or sent.
    if (!/gmail\.readonly/.test(src)) bad(`${f}: MISSING — asks for a read-only scope`);
    for (const [re, why] of MUST_NOT.filter(([r]) => /modify|send|mail\.google/.test(String(r)))) {
      if (re.test(src)) bad(`${f}: FORBIDDEN — ${why}`);
    }
    for (const [holds, why] of exception.invariants) {
      if (!holds(src, { installer })) {
        bad(`${f}: the content exception no longer holds — ${why}.\n      Why it was granted: ${exception.why}`);
      }
    }
    continue;
  }
  for (const [re, why] of MUST) if (!re.test(src)) bad(`${f}: MISSING — ${why}`);
  for (const [re, why] of MUST_NOT) if (re.test(src)) bad(`${f}: FORBIDDEN — ${why}`);
}

// ─── 2. The KDP exception, held narrow ───────────────────────────────────────
//
// Named here so the exception is a reviewable object rather than an absence. If any of these stops
// being true, the exception has quietly widened into a general mailbox read and the build says so.

const KDP_PROMPT = "scripts/ops/kdp-watch-prompt.md";
const KDP_REPORT = "scripts/ops/kdp-report.mjs";

if (existsSync(join(ROOT, KDP_PROMPT))) {
  const prompt = read(KDP_PROMPT);

  // The search must stay scoped to this case and these senders. A prompt that told the run to read
  // "recent mail" would be a general mailbox read wearing a case number.
  if (!/Case #51496198/.test(prompt) || !/kdp-support@amazon\.com|"Kindle Direct"/.test(prompt)) {
    bad(`${KDP_PROMPT}: the mail search is no longer scoped to the KDP case and its senders.`);
  }
  if (/\bin:anywhere\b|newer_than:\d+y|\ball mail\b/i.test(prompt)) {
    bad(`${KDP_PROMPT}: the search has widened beyond the case — that is a general mailbox read.`);
  }
  // Bodies are read on her Mac and must not be posted back.
  if (!/NEVER QUOTE THE MAIL/.test(prompt)) {
    bad(`${KDP_PROMPT}: the instruction never to quote the mail has been removed. Determinations describe; they never reproduce.`);
  }
  if (!/refuses.*'@'|containing an `@`/.test(prompt)) {
    bad(`${KDP_PROMPT}: no longer states that Boss OS refuses a determination containing an address.`);
  }
} else {
  bad(`${KDP_PROMPT} is missing — the exception's narrowness cannot be checked, so it cannot be permitted.`);
}

if (existsSync(join(ROOT, KDP_REPORT))) {
  const report = read(KDP_REPORT);
  // THE REPORTER MUST STAY BLIND. It posts a file the local run wrote; the day it acquires a Gmail
  // call of its own, mail contents are one refactor away from the cloud.
  if (/gmail\.googleapis\.com|gmail\.readonly/.test(report)) {
    bad(`${KDP_REPORT}: the reporter now calls Gmail directly. It must only post the determination file.`);
  }
  if (!/includes\("@"\)/.test(report)) {
    bad(`${KDP_REPORT}: the local refusal of an address in the determination has been removed.`);
  }
} else {
  bad(`${KDP_REPORT} is missing — nothing carries the determination, so the watcher reports into a log file again.`);
}

// ─── 3. Monique's mailbox sweep, held narrow the same way ────────────────────
//
// 0204. The "missed connections" feature — an old buyer asked about a company, later mail shows
// somebody has access to it, nothing connected the two. It genuinely needs subjects and bodies:
// no arrangement of From/To/Date can tell you what two people were talking about.
//
// IT IS NOT A `CONTENT_EXCEPTIONS` ENTRY, AND THAT IS THE POINT OF HOW IT WAS BUILT. The obvious
// implementation was a `format=full` extractor in scripts/ops, which would have meant adding a
// second entry to the list above and widening the class of thing this repository is allowed to do.
// Instead it runs the KDP way: `claude -p` on her Mac, through the Gmail connector she is already
// signed into. THIS REPOSITORY ACQUIRES NO SECOND BODY-READING API CALLER, the rule for everyone
// else is unchanged, and the guard below is what keeps that true.
//
// A narrow exception that is not held narrow is just a hole, so each of these is checked rather
// than trusted.

const MBX_PROMPT = "scripts/ops/mailbox-sweep-prompt.md";
const MBX_REPORT = "scripts/ops/mailbox-report.mjs";
const MBX_SWEEP = "scripts/ops/mailbox-sweep.sh";

if (existsSync(join(ROOT, MBX_PROMPT))) {
  const prompt = read(MBX_PROMPT);

  // Bodies are read on her Mac and must not be posted back. This is the same instruction the KDP
  // prompt carries and it is checked by the same literal string on purpose: one vocabulary.
  if (!/NEVER QUOTE THE MAIL/.test(prompt)) {
    bad(`${MBX_PROMPT}: the instruction never to quote the mail has been removed. Findings describe; they never reproduce.`);
  }
  // Identity is code names or nothing. A prompt that stopped saying so would produce a leak the
  // reporter would then refuse — loudly, but only after the run had spent its money.
  if (!/MAP\.json/.test(prompt) || !/code name/i.test(prompt)) {
    bad(`${MBX_PROMPT}: no longer requires every person to be named by their code name from MAP.json.`);
  }
  if (!/not in the map, that person is not eligible/i.test(prompt)) {
    bad(`${MBX_PROMPT}: the rule that an unmapped address is skipped rather than named has been removed.`);
  }
  if (!/refuses/i.test(prompt) || !/`@`/.test(prompt)) {
    bad(`${MBX_PROMPT}: no longer states that Boss OS refuses a finding containing an address.`);
  }
  // ONE FILE, IN ONE PLACE. A sweep free to write anywhere is a body-derived corpus on her disk.
  if (!/Write \*\*exactly one file\*\*/.test(prompt) || !/~\/\.boss-os\/mailbox\/findings\.json/.test(prompt)) {
    bad(`${MBX_PROMPT}: the single-output-file rule is gone. A sweep that may write anywhere builds a corpus out of her mail.`);
  }
  // Read-only. The connector can send mail; this job must never be the thing that does.
  if (!/read-only/i.test(prompt)) {
    bad(`${MBX_PROMPT}: no longer states that the Gmail scope here is read-only.`);
  }
} else {
  bad(`${MBX_PROMPT} is missing — the exception's narrowness cannot be checked, so it cannot be permitted.`);
}

if (existsSync(join(ROOT, MBX_REPORT))) {
  const report = read(MBX_REPORT);
  // THE REPORTER MUST STAY BLIND, exactly as the KDP one does. The day it acquires a Gmail call of
  // its own, mail contents are one refactor away from the cloud.
  if (/gmail\.googleapis\.com|gmail\.readonly/.test(report)) {
    bad(`${MBX_REPORT}: the reporter now calls Gmail directly. It must only post the findings file the local run wrote.`);
  }
  if (!/includes\("@"\)/.test(report)) {
    bad(`${MBX_REPORT}: the local refusal of an address in a finding has been removed.`);
  }
  // The whole batch, not the offending row. A partial send reports success on a leaking run.
  if (!/THE WHOLE BATCH/.test(report)) {
    bad(`${MBX_REPORT}: no longer refuses the WHOLE batch on one address. A partial send ships part of a leak and reports success.`);
  }
} else {
  bad(`${MBX_REPORT} is missing — nothing carries the findings, so the sweep reports into a log file.`);
}

if (existsSync(join(ROOT, MBX_SWEEP))) {
  const sweep = read(MBX_SWEEP);
  if (/gmail\.googleapis\.com/.test(sweep)) {
    bad(`${MBX_SWEEP}: the sweep now calls the Gmail API from this repository. It must read through the local connector only.`);
  }
  // Without the map there is no sweep. A degraded run would have to invent names or use addresses.
  if (!/NO_CONTACT_MAP/.test(sweep)) {
    bad(`${MBX_SWEEP}: the hard stop for a missing contact map is gone. Without it a run must either invent code names or use real addresses.`);
  }
  // A named model, matching the duty row. `claude -p` with no --model is what cost $3.88 once.
  if (!/--model/.test(sweep)) {
    bad(`${MBX_SWEEP}: no longer names a model, so it inherits the most expensive one available.`);
  }
} else {
  bad(`${MBX_SWEEP} is missing — the duty names it as its executor and nothing would run.`);
}

if (fail) {
  console.error("\nGMAIL SCAN FAILED");
  console.error("The privacy claim is what the request ASKS FOR, not something applied to the answer");
  console.error("afterwards. Either narrow the request, or come and change this file deliberately.");
  process.exit(1);
}

for (const f of [...HEADER_READERS.keys(), ...DRAFT_WRITERS.keys(), ...KEY_MAKERS.keys()]) {
  if (!callers.includes(f)) bad(`${f} is named as a narrow Gmail caller and no longer calls Gmail — remove the entry or restore the file.`);
}
const metadataOnly = callers.filter((f) => !CONTENT_EXCEPTIONS.has(f) && !HEADER_READERS.has(f) && !DRAFT_WRITERS.has(f) && !LABEL_FILERS.has(f) && !KEY_MAKERS.has(f));
console.log(
  `GMAIL SCAN PASSED: ${callers.length} Gmail caller(s) in scripts/ops. ` +
  `${metadataOnly.length} request headers only (${metadataOnly.join(", ")}); ` +
  `${callers.length - metadataOnly.length} named content exception(s) still narrow; ` +
  "and the two connector-based jobs — Simone's KDP case watch and Monique's mailbox " +
  "sweep — do so only inside the local run, never through this repository.",
);
