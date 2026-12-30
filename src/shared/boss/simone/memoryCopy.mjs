/**
 * SIMONE'S MEMORY, COPIED OFF THE MAC (her ruling, 16 Dec 2026: "for files off mac i want u to keep the original
 * copy on mac and just have a copy off mac"; the lean plan's weeks 3 to 4, "Simone first").
 *
 * The originals stay where they are: ~/Work/simone (owner-notes.md, HANDOFF.md, notes/, tasks/), her global rules
 * ~/.claude/CLAUDE.md, the shared task sheets ~/Work/tasks/*.md and ~/HANDOFF.md. The Mac only READS them and posts a
 * copy to Boss OS (PUT /api/simone/memory-copy); nothing here writes, moves or deletes a Mac file. A run off the Mac
 * reads the copy back (GET), so a closed laptop no longer leaves her without her notes.
 *
 * One copy per group, each in its own setting, newest wins, stamped when it ARRIVED. Pure: the Worker and the Mac
 * both use these rules, and tests/simoneMemoryCopy.test.ts holds them.
 */

/** The groups, where each one's originals live (relative to the Mac's home), and which files are taken. */
export const MEMORY_GROUPS = Object.freeze({
  simone: { root: "Work/simone", files: ["owner-notes.md", "HANDOFF.md"], dirs: ["notes", "tasks"] },
  rules: { root: ".claude", files: ["CLAUDE.md"], dirs: [] },
  tasks: { root: "Work/tasks", files: [], dirs: ["."] },
  handoff: { root: ".", files: ["HANDOFF.md"], dirs: [] },
});

/** Where a run off the Mac or a copy from one comes from. Only these two. */
export const MEMORY_SOURCES = Object.freeze(["mac", "cloud"]);

/** One file's text at most, and one group's copy at most (a setting row; D1 keeps far more, this keeps it light). */
export const FILE_MAX_BYTES = 200_000;
export const GROUP_MAX_BYTES = 900_000;
/** One group's file count at most, and the whole request's size at most (the route's body limit). */
export const FILES_MAX = 400;
export const BODY_MAX_BYTES = 950_000;
/** How many left-out names a copy lists before it says how many more there are. */
export const LEFT_OUT_MAX = 200;
/** The newest dated notes kept per group (notes/YYYY-MM-DD.md); older ones stay on the Mac only. */
export const NOTES_KEPT = 14;

/** The setting a group's copy lives in, per source: the Mac's copy never overwrites a cloud run's, nor the reverse. */
export const MEMORY_COPY_PREFIX = "memory_copy:";
export const settingKey = (group, source) => `${MEMORY_COPY_PREFIX}${group}:${source}`;

const bytes = (s) => new TextEncoder().encode(String(s)).length;
const SAFE_PATH = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._ -]+(?:\/[A-Za-z0-9._ -]+)*\.md$/;

/** Problems with a posted copy; [] when it may be kept. */
export function copyProblems(body) {
  const out = [];
  if (!body || typeof body !== "object") return ["the copy is not an object"];
  if (!Object.hasOwn(MEMORY_GROUPS, body.group)) out.push(`unknown group ${JSON.stringify(body.group)}`);
  if (!MEMORY_SOURCES.includes(body.source)) out.push(`unknown source ${JSON.stringify(body.source)}`);
  if (!Array.isArray(body.files)) return [...out, "files is not a list"];
  if (body.files.length > FILES_MAX) out.push(`more than ${FILES_MAX} files`);
  const seen = new Set();
  for (const f of body.files) {
    if (!f || typeof f.path !== "string" || !SAFE_PATH.test(f.path)) { out.push(`a file path is not a plain .md path: ${JSON.stringify(f?.path ?? null).slice(0, 80)}`); continue; }
    if (seen.has(f.path)) out.push(`${f.path} twice`);
    seen.add(f.path);
    if (typeof f.text !== "string") out.push(`${f.path} has no text`);
    else if (bytes(f.text) > FILE_MAX_BYTES) out.push(`${f.path} is over ${FILE_MAX_BYTES} bytes`);
    if (f.modified !== undefined && typeof f.modified !== "string") out.push(`${f.path} modified is not a string`);
  }
  if (Array.isArray(body.left_out) && body.left_out.some((x) => typeof x !== "string")) out.push("left_out holds a non-string");
  if (!out.length && bytes(JSON.stringify(body.files)) > GROUP_MAX_BYTES) out.push(`the group is over ${GROUP_MAX_BYTES} bytes`);
  return out;
}

/*
 * LINE 1 OF EVERY TASK SHEET (30 Dec 2026). The sheets outgrew the copy (some 2,000 of them, 8 MB; 1,718 left on the
 * Mac), so a run off the Mac could not know what most of the work was. The `tasks` group now also carries an index made
 * only for the copy (never written on the Mac): the name and line 1 of every sheet, open ones first, then newest.
 */
export const INDEX_PREFIX = "_index-";
export const INDEX_MAX_BYTES = 450_000;
export const LINE_MAX = 160;
const PART_MAX_BYTES = 150_000;
const isOpen = (line) => /^STATUS:\s*(building|review|landing)\b/i.test(line);

