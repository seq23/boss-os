// Numbers SHAPED like an ID, a card or a bank account are blanked before a free lane reads them, and never put
// back (1 Jan 2027). Shape and what stands right beside them only (a checksum, an "account" or "shares" label):
// nothing here decides what a writer meant, and where a shape could be either, it is blanked. The two shared doors
// call this: a source read (router/freeModel.ts readFreeLane) and a routed call on a free model (router/index.ts).
// Every repeat is bounded, so a very long text cannot hang. No imports: the router loads it on every call.

const REMOVED = "[number removed]";

/** Keys whose values are machine ids an answer is checked against. */
const ID_KEYS = new Set(["id", "targets", "threadId", "targetMessageId", "messageId", "internalDate"]);

/** Blank space between the parts of one number: any whitespace, invisible characters, or a quoted mail's ">". */
const WS = "(?:[\\s\\u00AD\\u200B-\\u200D\\u2060\\uFEFF]|(?<=\\n)>{1,4})";
const DASH_OR_DOT = "[\\p{Pd}\\u2212.\\u00B7\\u2022\\u2027\\u2219\\u22C5]";
/** What may stand between the parts of one number: any dash or dot, spaced or not, or a run of blank space. */
const SEP = `(?:${WS}{0,40}${DASH_OR_DOT}${WS}{0,40}|${WS}{1,40})`;
// An SSN or a card is also written with a slash, underscore or comma, or encoded inside a link.
const SPLIT = `(?:${SEP}|${WS}{0,4}[\\/\\u2044\\u2215_,]${WS}{0,4}|%20|%2[CDF]|%5F|\\+)`;
const YEAR = "(?:19|20)\\d{2}";
const MONTH = "(?:0?[1-9]|1[0-2])";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
// A currency code or sign with a figure after it (or a blanked-out amount) opens the next amount, not this one's.
const AMOUNT_MARK = "(?:(?:USD|EUR|GBP|CAD|AUD|CHF|JPY)(?!\\p{L})|[A-Z]{0,3}[$€£]|[:=~+(\\[|*/\\p{Pd}\\u2212])";
const OPENS_AMOUNT = `(?:${WS}{0,40}${AMOUNT_MARK}){0,4}${WS}{0,40}\\.?[\\d\\u0001]`;
const UNITS = `(?:shares?|units|options|warrants|RSUs?|dollars|euros|pounds)(?!\\p{L})|(?:(?:USD|EUR|GBP|CAD|AUD|CHF|JPY)(?!\\p{L})|[$€£])(?!${OPENS_AMOUNT})`;

// A phone in the 3-3-4 form, dashed, dotted or spaced.
const PHONES = [
  `(?<![\\d.-])(?:1${DASH_OR_DOT})?\\d{3}${DASH_OR_DOT}\\d{3}${DASH_OR_DOT}\\d{4}(?!\\d|${SEP}\\d)`,
  `(?<![\\d.-])(?:1 )?(?:\\([2-9]\\d{2}\\) ?|[2-9]\\d{2} )[2-9]\\d{2}[ .\\p{Pd}]\\d{4}(?!\\d|${SEP}\\d)`,
];

// Read first at each place, and left as they are: links, machine ids, money and share counts, dates, runs of years,
// phone numbers and ZIP+4. A phone written with spaces is one only in the 3-3-4 form with a real area and exchange.
const KEPT = [
  "https?://\\S+",
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
  "(?:[$€£]|\\b(?:USD|EUR|GBP))\\s?\\d+(?:[,.]\\d+| \\d{3}(?!\\d))*",
  "\\b(?:shares?(?: count| outstanding)?|units)\\s?[:=]\\s?[1-9]\\d*",
  "(?<![\\d.,])\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?",
  `(?<![\\d.,])(?:[1-9]\\d{0,2}(?: \\d{3}){1,6}|[1-9]\\d*(?:\\.\\d+)?)(?=[ \\t]{0,2}(?:(?:common|preferred|ordinary|restricted)[ \\t])?(?:${UNITS}))`,
  `(?<!\\d)${YEAR}${SEP}${MONTH}${SEP}${DAY}(?!\\d)`,
  `(?<!\\d)${DAY}${DASH_OR_DOT}${DAY}${DASH_OR_DOT}${YEAR}(?!\\d)`,
  `(?<!\\d)${YEAR}(?:(?:${SEP}|\\s{0,4}[,/]\\s{0,4})${YEAR}){1,40}(?!\\d|${SEP}\\d)`,
  "(?<![\\d.,])\\d+\\.\\d{1,2}(?!\\d|[.-]\\d)",
  ...PHONES,
  `(?<![\\d.-])\\d{5}-\\d{4}(?!\\d|${SEP}\\d)`,
];
// A "+" number is a phone only up to the fifteen digits a phone can have.
const PHONE = "\\+\\d{1,3}(?:[ .-]?\\(?\\d{1,4}\\)?){2,5}";

