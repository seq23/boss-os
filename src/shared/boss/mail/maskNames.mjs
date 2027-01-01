// THE ONE NAME MASK (her words 25 Dec 2026: "i dont mind scooter emails or miy emails going to a free model its
// fine. just mask names"; rule private-data-routes). Her mail may reach a free lane only after this has replaced each
// person's name and address with a stand-in like [Name 1]; `restore` puts them back in the lane's answer, here.
// What reads as a name: the display names and addresses in the text, the names the caller already knows, what the
// language library (compromise) tags as a person, and any capitalised word its dictionary does not hold.
// Its limit: a name typed all in lower case, or spelled like an ordinary word, can pass when no header carries it.
import nlp from "compromise";

/** `private: MASKED` on a read: her mail. A free lane gets it with names masked; `private: true` still gets none. */
export const MASKED = "mask-names";

const STAND_IN_NOTE = "Stand-ins like [Name 1] or [Email 1] replace real names and addresses. Where your answer uses one, copy it exactly.";
const PERSON = ["Person", "FirstName", "MaleName", "FemaleName", "LastName"];
/** A mail's own header words: the dictionary does not hold them, and they are nobody's name. */
const HEADER_WORDS = new Set(["email", "re", "fwd", "cc", "bcc", "attachment"]);
/** Keys whose values are machine ids an answer is checked against. */
const ID_KEYS = new Set(["id", "targets", "threadId", "targetMessageId", "messageId", "internalDate"]);
const EMAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const DISPLAY = /([^<>"\n,:;()[\]{}]{2,60}?)["']?\s*<\s*[^<>\s@]+@[^<>\s]+>/gu;
const WORD = /[\p{L}][\p{L}\p{M}'’-]*/gu;

// Numbers SHAPED like an SSN, a card or a bank account are blanked, and never put back (1 Jan 2027). Shape only:
// nothing here decides what a number means, and an amount ($, or with commas and decimals) or a written-out phone
// number does not have these shapes. An 8 to 19 digit run of any meaning does, and goes.
const NUMBER_SHAPES = [
  "\\d{3}[- ]\\d{2}[- ]\\d{4}", // SSN
  "\\d{4}(?:[- ]\\d{4}){3}(?:[- ]\\d{1,3})?", // card, in fours
  "\\d{4}[- ]\\d{6}[- ]\\d{4,5}", // card, 4-6-5 and 4-6-4
  "[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?", // IBAN
  "\\d{8,19}", // account or routing number, unbroken
];
const NUMBERS = new RegExp(`(?<![\\p{L}\\p{N}_$€£]|\\d[.,])(?:${NUMBER_SHAPES.join("|")})(?![\\p{L}\\p{N}_]|[.,]\\d)`, "gu");
export const blankNumbers = (text) => String(text).replace(NUMBERS, "[number removed]");

const tagged = (tags) => PERSON.some((t) => [].concat(tags ?? []).includes(t));
/** A dictionary word that is not a person's name ("Will", "May", "invoice"). */
function ordinary(word) {
  const entry = nlp.model().one.lexicon[word.toLowerCase()];
  return entry !== undefined && !tagged(entry);
}
const bare = (word) => word.replace(/['’]s$/i, "").replace(/^['’-]+|['’-]+$/g, "");
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function addName(words, text) {
  for (const [raw] of String(text).replace(EMAIL, " ").matchAll(WORD)) {
    const word = bare(raw);
    if (word.length >= 2 && (/^\p{Lu}/u.test(word) || !ordinary(word))) words.add(word);
  }
}

function collect(words, text, unknownCapitals) {
  for (const m of text.matchAll(DISPLAY)) addName(words, m[1]);
  for (const [address] of text.matchAll(EMAIL)) {
    for (const part of address.split("@")[0].split(/[^\p{L}]+/u)) if (part.length >= 3 && !ordinary(part)) words.add(part);
  }
  for (const found of nlp(text.replace(EMAIL, " ")).terms().json()) {
    const term = found.terms?.[0];
    if (!term) continue;
    const word = bare(term.text);
    const unknown = unknownCapitals && /^\p{Lu}\p{Ll}/u.test(word) && nlp.model().one.lexicon[word.toLowerCase()] === undefined;
    // "Jordan" read as a country is still a name the dictionary holds.
    const dictionaryName = /^\p{Lu}/u.test(word) && tagged(nlp.model().one.lexicon[word.toLowerCase()]);
    if (word.length >= 2 && (tagged(term.tags) || dictionaryName || unknown)) words.add(word);
  }
}

function walk(value, visit, key) {
  if (typeof value === "string") return ID_KEYS.has(key) ? value : visit(value);
  if (Array.isArray(value)) return value.map((v) => walk(v, visit, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, visit, k)]));
  return value;
}

/**
 * Mask one read, numbers shaped like an SSN, card or bank account blanked with it. `source` may be JSON (only its values change) or plain text; `instruction` is our own prompt, where
 * only known and tagged names are replaced; `names` are senders the caller already knows. Throws rather than returning
 * text it could not mask, so a caller skips the free lane.
 */
export function maskNames({ instruction = "", source = "", names = [] }) {
  if (typeof instruction !== "string" || typeof source !== "string") throw new TypeError("maskNames takes text");
  let json;
  try { const parsed = JSON.parse(source); if (parsed && typeof parsed === "object") json = parsed; } catch { /* plain text */ }

  const words = new Set();
  for (const name of names) if (name) { addName(words, name); collect(words, String(name), false); }
  if (json) walk(json, (s) => { collect(words, s, true); return s; });
  else collect(words, source, true);
  collect(words, instruction, false);

  const originals = new Map();
  const standIns = new Map();
  const standIn = (kind, original) => {
    const key = `${kind} ${original}`;
    if (!standIns.has(key)) {
      const label = `[${kind} ${standIns.size + 1}]`;
      standIns.set(key, label);
      originals.set(`${kind.toLowerCase()}${standIns.size}`, original);
    }
    return standIns.get(key);
  };

  // Longest first, so "Ann-Marie" is replaced before "Ann". A name that is also a dictionary word is matched only
  // with its capital ("Will", never "will").
  const patterns = [...words].filter((word) => !HEADER_WORDS.has(word.toLowerCase())).sort((a, b) => b.length - a.length).map((word) => {
    const loose = !ordinary(word);
    const body = loose ? escape(word) : `(?:${escape(word)}|${escape(word.toUpperCase())})`;
    return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, loose ? "giu" : "gu");
  });
  const domainNames = [...words].filter((w) => w.length >= 3).map((w) => w.toLowerCase());
  const mask = (text) => {
    let out = text.replace(EMAIL, (address) => {
      const [local, domain] = address.split("@");
      return domainNames.some((w) => domain.toLowerCase().includes(w)) ? standIn("Email", address) : `${standIn("Email", local)}@${domain}`;
    });
    // A stand-in already written is never rewritten by a later name ("Email", "Name").
    for (const pattern of patterns) out = out.split(/(\[(?:Name|Email) \d+\])/).map((part, i) => (i % 2 ? part : part.replace(pattern, (hit) => standIn("Name", hit)))).join("");
    return blankNumbers(out);
  };

  const maskedSource = json ? JSON.stringify(walk(json, mask)) : mask(source);
  const maskedInstruction = mask(instruction);
  return {
    instruction: standIns.size ? `${maskedInstruction}\n\n${STAND_IN_NOTE}` : maskedInstruction,
    source: maskedSource,
    restore: (answer) => String(answer).replace(/\[\s*(name|email)\s*(\d+)\s*\]/giu, (hit, kind, n) => originals.get(`${kind.toLowerCase()}${n}`) ?? hit),
  };
}
