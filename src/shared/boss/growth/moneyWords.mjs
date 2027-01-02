/**
 * ONE way to write a money figure wherever she reads one (2 Jan 2027): the Growth page, the Monday words, the
 * fortnight report, the Scorecard and the weekly focus line. "$1,795", "$12.50", "-$30": cents only when there
 * are cents, the minus before the "$", and never "-$0". Callers handle "not read" before this: never pass null.
 */
export function moneyWords(v) {
  const cents = Math.round(Number(v) * 100);
  const n = Math.abs(cents) / 100;
  const digits = Number.isInteger(n) ? 0 : 2;
  return `${cents < 0 ? "-" : ""}$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
