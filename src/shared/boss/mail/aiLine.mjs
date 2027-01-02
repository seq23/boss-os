/**
 * THE AI LINE, ONE PLACE (owner, 1 Jan 2027: "ai disclosure needs to be a the bottom andnot in the way").
 *
 * Agent mail nobody approved carries one short plain sentence saying an AI assistant sent it. It is the
 * LAST line of the email, below the message, the signature and the footer; never at the top, never in the
 * subject, never a box. Small and quiet in HTML (12px, #666666 on white, 5.7:1).
 *
 * Mail a partner approved that goes in that partner's own name needs none, and mail a partner typed is
 * left as typed (her ruling, 24 Dec 2026): those are never touched here.
 *
 * Pure. Read by the Worker (outreach, gated sends, sendOne) and the Mac (errands, corporate outreach).
 */
/* The size and grey of the legal footer (compose.ts), so the line under it is never the bigger of the two: "i dont want it to be big". */
export const AI_LINE_STYLE = "margin:14px 0 0;font-size:10px;line-height:14px;color:#8a8a8a;";

/** The line a lane writes when its text has none of its own. */
export function aiLineFor(business, agent = null) {
  return `Sent by ${agent ? `${agent}, ` : ""}an AI assistant for ${business}.`;
}

/*
 * EVERY LANE'S EXISTING LINE, accepted as it is and never doubled: "Sent by an AI assistant for X."
 * (West Peek's AUTONOMOUS_SEND_LINE is this shape), "Sent by Simone, an AI assistant for X." and
 * Noelle's footer. A line counts only when it is the whole line, so a sentence about AI inside a
 * message, or a quoted ">" line from somebody's reply, is neither accepted nor moved. The one joined
 * form is the gated send's old footer, "… for X. Unsubscribe with one click: url" (rows queued before this).
 */
const SHAPES = [
  /^(Sent by (?:[A-Z][A-Za-z'-]*, )?an AI assistant for [^\n]{1,100}?\.)(?: (Unsubscribe with one click: \S+))?$/,
  /^(Noelle is the AI growth assistant on Sequoia's team\.(?: A reply to this email reaches her\.)?)$/,
];

const read = (line) => {
  for (const shape of SHAPES) {
    const found = shape.exec(String(line).trim());
    if (found) return { ai: found[1], rest: found[2] ?? "" };
  }
  return null;
};

const lastLine = (text) => String(text ?? "").trimEnd().split(/\r?\n/).pop().trim();

/** True when the very last line of the text is an AI line and nothing else. */
export function endsWithAiLine(text) {
  const found = read(lastLine(text));
  return Boolean(found && !found.rest);
}

/** The text with every AI line lifted out, and the first of them (null when it has none). */
export function takeAiLine(text) {
  const kept = [];
  let line = null;
  for (const l of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const found = read(l);
    if (!found) { kept.push(l); continue; }
    line ??= found.ai;
    if (found.rest) kept.push(found.rest);
  }
  return { rest: kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd(), line };
}

/**
 * The text with its AI line last, exactly once. A line already there is kept and moved; `fallback` is
 * added only when there is none. With neither, the text is returned unchanged.
 */
export function placeAiLine(text, fallback = null) {
  const taken = takeAiLine(text);
  const line = taken.line ?? fallback;
  return line ? `${taken.rest}\n\n${line}` : String(text ?? "");
}

/** An HTML email with the line as its last visible paragraph. */
export function htmlWithAiLine(html, line) {
  const esc = String(line).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const p = `<p style="${AI_LINE_STYLE}">${esc}</p>`;
  const page = String(html);
  return page.includes("</body>") ? page.replace("</body>", () => `${p}</body>`) : `${page}${p}`;
}

/** The visible lines of an HTML email, as far as a last line needs them. */
export function htmlLines(html) {
  return String(html ?? "")
    .replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|table|h[1-6]|ul|ol|body)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

/**
 * THE GATE. Null when the email may go, else why it is held.
 *   approval "none"    agent mail nobody approved: the AI line must be the last line, text and HTML.
 *   approval "partner" a partner approved these words and recipients, in that partner's own name: untouched.
 *   approval "typed"   a partner typed it: left as typed.
 * Anything else is an approval record nobody could read: HELD, never sent.
 */
export function aiLineProblem({ text, html = null, approval }) {
  if (approval === "partner" || approval === "typed") return null;
  if (approval !== "none") return "HELD (APPROVAL_UNREADABLE): nothing says whether a partner approved this email, so it was not sent.";
  if (!endsWithAiLine(text)) return "REFUSED (NO_AI_LINE): no partner approved this email and its last line does not say an AI assistant sent it.";
  if (html !== null && html !== undefined && !endsWithAiLine(htmlLines(html))) return "REFUSED (NO_AI_LINE): the HTML part of this email does not end with the AI line.";
  return null;
}
