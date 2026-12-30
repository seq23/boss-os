/**
 * SIMONE'S MEMORY, COPIED OFF THE MAC: the Mac's half and a cloud run's half.
 *
 * The owner, 16 Dec 2026: "for files off mac i want u to keep the original copy on mac and just have a copy off mac".
 * So the Mac only READS her files and posts a copy to Boss OS (PUT /api/boss/simone/memory-copy). Nothing here writes,
 * moves or deletes a file under ~/Work, ~/.claude or ~/HANDOFF.md: `pushMemoryCopy` opens them read-only, and
 * `pullMemoryCopy` writes only into the folder it is given and never over a file that is already there.
 *
 * The groups and their rules live in src/shared/boss/simone/memoryCopy.mjs; tests/simoneMemoryCopy.test.ts holds both.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { copyOrder, fitCopy, INDEX_PREFIX, MEMORY_GROUPS, pickFiles, sheetIndex } from "../../../src/shared/boss/simone/memoryCopy.mjs";

/** What exists of one group under `home`: `{ path, size, mtime }`, relative to the group's root. Missing folders are empty. */
export async function listGroup(home, group, fs = { readdir, stat }) {
  const g = MEMORY_GROUPS[group];
  const root = join(home, g.root);
  const out = [];
  for (const name of g.files) {
    const s = await fs.stat(join(root, name)).catch(() => null);
    if (s?.isFile()) out.push({ path: name, size: s.size, mtime: Number(s.mtimeMs ?? 0) });
  }
  for (const dir of g.dirs) {
    const names = await fs.readdir(join(root, dir)).catch(() => []);
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const path = dir === "." ? name : `${dir}/${name}`;
      if (out.some((f) => f.path === path)) continue;
      const s = await fs.stat(join(root, path)).catch(() => null);
      if (s?.isFile()) out.push({ path, size: s.size, mtime: Number(s.mtimeMs ?? 0) });
    }
  }
  return out;
}

const digest = (files) => createHash("sha256").update(JSON.stringify(files)).digest("hex");

/**
 * The Mac's half: read every group, and post the ones that changed since the last copy. Read-only on her files; the
 * only file it writes is its own stamp (default ~/.boss-os/simone-memory-copy.json). A file that holds what looks
 * like a key is left out of the copy by name, never sent. Returns one line per group, and `say`s each as it is done. A
 * group Boss OS refuses never stops the others: after all groups it throws, naming each refused one.
 */
export async function pushMemoryCopy(api, {
  home = homedir(),
  source = "mac",
  stampFile = join(home, ".boss-os", "simone-memory-copy.json"),
  hasCredential = () => false,
  fs = { readdir, stat, readFile, writeFile, mkdir },
  say = () => {},
  waits = [2_000, 10_000],
} = {}) {
  const stamps = JSON.parse(await fs.readFile(stampFile, "utf8").catch(() => "{}") || "{}");
  const lines = [];
  const done = (line) => { lines.push(line); say(line); };
  const refused = [];
  for (const group of Object.keys(MEMORY_GROUPS)) {
    const listing = await listGroup(home, group, fs);
    // A group whose folder is missing is unavailable here: nothing is posted. A folder that is there but now empty
    // still posts its empty copy once, so a removed task sheet is not brought back from an old copy.
    const rootThere = await fs.stat(join(home, MEMORY_GROUPS[group].root)).then((s) => s.isDirectory(), () => false);
    if (!listing.length && (!rootThere || stamps[`${group}:${source}`] === undefined)) { done(`${group}: nothing on this machine`); continue; }
    // The task sheets also go as line 1 of every sheet, so a run off the Mac knows all the work.
    let index = { files: [], listed: 0, bytes: 0 };
    if (group === "tasks") {
      const sheets = [];
      for (const { path, mtime } of listing) {
        if (path.startsWith(INDEX_PREFIX)) continue;
        const text = await fs.readFile(join(home, MEMORY_GROUPS[group].root, path), "utf8").catch(() => null);
        const first = text === null ? "(couldn't be read)" : text.split("\n", 1)[0].trim();
        sheets.push({ path, mtime, line: hasCredential(first) ? "(line 1 holds what looks like a key; kept on the Mac only)" : first });
      }
      index = sheetIndex(sheets);
    }
    const { take, left_out } = pickFiles(group, listing, { files: index.files.length, bytes: index.bytes });
    const files = [];
    for (const path of take) {
      const full = join(home, MEMORY_GROUPS[group].root, path);
      const text = await fs.readFile(full, "utf8").catch(() => null);
      if (text === null) { left_out.push(`${path} (couldn't be read)`); continue; }
      if (hasCredential(text)) { left_out.push(`${path} (holds what looks like a key; kept on the Mac only)`); continue; }
      const s = await fs.stat(full).catch(() => null);
      files.push({ path, text, ...(s?.mtime ? { modified: new Date(s.mtime).toISOString() } : {}) });
    }
    const order = copyOrder(group);
    const listed = new Map(listing.map((f) => [f.path, f]));
    // The index goes first, so a full copy drops sheets before it drops the index.
    const { body, left } = fitCopy(group, source, [...index.files, ...files.sort((a, b) => order(listed.get(a.path), listed.get(b.path)))], left_out);
    const hash = digest({ files: body.files, left_out: body.left_out });
    if (stamps[`${group}:${source}`] === hash) { done(`${group}: unchanged (${body.files.length} files)`); continue; }
    try {
      await sendCopy(api, body, waits);
    } catch (e) {
      refused.push(`${group}: ${String(e?.message ?? e)}`);
      continue;
    }
    stamps[`${group}:${source}`] = hash;
    const copied = body.files.filter((f) => !f.path.startsWith(INDEX_PREFIX)).length;
    const first = group === "tasks" ? `, line 1 of ${index.listed} of ${listing.length} sheets` : "";
    done(`${group}: copied ${copied} files${left ? `, ${left} left on the Mac only` : ""}${first}`);
  }
  await fs.mkdir(dirname(stampFile), { recursive: true });
  await fs.writeFile(stampFile, JSON.stringify(stamps, null, 2));
  if (refused.length) throw new Error(refused.join("; "));
  return lines;
}