// A letter or underscore may touch the front of a number written in parts ("SSN000-12-3456").
const FRONT = "(?<![\\p{N}$€£]|\\d[.,])";
const IBAN = `(?<![\\p{L}\\p{N}])[A-Za-z]{2}\\d{2}(?:${SEP}?[A-Za-z0-9]{4}){2,7}(?:${SEP}?[A-Za-z0-9]{1,3})?(?![\\p{L}\\p{N}])`;
// Cards and accounts in groups, however uneven: nine digits or more in all.
const GROUPED = `${FRONT}\\d{3,}(?:${SEP}\\d{3,}){1,40}(?:${SEP}\\d{1,4})?(?!\\p{N})`;
// Eight digits or more unbroken. A label may touch it ("acct12345678"); a machine id may not ("tsk_123456789").
const RUN = "(?=\\d)(?<![\\p{N}$€£_]\\p{L}*|\\d[.,])\\d{8,}(?![\\p{L}\\p{N}_]|[.,]\\d)";

const NUMBERS = new RegExp(`(?<kept>${KEPT.join("|")})|(?<phone>${PHONE})|(?<iban>${IBAN})|(?<grouped>${GROUPED})|${RUN}`, "gu");

// Blanked wherever they stand, a link or a "kept" shape included.
const SSN = new RegExp(`${FRONT}\\d{3}${SPLIT}\\d{2}${SPLIT}\\d{4}(?!\\p{N})`, "gu");
const EIN = new RegExp(`${FRONT}\\d{2}${WS}{0,4}[\\p{Pd}\\u2212\\/\\u2044\\u2215_,]${WS}{0,4}\\d{7}(?!\\p{N})`, "gu");
// A card by its grouping (4-4-4-4, 4-6-5, 4-6-4), whatever the checksum says.
const CARD_GROUPS = new RegExp(`(?<!\\d)(?:\\d{4}(?:${SPLIT}\\d{4}){3}(?:${SPLIT}\\d{3})?|3\\d{3}${SPLIT}\\d{6}${SPLIT}\\d{4,5})(?!\\d)`, "gu");
// Any other grouping of 13 to 19 digits, when the card checksum holds. One kind of separator all through (a list
// that mixes them is a row, not a card), and no space after a comma (that is a list).
const ONE_KIND = [
  `${WS}{1,40}`,
  `${WS}{0,40}${DASH_OR_DOT}${WS}{0,40}`,
  `${WS}{0,4}[\\/\\u2044\\u2215_]${WS}{0,4}`,
  ",",
  "%20|%2[CDF]|%5F|\\+",
];
const CARD_DIGITS = ONE_KIND.map((sep) => new RegExp(`(?<!\\d)[2-6]\\d{3}(?:(?:${sep})?\\d){9,15}(?!\\d)`, "gu"));

// The words that call a number an account, card or ID.
const LABEL = "(?:acct|account|(?<!\\p{L})(?:a\\/c|routing|aba|iban|card|ssn|social(?: security)?|ein|tin|tax[ _-]?id))s?";

