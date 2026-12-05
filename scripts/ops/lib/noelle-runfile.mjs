/**
 * HER RUN FOLDER, TOUCHED FROM OUTSIDE HER SANDBOX (the #707 recheck, 4 Dec 2026). Her sandbox may write her run folder
 * (~/.boss-os/noelle/runs/<run>) and ~/Work/noelle, so anything there may be a link she planted: a symlink or a hard
 * link to an owner file (~/.npmrc, ~/.codex/auth.json, an SSH key), a FIFO, or a folder. The launcher, the lanes and the
 * broker run outside her walls, so a plain readFileSync/writeFileSync there follows the link and reads or overwrites
 * the owner file for her. Every touch of her folders from outside goes through these two:
 *   readRunFile   opens with O_NOFOLLOW (a symlink is refused by the kernel, never raced) and O_NONBLOCK (a FIFO never
 *                 hangs it), then judges the OPEN file: a plain file, one link (nlink 1, so no hard link to an owner
 *                 file), at most `max` bytes. A file that is not there is { missing: true }; anything else refused is
 *                 NAMED STOP [RUN_FILE_REFUSED].
 *   writeRunFile  removes whatever is at the name (a planted link goes, never its target), then creates the file new
 *                 with O_CREAT|O_EXCL|O_NOFOLLOW: a link planted in between makes the create fail (EEXIST), never
 *                 follow. Refused the same way.
 * Both take a bare file name directly inside `dir`: a name with a slash or `..` is refused before any open, so the
 * only folder walked is `dir`, which her sandbox cannot replace (its parent is not hers to write).
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

export const RUN_FILE_MAX = 512 * 1024;
const NAME = /^(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const refuse = (name, why) => new Error(`NAMED STOP [RUN_FILE_REFUSED] ${name} ${why}; nothing was read from or written through it`);

function checkName(name) {
  if (!NAME.test(String(name ?? ""))) throw refuse(String(name).slice(0, 60), "is not a bare file name directly in her run folder");
}

/** { text, modified } of `dir/name`, or { missing: true }; throws NAMED STOP [RUN_FILE_REFUSED] on a link, FIFO, folder or oversize file. */
export function readRunFile(dir, name, { max = RUN_FILE_MAX } = {}) {
  checkName(name);
  let fd;
  try {
    fd = openSync(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (e?.code === "ENOENT") return { missing: true };
    throw refuse(name, e?.code === "ELOOP" || e?.code === "EMLINK" ? "is a symbolic link" : `could not be opened (${e?.code ?? "unknown"})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw refuse(name, "is not a plain file");
    if (st.nlink !== 1) throw refuse(name, `has ${st.nlink} links (a hard link to another file)`);
    if (st.size > max) throw refuse(name, `is ${st.size} bytes, over the ${max}-byte cap`);
    const buf = Buffer.alloc(max + 1);
    let got = 0, n;
    while (got <= max && (n = readSync(fd, buf, got, max + 1 - got, null)) > 0) got += n;
    if (got > max) throw refuse(name, `grew past the ${max}-byte cap while it was read`);
    return { text: buf.subarray(0, got).toString("utf8"), modified: st.mtime.toISOString().slice(0, 10) };
  } finally { closeSync(fd); }
}

/** Writes `text` to `dir/name` as a new file, never through a link planted there; throws NAMED STOP [RUN_FILE_REFUSED]. */
export function writeRunFile(dir, name, text, { mode = 0o644 } = {}) {
  checkName(name);
  const file = join(dir, name);
  let st = null;
  try { st = lstatSync(file); } catch (e) { if (e?.code !== "ENOENT") throw refuse(name, `could not be checked (${e?.code ?? "unknown"})`); }
  if (st?.isDirectory()) throw refuse(name, "is a folder");
  if (st) { try { unlinkSync(file); } catch (e) { if (e?.code !== "ENOENT") throw refuse(name, `could not be replaced (${e?.code ?? "unknown"})`); } }
  let fd;
  try { fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode); }
  catch (e) { throw refuse(name, e?.code === "EEXIST" ? "was planted again while it was being replaced" : `could not be created (${e?.code ?? "unknown"})`); }
  try {
    const buf = Buffer.from(String(text), "utf8");
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
  } finally { closeSync(fd); }
}
