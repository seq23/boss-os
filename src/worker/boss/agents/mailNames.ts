/**
 * THE NAMES THE DAILY RUN IS NOT SHOWN, PUT BACK FOR HER (23 Dec 2026). A run that reads facts writes a placeholder
 * made of an id, `[[mail:<id>]]` or `[[task:<id>]]`, and code here writes the sender and subject, or the task's title,
 * only into a message on its way to her. What is stored (asks, task output, notices, drafts) keeps the placeholder,
 * so a later run reads back the id and never the words.
 */
import { PROSE_MARK } from "../../../shared/boss/mail/plain.mjs";

/** Both halves are made by code. Read in one pass, so words put in for one placeholder are never read for another. */
const PLACEHOLDER = /\[\[(mail|task):([A-Za-z0-9_-]{4,64})\]\]/g;
const NEUTRAL: Record<string, string> = { mail: "an email you have open", task: "a task" };
const SENDER_TEXT = 80;
const SUBJECT_TEXT = 140;

export const placeholder = (kind: "mail" | "task", id: string) => `[[${kind}:${id}]]`;
export const hasPlaceholder = (text: unknown) => new RegExp(PLACEHOLDER.source).test(String(text ?? ""));

/**
 * One line of someone's words, as plain text: no control, direction or invisible characters, no square brackets
 * (so no placeholder and no written-out link), and nothing a mail page or mail app turns into a link. "@" is
 * written "at", a dot with text right after it gets a space behind it, and a colon is written as the look-alike
 * "∶" (a time such as 10:30 stays). Nothing is cut out, so nothing can join up into a link, and neither break
 * depends on a space the mail door would close up (it closes a space in front of punctuation). Capped.
 */
const line = (value: unknown, cap: number) => {
  const text = String(value ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\[/g, "(").replace(/\]/g, ")")
    .replace(/@/g, " at ")
    .replace(/[.。．｡](?![\s\d.。．｡,;:!?)"'”’]|$)/gu, "$& ")
    .replace(/(?<!\d)[:：﹕]|[:：﹕](?!\d)/gu, "∶")
    .replace(/\s+/g, " ").trim();
  return text.length > cap ? `${text.slice(0, cap - 1)}…` : text;
};

function mailName(sender: string, subject: string) {
  // The display name only. A sender with none, or with an address for one, is "someone": never the address.
  const shown = sender.includes("<") ? sender.replace(/<[^>]*>?/g, "").replace(/["']/g, "").trim() : sender.trim();
  const from = (shown.includes("@") ? "" : line(shown, SENDER_TEXT)) || "someone";
  const titled = line(subject, SUBJECT_TEXT);
  return titled ? `the email from ${from} titled “${titled}”` : `the email from ${from} with no subject`;
}

function taskName(title: string) {
  const text = line(title, SUBJECT_TEXT);
  return text ? `the task “${text}”` : NEUTRAL.task!;
}

/** The names behind every placeholder in these texts. A failed read throws: the message waits and is tried again. */
export async function namesFor(db: D1Database, texts: unknown[]) {
  const wanted = { mail: new Set<string>(), task: new Set<string>() };
  for (const text of texts) {
    for (const [, kind, id] of String(text ?? "").matchAll(PLACEHOLDER)) wanted[kind as "mail" | "task"].add(id!);
  }
  const names = new Map<string, string>();
  if (wanted.mail.size) {
    const { results } = await db.prepare(`SELECT id, sender, subject FROM boss_mail_names
      WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...wanted.mail]))
      .all<{ id: string; sender: string; subject: string }>();
    for (const row of results) names.set(placeholder("mail", row.id), mailName(row.sender, row.subject));
  }
  if (wanted.task.size) {
    const { results } = await db.prepare(`SELECT id, title FROM tasks WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify([...wanted.task])).all<{ id: string; title: string }>();
    for (const row of results) names.set(placeholder("task", row.id), taskName(row.title));
  }
  return names;
}

/** Body text for her: each placeholder becomes its name, marked as quoted words for the send gate. */
export const fill = (text: unknown, names: Map<string, string>) => String(text ?? "")
  .replace(PLACEHOLDER, (token, kind: string) => {
    const name = names.get(token);
    return name ? `${PROSE_MARK}${name}${PROSE_MARK}` : NEUTRAL[kind]!;
  });

/** Subject lines, and the plain copy the Mac sends when the gate would not pass a name: no outside words at all. */
export const withoutNames = (text: unknown) => String(text ?? "").replace(PLACEHOLDER, (_t, kind: string) => NEUTRAL[kind]!);

/** "About: …" lines for what a subject line stood in for and the body does not already name. */
export function about(subject: unknown, body: unknown, names: Map<string, string>) {
  const inBody = new Set([...String(body ?? "").matchAll(PLACEHOLDER)].map((m) => m[0]));
  return [...new Set([...String(subject ?? "").matchAll(PLACEHOLDER)].map((m) => m[0]))]
    .filter((token) => !inBody.has(token) && names.has(token))
    .map((token) => `About: ${fill(token, names)}.`);
}