/** A dropped connection is tried again (most failed copies were "fetch failed"); the last error is the one reported. */
async function sendCopy(api, body, waits) {
  for (let i = 0; ; i += 1) {
    try {
      return await api("PUT", "/memory-copy", body);
    } catch (e) {
      if (i >= waits.length) throw e;
      await new Promise((done) => setTimeout(done, waits[i]));
    }
  }
}

/**
 * A FAILED COPY REACHES SIMONE THE SAME DAY (30 Dec 2026: 743 failures sat in a log). `error` is this tick's copy
 * failure, or null when it copied. The alarm is kept in `file` until Boss OS takes it, so a copy that failed because
 * Boss OS was unreachable is still told on the next tick.
 */
export async function reportCopy(api, error, { file = join(homedir(), ".boss-os", "simone-memory-copy-alarm.json"), fs = { readFile, writeFile, mkdir }, say = () => {}, now = Date.now() } = {}) {
  const state = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}") || "{}");
  const next = { ...state };
  // `since` names one failing streak, so a second failure on the same day is its own alarm.
  if (error) {
    if (!state.failing) next.since = new Date(now).toISOString();
    next.failing = true;
    next.unsent = String(error?.message ?? error).slice(0, 300);
  } else if (state.failing) {
    next.failing = false;
    say("good again after a failed copy");
  }
  const write = async () => {
    await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(next));
  };
  await write();
  if (!next.unsent) return;
  await api("POST", "/memory-copy/failed", { why: next.unsent, since: next.since });
  delete next.unsent;
  await write();
}

/**
 * The Mac tick's copy: send what changed, say the copy went through, and put a failure on Simone's list. True when
 * something failed. A failed copy is named and the tick goes on, since her run still has the originals here.
 */
export async function macMemoryCopy(api, { push = pushMemoryCopy, report = reportCopy, hasCredential, say = (line) => console.log(`OUTPUT memory copy ${line}`), bad = (line) => console.error(line) } = {}) {
  let failed = false;
  let copyError = null;
  try {
    await push(api, { hasCredential, say });
    // Only a copy that went through counts as seen: off the Mac, and in the Worker, an old stamp is an alarm.
    await api("POST", "/memory-copy/ran", {});
    say("confirmed to Boss OS");
  } catch (e) {
    bad(`NAMED STOP [MEMORY_COPY_FAILED] Simone's memory couldn't be copied off the Mac: ${String(e?.message ?? e).slice(0, 200)}`);
    failed = true;
    copyError = e;
  }
  try {
    await report(api, copyError, { say });
  } catch (e) {
    bad(`NAMED STOP [MEMORY_ALARM_FAILED] the failed copy couldn't be put on Simone's list; tried again next tick: ${String(e?.message ?? e).slice(0, 200)}`);
    failed = true;
  }
  return failed;
}

/**
 * A cloud run's half: write the copy into `dest` (a fresh home for the run, never the Mac's), group by group. Never
 * writes over a file that is already there and never outside `dest`. Returns the count written per group.
 */
export const COPY_MARKER = "_copy.json";

export async function pullMemoryCopy(api, { dest, fs = { mkdir, writeFile, stat } } = {}) {
  if (!dest) throw new Error("NAMED STOP [NO_DESTINATION] a copy is written only into a folder made for the run");
  const out = {};
  for (const group of Object.keys(MEMORY_GROUPS)) {
    const copy = await api("GET", `/memory-copy?group=${group}`);
    const root = resolve(dest, MEMORY_GROUPS[group].root);
    let written = 0;
    for (const f of copy?.files ?? []) {
      const full = resolve(root, f.path);
      if (relative(resolve(dest), full).startsWith("..") || !full.startsWith(root + sep)) continue;
      if (await fs.stat(full).then(() => true, () => false)) continue;
      await fs.mkdir(dirname(full), { recursive: true });
      await fs.writeFile(full, f.text, { flag: "wx" });
      written += 1;
    }
    out[group] = written;
    // Says to the run that this is a copy, with or without an index, and when the Mac last confirmed it.
    if (group === "tasks") {
      await fs.mkdir(root, { recursive: true });
      const marker = JSON.stringify({ mac_at: copy?.mac_at ?? null, seen_at: copy?.seen_at ?? null });
      await fs.writeFile(resolve(root, COPY_MARKER), marker, { flag: "wx" }).catch((e) => {
        if (e?.code !== "EEXIST") throw e;
      });
    }
  }
  return out;
}
