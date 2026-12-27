/**
 * EVERY PLACE BOSS OS CAN SEND MAIL FROM (27 Dec 2026, "it should only reach me if simone cant fixi t").
 *
 * A structural inventory, one count per file of the lines that call a send helper or a raw mail
 * transport. `tests/ownerNoticeGate.test.ts` holds each file to a declared route (held for Simone
 * first, sent to her at once with the reason, or not a stop notice), so a new sender cannot appear
 * without somebody saying which. It decides nothing about what any email means.
 */

const HELPERS = [
  "sendAsEmployee", "postEmployeeMail", "employeeMail", "postErrandMail", "sendDeveloperAlert",
  "throughOwnerDoor", "replyWithHistory", "mailOwner", "sendAs", "sendAsSimone", "sendPrep", "sendCatchUps",
].join("|");

const SEND = new RegExp(
  [
    `\\b(${HELPERS})\\(`,
    "\\bawait email\\(",
    // A send helper handed on as a value (`send = sendAsEmployee`), so its caller cannot hide behind another name.
    "=\\s*(sendAsEmployee|postEmployeeMail|sendAs|mailOwner)\\b(?!\\()",
    "api\\.resend\\.com/emails",
    "[\"'`/]messages/send[\"'`]",
    "[\"'`/]drafts/send[\"'`]",
    "\\benv\\.EMAIL\\.send\\(",
    "(spawn|exec)\\w*\\([^)]*notify\\.mjs",
    "\\bnode\\b[^\\n]*notify\\.mjs",
  ].join("|"),
);
const DEFINITION = new RegExp(`\\bfunction\\s+(${HELPERS}|email)\\s*\\(`);
const COMMENT = /^\s*(\/\/|\*|\/\*|#)/;
const SCANNED = /\.(ts|tsx|mjs|js|cjs|sh|py|yml)$/;
const NOT_SHIPPED = /^(tests|e2e|scripts\/validate|docs|node_modules)\/|\.test\.[a-z]+$|^scripts\/ops\/lib\/send-sites\.mjs$/;

/** The line numbers in one file that send mail. Pure. */
export function sendLines(text) {
  return text.split("\n").flatMap((l, i) => (!COMMENT.test(l) && !DEFINITION.test(l) && SEND.test(l) ? [i + 1] : []));
}

export const isScanned = (file) => SCANNED.test(file) && !NOT_SHIPPED.test(file);