// Dates, money and a phone that follows a date or a ZIP: a row of a statement or an address. The two loose rules
// (digits in groups, and the checksum) never join digits across one.
const A_DATE = `(?:${YEAR}[-/.]${MONTH}[-/.]${DAY}|${DAY}[-/.]${DAY}[-/.]${YEAR})`;
const AFTER_DATE_OR_ZIP = `(?<=(?:${A_DATE}|(?<![\\d.-])\\d{5}(?:-\\d{4})?),?[ \\t]{1,3})`;
// More ordinary things: each is left only when it cannot be an account, card or ID. A label right before it
// ("account", "card", "ssn") always wins, so it is blanked as before.
const NOT_LABELLED = `(?<!${LABEL}\\D{0,80})`;
const NANP = "[2-9]\\d{2}[ .\\p{Pd}\\u2212][2-9]\\d{2}[ .\\p{Pd}\\u2212]\\d{4}";
const A_PHONE = `(?:1[ .\\p{Pd}])?(?:\\([2-9]\\d{2}\\) ?[2-9]\\d{2}[ .\\p{Pd}\\u2212]\\d{4}|${NANP})`;
// Two phones or more in a row: twenty digits at least, longer than any card or account.
const PHONE_ROW = `(?<![\\d.\\p{Pd}])(?=\\(?\\d)(?<!\\d{3}${SEP})${NOT_LABELLED}${A_PHONE}(?:(?:${WS}{0,3}${DASH_OR_DOT}${WS}{0,3}|${WS}{1,3})${A_PHONE}){1,40}(?!\\d|${SEP}\\d)`;
// A dashed or dotted phone on the line under a ZIP.
const UNDER_ZIP = `(?<=(?<![\\d.-])${NOT_LABELLED}\\d{5}(?:-\\d{4})?,?[ \\t]{0,3}\\r?\\n[ \\t]{0,3})(?:1${DASH_OR_DOT})?[2-9]\\d{2}${DASH_OR_DOT}[2-9]\\d{2}${DASH_OR_DOT}\\d{4}(?!\\d|${SEP}\\d)`;
// Unbroken digits the word right before them names: ten called a phone, twelve called a tracking number.
const SAID = "(?: {0,3}(?:(?:numbers?|num|no|id)(?!\\p{L})|#))?(?: {1,3}is(?!\\p{L}))?[ \\t]{0,3}[:#.]?[ \\t]{0,3}";
const ENDS = "(?![\\p{L}\\p{N}_]|[.,]\\d|[ \\t.\\p{Pd}]{1,3}\\d)";
const NAMED_PHONE = `(?<=${NOT_LABELLED}(?<!\\p{L})(?:phone|telephone|tel|mobile|cell|fax|call (?:me|us)(?: at)?)${SAID})1?[2-9]\\d{2}[2-9]\\d{6}${ENDS}`;
const TRACKING = `(?<=${NOT_LABELLED}(?<!\\p{L})tracking${SAID})\\d{12}${ENDS}`;
const ROW_PARTS = new RegExp(
  [
    `(?<!\\d[-/.]?)${A_DATE}(?![-/.]?\\d)`,
    "(?<![\\d.,])\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?(?![\\d]|[.,]\\d)",
    "(?<![\\d.])\\d+\\.\\d{2}(?!\\d|\\.\\d)",
    `${AFTER_DATE_OR_ZIP}(?:${PHONES.join("|")})`,
    PHONE_ROW,
    UNDER_ZIP,
    `(?=\\d)(?:${NAMED_PHONE}|${TRACKING})`,
  ].join("|"),
  "giu",
);

