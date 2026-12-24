import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BODY_MAX_BYTES, copyProblems, FILES_MAX, fitCopy, LEFT_OUT_MAX, mergedCopy, NOTES_KEPT, pickFiles, settingKey } from "../src/shared/boss/simone/memoryCopy.mjs";
import { pullMemoryCopy, pushMemoryCopy } from "../scripts/ops/lib/simone-memory-copy.mjs";
import { sendKey } from "../scripts/ops/lib/send-once.mjs";
import { errandMail, postErrandMail, resendDuplicate } from "../scripts/ops/notify.mjs";

/** Every file under `dir` with its bytes and modified time: what "the originals stay as they are" means. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out[p.slice(dir.length)] = `${readFileSync(p, "utf8")}@${statSync(p).mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

function macHome() {
  const home = mkdtempSync(join(tmpdir(), "simone-home-"));
  mkdirSync(join(home, "Work/simone/notes"), { recursive: true });
  mkdirSync(join(home, "Work/simone/tasks"), { recursive: true });
  mkdirSync(join(home, "Work/tasks"), { recursive: true });
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, "Work/simone/owner-notes.md"), "She likes mornings clear.\n");
  writeFileSync(join(home, "Work/simone/HANDOFF.md"), "Left off at the vendor reply.\n");
  for (let d = 1; d <= NOTES_KEPT + 2; d++) writeFileSync(join(home, `Work/simone/notes/2026-11-${String(d).padStart(2, "0")}.md`), `note ${d}\n`);
  writeFileSync(join(home, "Work/simone/tasks/vendor.md"), "Chase the vendor.\n");
  writeFileSync(join(home, "Work/simone/tasks/keys.md"), "the key is SECRET-VALUE-123\n");
  writeFileSync(join(home, "Work/tasks/pr-watch.md"), "Watch the PRs.\n");
  writeFileSync(join(home, ".claude/CLAUDE.md"), "Her rules.\n");
  writeFileSync(join(home, "HANDOFF.md"), "The home handoff.\n");
  return home;
}

describe("Simone's memory copy (16 Dec 2026: the original stays on the Mac, a copy goes off it)", () => {
  it("copies every group, read-only: not one original changes, and a file with a key stays on the Mac", async () => {
    const home = macHome();
    const before = snapshot(home);
    const puts: any[] = [];
    const api = async (method: string, path: string, body: any) => { puts.push({ method, path, body }); return { kept: body.files.length }; };
    const stampFile = join(mkdtempSync(join(tmpdir(), "stamp-")), "stamp.json");
    const lines = await pushMemoryCopy(api, { home, stampFile, hasCredential: (t: string) => t.includes("SECRET-VALUE") });
    // The originals: byte for byte and time for time.
    expect(snapshot(home)).toEqual(before);
    expect(puts.map((p) => p.body.group).sort()).toEqual(["handoff", "rules", "simone", "tasks"]);
    const simone = puts.find((p) => p.body.group === "simone").body;
    const paths = simone.files.map((f: any) => f.path);
    expect(paths).toContain("owner-notes.md");
    expect(paths).toContain("HANDOFF.md");
    expect(paths).toContain("tasks/vendor.md");
    expect(paths).not.toContain("tasks/keys.md");
    expect(paths.filter((p: string) => p.startsWith("notes/")).length).toBe(NOTES_KEPT);
    expect(simone.left_out.join(" ")).toMatch(/tasks\/keys\.md \(holds what looks like a key/);
    expect(JSON.stringify(puts)).not.toContain("SECRET-VALUE");
    expect(puts.find((p) => p.body.group === "handoff").body.files).toEqual([expect.objectContaining({ path: "HANDOFF.md", text: "The home handoff.\n" })]);
    expect(lines.join("\n")).toMatch(/simone: copied/);
    // Nothing changed, so the next tick posts nothing.
    puts.length = 0;
    const again = await pushMemoryCopy(api, { home, stampFile, hasCredential: (t: string) => t.includes("SECRET-VALUE") });
    expect(puts).toEqual([]);
    expect(again.every((l: string) => /unchanged/.test(l))).toBe(true);
    expect(snapshot(home)).toEqual(before);
  });

  it("copies the newest of far more files than one copy holds, inside every limit the route sets", async () => {
    // Her task folder, 24 Dec 2026: over a thousand sheets, and the whole copy was refused for it on every run.
    const home = mkdtempSync(join(tmpdir(), "simone-many-"));
    mkdirSync(join(home, "Work/tasks"), { recursive: true });
    for (let i = 0; i < 1000; i++) {
      const file = join(home, `Work/tasks/sheet-${String(i).padStart(4, "0")}-with-a-long-enough-name-to-weigh-something.md`);
      writeFileSync(file, `"quoted"\n`.repeat(i === 999 ? 400 : 100));
      utimesSync(file, 1_700_000_000 + i, 1_700_000_000 + i);
    }
    writeFileSync(join(home, "Work/tasks/café.md"), "a name the route refuses\n");
    const puts: any[] = [];
    const api = async (_m: string, _p: string, body: any) => {
      // The route's own two checks, in its order.
      if (Buffer.byteLength(JSON.stringify(body)) > BODY_MAX_BYTES) throw new Error("413");
      if (copyProblems(body).length) throw new Error(copyProblems(body).join("; "));
      puts.push(body);
      return {};
    };
    const lines = await pushMemoryCopy(api, { home, stampFile: join(home, ".boss-os/stamp.json") });
    const body = puts[0];
    expect(body.files.length).toBeGreaterThan(100);
    expect(body.files.length).toBeLessThanOrEqual(FILES_MAX);
    expect(body.files.map((f: any) => f.path)).toContain("sheet-0999-with-a-long-enough-name-to-weigh-something.md"); // the newest, though the largest
    expect(body.files.map((f: any) => f.path)).not.toContain("sheet-0000-with-a-long-enough-name-to-weigh-something.md");
    // The line counts every file left behind; the list it sends is short and says how many more.
    expect(body.left_out.length).toBe(LEFT_OUT_MAX + 1);
    expect(body.left_out).toContain("café.md (its name can't be copied)");
    expect(lines).toContain(`tasks: copied ${body.files.length} files, ${1001 - body.files.length} left on the Mac only`);
  });

  it("cuts a copy that grows when sent until it fits, dropping the last in order first", () => {
    const files = Array.from({ length: 6 }, (_, i) => ({ path: `f${i}.md`, text: "\u0001".repeat(40_000) })); // 6 bytes each as sent
    const { body, left } = fitCopy("tasks", "mac", files, []);
    expect(copyProblems(body)).toEqual([]);
    expect(body.files.map((f) => f.path)).toEqual(["f0.md", "f1.md", "f2.md"]);
    expect(left).toBe(3);
  });

  it("copies the other groups when one is refused, keeps their stamp, and still says which failed", async () => {
    const home = macHome();
    const stampFile = join(home, ".boss-os/stamp.json");
    const puts: string[] = [];
    const api = async (_m: string, _p: string, body: any) => {
      if (body.group === "tasks") throw new Error("400 refused");
      puts.push(body.group);
      return {};
    };
    const said: string[] = [];
    const err: any = await pushMemoryCopy(api, { home, stampFile, say: (l: string) => said.push(l) }).then(() => null, (e) => e);
    expect(err.message).toBe("tasks: 400 refused");
    expect(puts.sort()).toEqual(["handoff", "rules", "simone"]);
    expect(said.join("\n")).toMatch(/handoff: copied 1 files/); // the run's log still counts what did copy
    expect(Object.keys(JSON.parse(readFileSync(stampFile, "utf8"))).sort()).toEqual(["handoff:mac", "rules:mac", "simone:mac"]);
    // The refused group is tried again next run; the kept ones are not posted again.
    puts.length = 0;
    await expect(pushMemoryCopy(api, { home, stampFile })).rejects.toThrow("tasks: 400 refused");
    expect(puts).toEqual([]);
  });

  it("posts an empty copy once a copied folder empties, and nothing for a folder that is not there", async () => {
    const home = mkdtempSync(join(tmpdir(), "simone-empty-"));
    mkdirSync(join(home, "Work/tasks"), { recursive: true });
    writeFileSync(join(home, "Work/tasks/pr-watch.md"), "Watch the PRs.\n");
    const puts: any[] = [];
    const api = async (_m: string, _p: string, body: any) => { puts.push(body); return {}; };
    const stampFile = join(home, ".boss-os/stamp.json");
    await pushMemoryCopy(api, { home, stampFile });
    expect(puts.map((b) => b.group)).toEqual(["tasks"]);
    rmSync(join(home, "Work/tasks/pr-watch.md"));
    puts.length = 0;
    await pushMemoryCopy(api, { home, stampFile });
    expect(puts).toEqual([{ group: "tasks", source: "mac", files: [], left_out: [] }]);
    puts.length = 0;
    rmSync(join(home, "Work/tasks"), { recursive: true });
    await pushMemoryCopy(api, { home, stampFile });
    expect(puts).toEqual([]);
  });

  it("writes a run's copy only into its own folder, never over a file that is there, never outside it", async () => {
    const dest = mkdtempSync(join(tmpdir(), "cloud-home-"));
    mkdirSync(join(dest, "Work/simone"), { recursive: true });
    writeFileSync(join(dest, "Work/simone/HANDOFF.md"), "already here\n");
    const api = async (_m: string, path: string) => path.endsWith("group=simone")
      ? { files: [{ path: "HANDOFF.md", text: "from the copy\n" }, { path: "notes/2026-12-16.md", text: "today\n" }, { path: "../../escape.md", text: "no" }] }
      : { files: [] };
    const out = await pullMemoryCopy(api, { dest });
    expect(out.simone).toBe(1);
    expect(readFileSync(join(dest, "Work/simone/HANDOFF.md"), "utf8")).toBe("already here\n");
    expect(readFileSync(join(dest, "Work/simone/notes/2026-12-16.md"), "utf8")).toBe("today\n");
    expect(existsSync(join(dest, "escape.md"))).toBe(false);
    await expect(pullMemoryCopy(api, {} as any)).rejects.toThrow(/NO_DESTINATION/);
  });

  it("refuses a copy that is not plain markdown files in a known group", () => {
    expect(copyProblems({ group: "simone", source: "mac", files: [{ path: "owner-notes.md", text: "x" }] })).toEqual([]);
    expect(copyProblems({ group: "secrets", source: "mac", files: [] })).toEqual([expect.stringMatching(/unknown group/)]);
    expect(copyProblems({ group: "simone", source: "laptop", files: [] })).toEqual([expect.stringMatching(/unknown source/)]);
    expect(copyProblems({ group: "simone", source: "mac", files: [{ path: "../x.md", text: "x" }] })[0]).toMatch(/not a plain \.md path/);
    expect(copyProblems({ group: "simone", source: "mac", files: [{ path: "/etc/x.md", text: "x" }] })[0]).toMatch(/not a plain \.md path/);
    expect(copyProblems({ group: "simone", source: "mac", files: [{ path: "run.sh", text: "x" }] })[0]).toMatch(/not a plain \.md path/);
    expect(copyProblems({ group: "simone", source: "mac", files: [{ path: "a.md", text: "x".repeat(200_001) }] })[0]).toMatch(/over 200000 bytes/);
  });

  it("keeps the Mac's copy and a cloud run's apart, and reads the newer one file by file", () => {
    expect(settingKey("simone", "mac")).not.toBe(settingKey("simone", "cloud"));
    const mac = { group: "simone", source: "mac", at: 100, files: [{ path: "HANDOFF.md", text: "mac" }, { path: "owner-notes.md", text: "notes" }] };
    const cloud = { group: "simone", source: "cloud", at: 200, files: [{ path: "HANDOFF.md", text: "cloud" }] };
    expect(mergedCopy(mac, cloud).map((f) => [f.path, f.text, f.from])).toEqual([["HANDOFF.md", "cloud", "cloud"], ["owner-notes.md", "notes", "mac"]]);
    expect(mergedCopy({ ...mac, at: 300 }, cloud).map((f) => f.text)).toEqual(["mac", "notes"]);
    expect(pickFiles("tasks", [{ path: "pr-watch.md", size: 10 }, { path: "deep/x.md", size: 5 }]).take).toEqual(["pr-watch.md"]);
  });
});

describe("no email is sent twice while two copies of her commands run", () => {
  it("gives each item one key, a new key only for new words", () => {
    expect(sendKey("errand", "cmd_1")).toBe("simone:errand:cmd_1");
    expect(sendKey("notice", "cmd_1", { a: 1 })).toBe(sendKey("notice", "cmd_1", { a: 1 }));
    expect(sendKey("notice", "cmd_1", { a: 1 })).not.toBe(sendKey("notice", "cmd_1", { a: 2 }));
    expect(sendKey("errand-follow-up", "cmd_1", "yes").length).toBeLessThanOrEqual(256);
    expect(() => sendKey("errand", "")).toThrow();
    expect(() => sendKey("other" as any, "cmd_1")).toThrow();
  });

  it("reads Resend's 409s as sent elsewhere or being sent, and anything else as not a duplicate", () => {
    expect(resendDuplicate(409, { name: "invalid_idempotent_request" })).toBe("sent_elsewhere");
    expect(resendDuplicate(409, { name: "concurrent_idempotent_requests" })).toBe("busy");
    expect(resendDuplicate(409, { name: "something_else" })).toBeNull();
    expect(resendDuplicate(422, { name: "invalid_idempotent_request" })).toBeNull();
  });

  it("sends the errand's key and reports a second copy's send as a duplicate, not a failure", async () => {
    const seen: any[] = [];
    const fetchImpl = async (_url: string, init: any) => {
      seen.push(init.headers);
      return new Response(JSON.stringify({ name: "invalid_idempotent_request", message: "same key, other body" }), { status: 409 });
    };
    const payload = errandMail({ to: "venue@example.test", subject: "A table", text: "Please hold a table." });
    const r = await postErrandMail(payload, fetchImpl as any, { key: "re_test", commandId: "cmd_1", idempotencyKey: "simone:errand:cmd_1" });
    expect(seen[0]["Idempotency-Key"]).toBe("simone:errand:cmd_1");
    expect(r).toMatchObject({ ok: false, duplicate: "sent_elsewhere" });
  });
});
