// Numbers SHAPED like an SSN, a card or a bank account are blanked before a free lane reads them, and never put
// back (1 Jan 2027). Shape only: nothing here decides what a number means. The two shared doors call this: a
// source read (router/freeModel.ts readFreeLane) and a routed call on a free model (router/index.ts).
// No imports: the router loads it on every call.

const REMOVED = "[number removed]";

/** Keys whose values are machine ids an answer is checked against. */
const ID_KEYS = new Set(["id", "targets", "threadId", "targetMessageId", "messageId", "internalDate"]);

/** What may stand between the parts of one number: any dash or a dot, spaced or not, or any run of whitespace. */
const SEP = "(?:[\\s\\u200B]*[\\p{Pd}\\u2212.][\\s\\u200B]*|[\\s\\u200B]+)";
const DASH_OR_DOT = "[\\p{Pd}\\u2212.]";
const YEAR = "(?:19|20)\\d{2}";
const MONTH = "(?:0?[1-9]|1[0-2])";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";

// Read first at each place, and left as they are: links, machine ids, money, dates, runs of years, phone numbers and
// ZIP+4. A phone written with spaces and no "+" has an account number's shape and goes.
const KEPT = [
  "https?://\\S+",
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
  "(?:[$€£]|\\b(?:USD|EUR|GBP))\\s?\\d+(?:[,.]\\d+| \\d{3}(?!\\d))*",
  "(?<![\\d.,])\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?",
  `(?<!\\d)${YEAR}${SEP}${MONTH}${SEP}${DAY}(?!\\d)`,
  `(?<!\\d)${DAY}${DASH_OR_DOT}${DAY}${DASH_OR_DOT}${YEAR}(?!\\d)`,
  `(?<!\\d)${YEAR}(?:${SEP}${YEAR})+(?!\\d|${SEP}\\d)`,
  "(?<![\\d.,])\\d+\\.\\d{1,2}(?!\\d|[.-]\\d)",
  `(?<![\\d.-])(?:1${DASH_OR_DOT})?\\d{3}${DASH_OR_DOT}\\d{3}${DASH_OR_DOT}\\d{4}(?!\\d|${SEP}\\d)`,
  "\\+\\d{1,3}(?:[ .-]?\\(?\\d{1,4}\\)?){2,5}",
  `(?<![\\d.-])\\d{5}-\\d{4}(?!\\d|${SEP}\\d)`,
];

// A letter or underscore may touch the front of a number written in parts ("SSN000-12-3456").
const FRONT = "(?<![\\p{N}$€£]|\\d[.,])";
const SSN = `${FRONT}\\d{3}${SEP}\\d{2}${SEP}\\d{4}(?!\\p{N})`;
const IBAN = `(?<![\\p{L}\\p{N}])[A-Za-z]{2}\\d{2}(?:${SEP}?[A-Za-z0-9]{4}){2,7}(?:${SEP}?[A-Za-z0-9]{1,3})?(?![\\p{L}\\p{N}])`;
// Cards and accounts in groups, however uneven: nine digits or more in all.
const GROUPED = `${FRONT}\\d{3,}(?:${SEP}\\d{3,})+(?:${SEP}\\d{1,4})?(?!\\p{N})`;
// Eight digits or more unbroken. A label may touch it ("acct12345678"); a machine id may not ("tsk_123456789").
const RUN = "(?<![\\p{N}$€£_]\\p{L}*|\\d[.,])\\d{8,}(?![\\p{L}\\p{N}_]|[.,]\\d)";

const NUMBERS = new RegExp(`(?<kept>${KEPT.join("|")})|(?<ssn>${SSN})|(?<iban>${IBAN})|(?<grouped>${GROUPED})|${RUN}`, "gu");

const digits = (text) => text.replace(/\P{N}/gu, "").length;

/** The text with those numbers blanked. Matched on the NFKC form, so full-width digits and odd spaces count. */
export function blankNumbers(text) {
  const plain = String(text).normalize("NFKC");
  const out = plain.replace(NUMBERS, (hit, ...rest) => {
    const { kept, iban, grouped } = rest.at(-1);
    if (kept || (grouped && digits(hit) < 9) || (iban && digits(hit) < 10)) return hit;
    return REMOVED;
  });
  return out === plain ? String(text) : out;
}

/** Every text value of parsed JSON through `visit`, ids left alone; a number of eight digits or more is blanked. */
export function walkValues(value, visit, key) {
  if (typeof value === "string") return ID_KEYS.has(key) ? value : visit(value);
  if (typeof value === "number") return !ID_KEYS.has(key) && Number.isInteger(value) && Math.abs(value) >= 10_000_000 ? REMOVED : value;
  if (Array.isArray(value)) return value.map((v) => walkValues(v, visit, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walkValues(v, visit, k)]));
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