/** `sheets` are `{ path, line, mtime }`. Returns the index files, how many sheets they list and their size. */
export function sheetIndex(sheets) {
  const ranked = [...sheets].sort((a, b) => Number(isOpen(b.line)) - Number(isOpen(a.line))
    || (b.mtime ?? 0) - (a.mtime ?? 0) || a.path.localeCompare(b.path));
  const parts = [[]];
  let size = 0, total = 0, listed = 0;
  for (const { path, line } of ranked) {
    const row = `${path}\t${String(line).slice(0, LINE_MAX)}\n`;
    const n = bytes(JSON.stringify(row));
    if (total + n > INDEX_MAX_BYTES) break;
    if (size + n > PART_MAX_BYTES) { parts.push([]); size = 0; }
    parts.at(-1).push(row);
    size += n;
    total += n;
    listed += 1;
  }
  const files = listed ? parts.map((rows, i) => ({ path: `${INDEX_PREFIX}${i + 1}.md`, text: rows.join("") })) : [];
  return { files, listed, bytes: total };
}

/** Which files go first when a copy can't hold them all: the named ones, then the newest, then the smallest. */
export const copyOrder = (group) => {
  const named = MEMORY_GROUPS[group].files;
  return (a, b) => Number(named.includes(b.path)) - Number(named.includes(a.path))
    || (b.mtime ?? 0) - (a.mtime ?? 0) || a.size - b.size || a.path.localeCompare(b.path);
};

/**
 * The request for one group, cut until the route will take it: `ranked` is the files in copyOrder, so the last is
 * dropped first. Sizes are measured as sent (JSON), not as they sit on disk.
 */
export function fitCopy(group, source, ranked, leftOut) {
  const files = [...ranked];
  const out = [...leftOut];
  for (;;) {
    const names = [...out].sort();
    const body = {
      group, source,
      files: [...files].sort((a, b) => a.path.localeCompare(b.path)),
      left_out: names.length > LEFT_OUT_MAX ? [...names.slice(0, LEFT_OUT_MAX), `and ${names.length - LEFT_OUT_MAX} more`] : names,
    };
    if (!files.length || (bytes(JSON.stringify(body.files)) <= GROUP_MAX_BYTES && bytes(JSON.stringify(body)) <= BODY_MAX_BYTES)) return { body, left: out.length };
    out.push(`${files.pop().path} (the group's copy is full)`);
  }
}

/**
 * The files of one group to copy, from a listing of what exists: `{ path, size, mtime? }` relative to the group's
 * root. Takes the named files, then every .md in the named folders (notes: the newest NOTES_KEPT dated notes) in
 * copyOrder, and stops before the group's caps. Returns `{ take, left_out }`; left_out names every file not copied
 * and why.
 */
export function pickFiles(group, listing, reserved = { files: 0, bytes: 0 }) {
  const g = MEMORY_GROUPS[group];
  if (!g) throw new Error(`unknown group ${group}`);
  const take = [];
  const leftOut = [];
  const wanted = (listing ?? []).filter(({ path }) => {
    if (g.files.includes(path)) return true;
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
    return g.dirs.includes(dir);
  });
  const notes = wanted.filter(({ path }) => /^notes\/\d{4}-\d{2}-\d{2}\.md$/.test(path)).map(({ path }) => path).sort();
  const oldNotes = new Set(notes.slice(0, Math.max(0, notes.length - NOTES_KEPT)));
  let total = 0;
  for (const f of [...wanted].sort(copyOrder(group))) {
    if (f.path.startsWith(INDEX_PREFIX)) { leftOut.push(`${f.path} (that name is the index's)`); continue; }
    if (!SAFE_PATH.test(f.path)) { leftOut.push(`${f.path} (its name can't be copied)`); continue; }
    if (oldNotes.has(f.path)) { leftOut.push(`${f.path} (an older note; kept on the Mac only)`); continue; }
    if (f.size > FILE_MAX_BYTES) { leftOut.push(`${f.path} (over ${FILE_MAX_BYTES} bytes)`); continue; }
    if (take.length >= FILES_MAX - reserved.files) { leftOut.push(`${f.path} (past the copy's ${FILES_MAX}-file limit)`); continue; }
    if (total + f.size > GROUP_MAX_BYTES * 0.9 - reserved.bytes) { leftOut.push(`${f.path} (the group's copy is full)`); continue; }
    total += f.size;
    take.push(f.path);
  }
  return { take: take.sort(), left_out: leftOut.sort() };
}

/**
 * The copy a run off the Mac reads: the newest of the Mac's and a cloud run's, file by file. A cloud run's note
 * written after the Mac's copy wins for that file; every other file is the Mac's. Pure.
 */
export function mergedCopy(mac, cloud) {
  const byPath = new Map();
  for (const f of mac?.files ?? []) byPath.set(f.path, { ...f, from: "mac", at: mac.at });
  for (const f of cloud?.files ?? []) {
    const had = byPath.get(f.path);
    if (!had || (cloud.at ?? 0) > (mac?.at ?? 0)) byPath.set(f.path, { ...f, from: "cloud", at: cloud.at });
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** When the Mac last finished a copy, and when the Worker started expecting one (ms). */
export const COPY_SEEN_KEY = "memory_copy_seen";
export const COPY_WATCH_KEY = "memory_copy_watch_since";