// Six digits or more that the words right beside them call an account, card or ID. A date is not one.
// Between the label and its number: "number", "no", "ending in", "is", punctuation or a bracket.
const NAMED = "(?:[ _-]{0,4}(?:numbers?|num|nbr|no|id|ending(?: in)?)(?!\\p{L}))?(?: {0,4}is(?!\\p{L}))?(?:[\\s_:#=.([\"'\\p{Pd}\\/|*]|%20|%3D|\\+){0,6}(?:[Xx*\\u2022]{2,20}[\\p{Pd} ]{0,2})?";
// Or "account number", then a few words on the same line, then "is" or a colon.
const WORDED = "[ _-]{0,4}(?:numbers?(?!\\p{L})|no\\.|#)[^\\d\\n]{0,40}(?:(?<!\\p{L})is(?!\\p{L})|[:=#])[\\s\"'([]{0,6}";
const FILL = `(?:${NAMED}|${WORDED})`;
const NOT_A_DATE = `(?!${YEAR}[-/.]\\d{1,2}[-/.]\\d|\\d{1,2}[-/.]\\d{1,2}[-/.]${YEAR})`;
// After a label, digits in spaced groups (pairs too, and an EIN written with a space) are one number.
const AFTER_LABEL = "(?:\\d{2}[ .]\\d{7}(?!\\d)|\\d{2,6}(?: \\d{2,6}){1,8}(?!\\d)|\\d+(?:[\\p{Pd}\\/_]\\d+){0,6})";
const LABELLED = new RegExp(`(?=\\d)(?<=${LABEL}${FILL})${NOT_A_DATE}${AFTER_LABEL}`, "giu");
// With no "number" word the gap is looser, so only a plain unbroken number counts (a phone or an amount is
// not blanked by it), and a "shares" or units word beside it still wins.
const COUNTED = "(?<!\\p{L})(?:shares?|units|options|warrants|RSUs?)";
const FAR = "(?<!socials?)(?= {0,4}\\(| {1,4}(?:at|with|for|in)(?!\\p{L}))[^\\d\\n]{0,40}" + `(?<!${COUNTED} {0,3})` + "(?:(?<!\\p{L})is(?!\\p{L})|[:=#])[\\s\"'([]{0,6}";
const LABELLED_FAR = new RegExp(`(?=\\d)(?<=${LABEL}${FAR})(?<!\\d)\\d{6,17}(?![\\p{N}\\p{L}_]|[ .,\\p{Pd}\\/]\\d)(?!(?<!\\d{8})\\s?(?:${UNITS}))`, "giu");
const SAID_AFTER = /(?<!\d)(?:\d{5}-\d{4}|\d{6,17})(?= {0,4}(?:is (?:my|the|our|your|his|her) (?:\p{L}{1,20} ){0,3}|\((?:(?:my|the|our|your|his|her) )?(?:(?:bank|checking|savings) )?)(?:account|acct|ssn|social security|itin|ein(?!\p{L})|tax id))/giu;

// After a label with no "number" word, an amount (two decimals, a currency or units word) and a phone are not
// the account: "balance in account: 125000.50", "account is 901-555-0142".
const SAYS_NUMBER = /(?:(?<!\p{L})(?:numbers?|num|nbr|no)(?!\p{L})|#)[^\n\d]{0,50}$/iu;
const CENTS_TAIL = /\.\d{1,2}(?!\d)/iyu;
const UNITS_TAIL = new RegExp(`\\s{0,2}(?:${UNITS})`, "iyu");
const PHONE_HERE = new RegExp(PHONES.join("|"), "yu");

/** Does `rule`, sticky, match at `at`? */
const startsAt = (rule, text, at) => ((rule.lastIndex = at), rule.test(text));

// Nine digits standing alone in a link are an SSN's or a routing number's length.
const LINK = /https?:\/\/\S+/giu;
const IN_LINK = /(?<=[/=:])\d{9}(?![\p{L}\p{N}_])/gu;

const digits = (text) => text.replace(/\P{N}/gu, "").length;

/** The card checksum (Luhn) over the digits of a hit, percent codes aside. */
function isCard(hit) {
  const d = hit.replace(/%../g, "").replace(/\D/g, "");
  if (d.length < 13 || d.length > 19 || !/^[2-6]/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const n = Number(d[d.length - 1 - i]) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

const onlyYears = (hit) => (hit.match(/\d+/g) ?? []).every((part) => /^(?:19|20)\d{2}$/.test(part));

/** Every [start, end) of a number to blank. */
function numberSpans(plain) {
  const spans = [];
  const add = (match, offset = 0) => spans.push([offset + match.index, offset + match.index + match[0].length]);
  const shown = plain.replace(ROW_PARTS, (part) => "\u0001".repeat(part.length));
  for (const match of shown.matchAll(NUMBERS)) {
    const { kept, phone, iban, grouped } = match.groups;
    if (kept || (phone && digits(phone) <= 15) || (grouped && digits(grouped) < 9) || (iban && digits(iban) < 10)) continue;
    add(match);
  }
  // A shape that starts in one amount and ends in another ("435.43 1489.21") is two amounts.
  const twoParts = (match) => shown[match.index] === "\u0001" && shown[match.index + match[0].length - 1] === "\u0001";
  for (const rule of [SSN, EIN]) for (const match of plain.matchAll(rule)) if (!twoParts(match)) add(match);
  for (const rule of [SAID_AFTER, LABELLED_FAR]) for (const match of plain.matchAll(rule)) add(match);
  for (const match of plain.matchAll(CARD_GROUPS)) if (!onlyYears(match[0])) add(match);
  for (const match of plain.matchAll(LABELLED)) {
    if (digits(match[0]) < 6) continue;
    const end = match.index + match[0].length;
    // A currency or units word makes an amount only of a short number: eight digits or more is still the account.
    const amount = startsAt(CENTS_TAIL, plain, end) || (digits(match[0]) < 8 && startsAt(UNITS_TAIL, plain, end));
    const amountOrPhone = amount || startsAt(PHONE_HERE, plain, match.index);
    if (!amountOrPhone || SAYS_NUMBER.test(plain.slice(Math.max(0, match.index - 60), match.index))) add(match);
  }
  for (const link of plain.matchAll(LINK)) for (const match of link[0].matchAll(IN_LINK)) add(match, link.index);
  // A failed checksum starts again one place on, so a card after another number is still found.
  for (const rule of CARD_DIGITS) {
    rule.lastIndex = 0;
    for (let match; (match = rule.exec(shown)); ) {
      if (isCard(match[0])) add(match);
      else rule.lastIndex = match.index + 1;
    }
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

/**
 * The NFKC form to match on (full-width digits and odd spaces count), and for each of its places where that
 * character starts and ends in the text as written.
 */
function plainForm(text) {
  if (text.normalize("NFKC") === text) return { plain: text, starts: null, ends: null };
  const parts = [];
  const starts = [];
  const ends = [];
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const part = match[0].normalize("NFKC");
    parts.push(part);
    for (let i = 0; i < part.length; i++) {
      starts.push(match.index);
      ends.push(match.index + match[0].length);
    }
  }
  return { plain: parts.join(""), starts, ends };
}

/** The text with those numbers blanked; every other character is left exactly as written. */
export function blankNumbers(text) {
  const written = String(text);
  const { plain, starts, ends } = plainForm(written);
  const merged = [];
  for (const [from, to] of numberSpans(plain)) {
    const last = merged.at(-1);
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  let out = "";
  let done = 0;
  for (const [from, to] of merged) {
    const start = starts ? starts[from] : from;
    const end = ends ? ends[to - 1] : to;
    if (start >= done) out += written.slice(done, start) + REMOVED;
    done = Math.max(done, end);
  }
  return out + written.slice(done);
}

// What a JSON key says its value is. A quantity word wins ("account_balance" is money, not an account).
const SECRET_WORDS = new Set(["acct", "account", "accounts", "routing", "aba", "iban", "card", "pan", "ssn", "social", "ein", "tin", "taxid"]);
const QUANTITY_WORDS = new Set([
  "amount", "amounts", "total", "count", "shares", "units", "price", "value", "valuation", "size", "raise", "raised", "cap",
  "balance", "revenue", "arr", "aum", "usd", "cents", "bytes", "budget", "fund", "commitment", "proceeds", "salary", "cost",
  "fee", "views", "followers", "downloads", "population", "at", "time", "timestamp", "date", "ts", "ms", "created", "updated",
  "opened",
]);
const keyWords = (key) => String(key ?? "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/);
const quantityKey = (key) => keyWords(key).some((w) => QUANTITY_WORDS.has(w));
const secretKey = (key) => {
  const words = keyWords(key);
  return !quantityKey(key) && (words.some((w) => SECRET_WORDS.has(w)) || words.join("").includes("taxid"));
};

/**
 * A JSON number is kept when it is short, round (ends in 000) or its key says it counts or prices something. It is
 * blanked when its key names an account, card or ID, when it passes the card checksum, or when nothing says.
 */
function jsonNumber(value, key) {
  const size = Math.abs(value);
  if (!Number.isInteger(size)) return value;
  if (secretKey(key)) return size >= 100_000 ? REMOVED : value;
  if (size < 10_000_000) return value;
  if (!Number.isSafeInteger(size) || isCard(String(size))) return REMOVED;
  return size % 1000 === 0 || quantityKey(key) ? value : REMOVED;
}

/** Every text value of parsed JSON through `visit`, ids left alone; numbers as `jsonNumber` says. */
export function walkValues(value, visit, key) {
  if (typeof value === "string") {
    if (ID_KEYS.has(key)) return value;
    return secretKey(key) && /^[\d\s\p{Pd}/_.,]{6,60}$/u.test(value) && digits(value) >= 6 ? REMOVED : visit(value);
  }
  if (typeof value === "number") return ID_KEYS.has(key) ? value : jsonNumber(value, key);
  if (Array.isArray(value)) return value.map((v) => walkValues(v, visit, key));
  if (value && typeof value === "object") {
    // {"account": {"number": …}} or {"account": {"value": …}} is still an account.
    const under = (k) => (secretKey(key) && /^(?:number|no|num|value)$/i.test(k) ? key : k);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walkValues(v, visit, under(k))]));
  }
  return value;
}

/** `walkValues` over a source that is JSON (only its values change), or null when it is plain text. */
export function parsedSource(source) {
  try {
    const parsed = JSON.parse(source);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/** A whole source, JSON or plain text, with those numbers blanked. Untouched JSON keeps its own spacing. */
export function blankSource(source) {
  const json = parsedSource(source);
  if (!json) return blankNumbers(source);
  const out = JSON.stringify(walkValues(json, blankNumbers));
  return out === JSON.stringify(json) ? source : out;
}
