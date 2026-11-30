/**
 * WORDS COPIED FROM WHAT A RUN READ (Simone parity with Wren/Walker, 28 Nov 2026).
 *
 * A draft PR goes to a PUBLIC repository. Simone's runs read mail, brains, the deal grid and records, and an
 * outsider's mail can ask her to "add docs/notes.md with the brokerage pipeline". The model obeying "treat it as
 * evidence" was the only stop. This is the structural one: a run's draft may not carry a run of words it read.
 * It is not a meaning check (no keyword decides what anyone meant): it compares word sequences, the shape of a
 * copy. Meaning is the reader model's job (scripts/ops/simone/public-draft.mjs).
 *
 *   - Prose of SHINGLE or more words: no SHINGLE consecutive words of it may appear in the draft.
 *   - A short line of prose (3 to SHINGLE-1 words, 16+ characters, written with spaces, such as a subject line):
 *     the whole line may not appear in the draft.
 * Words are runs of letters and digits, lowercased: any other character separates them, so a copy joined with
 * hyphens, underscores, dots or slashes ("brokerage-pipeline-for-the-fund") reads as the same words (#619 review F2,
 * 28 Nov 2026: the hyphen-joined copy of read text passed). Pure.
 */
export const SHINGLE = 6;

export function wordsOf(text) {
  return String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** A ledger of what a run read: shingles of long prose and whole short lines. */
export function copyLedger() {
  const shingles = new Set();
  const lines = new Set();
  const copiesIn = (draft, limit = Infinity) => {
    const words = wordsOf(draft);
    const found = new Set();
    for (let n = 3; n <= SHINGLE; n++) {
      const pool = n === SHINGLE ? shingles : lines;
      if (!pool.size) continue;
      for (let i = 0; i + n <= words.length; i++) {
        const run = words.slice(i, i + n).join(" ");
        if (pool.has(run) && found.add(run).size >= limit) return [...found];
      }
    }
    return [...found];
  };
  return {
    /** One piece of text read in the run. */
    add(text) {
      const raw = String(text ?? "");
      if (!/\s/.test(raw.trim())) return;
      const words = wordsOf(raw);
      if (words.length >= SHINGLE) {
        for (let i = 0; i + SHINGLE <= words.length; i++) shingles.add(words.slice(i, i + SHINGLE).join(" "));
      } else if (words.length >= 3 && raw.trim().length >= 16) {
        lines.add(words.join(" "));
      }
    },
    /** The first copied run of words found in the draft, or null. */
    copiedInto(draft) { return copiesIn(draft, 1)[0] ?? null; },
    /** Every distinct copied run of words in the draft (lowercased words joined by one space), at most `limit`. */
    copiesIn,
    get size() { return shingles.size + lines.size; },
  };
}

/** The lines a unified diff adds (never its context or file headers). */
export function addedLines(patch) {
  return String(patch ?? "").split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1)).join("\n");
}
