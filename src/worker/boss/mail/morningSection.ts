/**
 * ONE way a Worker producer writes its section of Simone's morning email: checked by
 * morningSectionProblems (the same rule the Mac's writer and POST /morning/section use), then
 * upserted fresh. Returns the problems; an empty list means it was written.
 * `onceADay` keeps a section already written today (the 8Raise footer's rule).
 */
import { morningSectionProblems, appendToSection } from "../../../shared/boss/mail/morningSections.mjs";

export async function putMorningSection(
  db: D1Database,
  a: { section: string; job: string | null | undefined; day: string; obj: unknown; now: number; onceADay?: boolean },
): Promise<string[]> {
  const problems = morningSectionProblems(a.obj as any);
  if (problems.length) return problems;
  await db.prepare(
    `INSERT INTO morning_sections (section, job, day, body, status, told_at, created_at, updated_at) VALUES (?,?,?,?,'fresh',NULL,?,?)
     ON CONFLICT(section) DO UPDATE SET job = excluded.job, day = excluded.day, body = excluded.body, status = 'fresh', told_at = NULL, updated_at = excluded.updated_at${a.onceADay ? " WHERE morning_sections.day != excluded.day" : ""}`,
  ).bind(a.section, a.job ?? null, a.day, JSON.stringify(a.obj), a.now, a.now).run();
  return [];
}

/**
 * Append lines to a section (POST /morning/sections mode "append", and Worker producers such as the
 * backup alarm). A copy already told in an email is gone: the first append after it starts fresh.
 * Returns the merged section, or its problems (nothing written).
 */
export async function appendMorningLines(
  db: D1Database,
  a: { section: string; job: string; day: string; lines?: any[]; decide?: any[]; now: number; maxChars?: number },
): Promise<{ obj: any; problems: string[] }> {
  const prev = await db.prepare(`SELECT body, status FROM morning_sections WHERE section = ?`).bind(a.section).first<{ body: string; status: string }>();
  let prevObj: any = null;
  if (prev && prev.status !== "told") { try { prevObj = JSON.parse(prev.body); } catch { prevObj = null; } }
  const obj = appendToSection(prevObj, a.section, { lines: a.lines ?? [], decide: a.decide ?? [] }, a.now);
  const problems = morningSectionProblems(obj);
  if (problems.length) return { obj, problems };
  const size = JSON.stringify(obj).length;
  if (a.maxChars && size > a.maxChars) return { obj, problems: [`the section is ${size} characters; the most kept is ${a.maxChars}`] };
  return { obj, problems: await putMorningSection(db, { section: a.section, job: a.job, day: a.day, obj, now: a.now }) };
}
