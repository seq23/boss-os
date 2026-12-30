import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BODY_MAX_BYTES, copyProblems, FILES_MAX, fitCopy, LEFT_OUT_MAX, mergedCopy, NOTES_KEPT, pickFiles, settingKey, sheetIndex } from "../src/shared/boss/simone/memoryCopy.mjs";
import { macMemoryCopy, pullMemoryCopy, pushMemoryCopy, reportCopy } from "../scripts/ops/lib/simone-memory-copy.mjs";
import { runSimone, simoneMemory } from "../scripts/ops/simone.mjs";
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
    const sheets = body.files.filter((f: any) => !f.path.startsWith("_index-"));
    expect(lines).toContain(`tasks: copied ${sheets.length} files, ${1001 - sheets.length} left on the Mac only, line 1 of 1001 of 1001 sheets`);
    // A sheet that did not fit is still known: its line 1 goes in the index, which travels first.
    expect(body.files[0].path).toBe("_index-1.md");
    expect(body.files[0].text).toContain('sheet-0000-with-a-long-enough-name-to-weigh-something.md\t"quoted"\n');
  });

  it("lists the open sheets first in the index, then the newest", () => {
    const index = sheetIndex([
      { path: "old-done.md", line: "STATUS: PASS 1", mtime: 1 },
      { path: "old-open.md", line: "STATUS: review 2", mtime: 2 },
      { path: "new-done.md", line: "STATUS: PASS 3", mtime: 3 },
    ]);
    expect(index.files[0]!.text.split("\n").filter(Boolean).map((row) => row.split("\t")[0])).toEqual(["old-open.md", "new-done.md", "old-done.md"]);
  });

  it("keeps a key on line 1 of a sheet out of the index", async () => {
    const home = macHome();
    const puts: any[] = [];
    await pushMemoryCopy(async (_m: string, _p: string, body: any) => void puts.push(body), {
      home, stampFile: join(home, ".boss-os/stamp.json"), hasCredential: (t: string) => t.includes("SECRET-VALUE"),
    });
    writeFileSync(join(home, "Work/tasks/token.md"), "key SECRET-VALUE-123\n");
    puts.length = 0;
    await pushMemoryCopy(async (_m: string, _p: string, body: any) => void puts.push(body), {
      home, stampFile: join(home, ".boss-os/stamp.json"), hasCredential: (t: string) => t.includes("SECRET-VALUE"),
    });
    const sent = JSON.stringify(puts);
    expect(sent).toContain("line 1 holds what looks like a key");
    expect(sent).not.toContain("SECRET-VALUE-123");
  });

  it("tries a dropped connection again before it calls the copy failed", async () => {
    const home = macHome();
    let tries = 0;
    const api = async (_m: string, _p: string, body: any) => {
      if (body.group === "tasks" && (tries += 1) === 1) throw new Error("fetch failed");
      return {};
    };
    const lines = await pushMemoryCopy(api, { home, stampFile: join(home, ".boss-os/stamp.json"), waits: [0, 0] });
    expect(tries).toBe(2);
    expect(lines.join("\n")).toMatch(/tasks: copied 1 files/);
  });

  it("tells Simone a copy failed, keeps the alarm until Boss OS takes it, and says when it is good again", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "simone-alarm-")), "alarm.json");
    const posts: any[] = [];
    let up = false;
    const api = async (method: string, path: string, body: any) => {
      if (!up) throw new Error("fetch failed");
      posts.push({ method, path, body });
      return {};
    };
    await expect(reportCopy(api, new Error("tasks: fetch failed"), { file })).rejects.toThrow("fetch failed");
    expect(posts).toEqual([]);
    up = true;
    const said: string[] = [];
    await reportCopy(api, null, { file, say: (l: string) => said.push(l) });
    expect(posts).toEqual([{ method: "POST", path: "/memory-copy/failed", body: { why: "tasks: fetch failed", since: expect.any(String) } }]);
    expect(said).toEqual(["good again after a failed copy"]);
    await reportCopy(api, null, { file, say: (l: string) => said.push(l) });
    expect(posts).toHaveLength(1);
    expect(said).toHaveLength(1);
  });

  it("a cloud run reads the task sheets and the handoff the Mac copied", async () => {
    const home = macHome();
    writeFileSync(join(home, "Work/tasks/pr-watch.md"), "STATUS: building\nOnly the sheet says: kestrel\n");
    const puts: Record<string, any> = {};
    await pushMemoryCopy(async (_m: string, _p: string, body: any) => void (puts[body.group] = body), { home, stampFile: join(home, ".boss-os/stamp.json") });
    const cloud = mkdtempSync(join(tmpdir(), "simone-cloud-"));
    await pullMemoryCopy(async (_m: string, path: string) => puts[path.split("group=")[1]!], { dest: cloud });
    const memory = JSON.stringify(await simoneMemory(join(cloud, "Work/simone")));
    expect(memory).toContain("Only the sheet says: kestrel");
    expect(memory).toContain("The home handoff.");
    expect(memory).toContain("pr-watch.md\\tSTATUS: building");
  });

  it("a cloud turn with no copy to read gives the call back instead of answering", async () => {
    const calls: string[] = [];
    const api = async (_m: string, path: string) => {
      calls.push(path);
      if (path === "/claim") return { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } };
      return path.startsWith("/memory-copy") ? { files: [] } : { released: true };
    };
    const run = vi.fn(async () => ({ log: "", successful: false, stop: "CLAUDE_LIMIT" }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: [{ lane: "claude_seat", run }], cloudHome: mkdtempSync(join(tmpdir(), "simone-none-")) } as never).catch(() => null);
    const said = err.mock.calls.map((c) => String(c[0])).join("\n");
    err.mockRestore();
    expect(said).toContain("MEMORY_UNREAD");
    expect(run).not.toHaveBeenCalled();
    expect(calls).toContain("/release");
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
    const err: any = await pushMemoryCopy(api, { home, stampFile, waits: [0, 0], say: (l: string) => said.push(l) }).then(() => null, (e) => e);
    expect(err.message).toBe("tasks: 400 refused");
    expect(puts.sort()).toEqual(["handoff", "rules", "simone"]);
    expect(said.join("\n")).toMatch(/handoff: copied 1 files/); // the run's log still counts what did copy
    expect(Object.keys(JSON.parse(readFileSync(stampFile, "utf8"))).sort()).toEqual(["handoff:mac", "rules:mac", "simone:mac"]);
    // The refused group is tried again next run; the kept ones are not posted again.
    puts.length = 0;
    await expect(pushMemoryCopy(api, { home, stampFile, waits: [0, 0] })).rejects.toThrow("tasks: 400 refused");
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

describe("the copy a run off the Mac reads (owed from the review of #1266)", () => {
  /** The Mac's home copied to a fresh one, as a cloud run does it. `seen` is what the server says about the Mac. */
  async function cloudCopy(home: string, seen: string | null = new Date().toISOString()) {
    const puts: Record<string, any> = {};
    // A stamp of its own each time: this server keeps nothing between runs, so every group must be posted again.
    const stampFile = join(mkdtempSync(join(tmpdir(), "simone-stamp-")), "stamp.json");
    await pushMemoryCopy(async (_m: string, _p: string, body: any) => void (puts[body.group] = body), { home, stampFile });
    const cloud = mkdtempSync(join(tmpdir(), "simone-cloud-"));
    const api = async (_m: string, path: string) => ({ ...(puts[path.split("group=")[1]!] ?? { files: [] }), seen_at: seen });
    await pullMemoryCopy(api, { dest: cloud });
    return cloud;
  }
  const memoryOf = (cloud: string, now?: number) => simoneMemory(join(cloud, "Work/simone"), now === undefined ? undefined : { now });

  it("loses one oddly named sheet, not the turn, and names it", async () => {
    const cloud = await cloudCopy(macHome());
    writeFileSync(join(cloud, "Work/simone/tasks/vendor notes.md"), "odd\n");
    const memory = await memoryOf(cloud);
    expect(memory).toContain("Chase the vendor.");
    expect(memory).toContain("vendor notes.md");
    expect(memory).toContain("skipped-files");
  });

  it("still wakes the turn when the Mac has no dated note, so the copy has no notes folder", async () => {
    const home = macHome();
    rmSync(join(home, "Work/simone/notes"), { recursive: true });
    const cloud = await cloudCopy(home);
    expect(existsSync(join(cloud, "Work/simone/notes"))).toBe(false);
    expect(await memoryOf(cloud)).toContain("Chase the vendor.");
  });

  it("still gets the handoff when no task sheet and so no index came", async () => {
    const home = macHome();
    rmSync(join(home, "Work/tasks/pr-watch.md"));
    const cloud = await cloudCopy(home);
    expect(existsSync(join(cloud, "Work/tasks/_index-1.md"))).toBe(false);
    expect(await memoryOf(cloud)).toContain("The home handoff.");
  });

  it("reads past the old 8,000 character cuts, and stays inside one command-line argument", async () => {
    const home = macHome();
    writeFileSync(join(home, "HANDOFF.md"), `${"h ".repeat(5_000)}handoff-tail-word\n`);
    writeFileSync(join(home, "Work/tasks/pr-watch.md"), `STATUS: building\n${"s ".repeat(2_000)}\n`);
    for (let n = 100; n < 280; n++) writeFileSync(join(home, `Work/tasks/job-${n}.md`), `STATUS: PASS done job number ${n} with a longer first line to fill the index\n`);
    writeFileSync(join(home, "Work/tasks/zz-last.md"), "STATUS: PASS index-tail-word\n");
    const small = await memoryOf(await cloudCopy(home));
    expect(small).toContain("handoff-tail-word");
    expect(small).toContain("index-tail-word");
    expect(small).not.toContain("left out of this context");
    for (let n = 0; n < 40; n++) writeFileSync(join(home, `Work/simone/tasks/big-${n}.md`), `${"\u00e9 ".repeat(4_000)}\n`);
    const big = await memoryOf(await cloudCopy(home));
    expect(Buffer.byteLength(big)).toBeGreaterThan(90_000);
    expect(Buffer.byteLength(big)).toBeLessThan(110_000);
    expect(big).toContain("left out of this context for size");
    // Her own long sheets are what gives way, never the Mac's handoff.
    expect(big).toContain("handoff-tail-word");
    // A long call takes its room from the notes: together they still fit in one argument.
    const beside = await simoneMemory(join(await cloudCopy(home), "Work/simone"), { taken: 60_000 });
    expect(Buffer.byteLength(beside) + 60_000).toBeLessThan(131_072);
    expect(beside).toContain("handoff-tail-word");
  });

  it("tells the model when the Mac has not confirmed the copy for two hours, or ever", async () => {
    const now = Date.parse("2026-12-30T12:00:00.000Z");
    const home = macHome();
    expect(await memoryOf(await cloudCopy(home, "2026-12-30T11:00:00.000Z"), now)).not.toContain("WARNING:");
    expect(await memoryOf(await cloudCopy(home, "2026-12-30T09:59:00.000Z"), now)).toMatch(/^WARNING: .*2026-12-30T09:59:00\.000Z/);
    expect(await memoryOf(await cloudCopy(home, null), now)).toMatch(/^WARNING: .*never/);
    // On the Mac itself there is no copy to be stale.
    expect(await simoneMemory(join(home, "Work/simone"), { now })).not.toContain("WARNING:");
  });

  it("fetches none of her private files for a repair turn", async () => {
    const calls: string[] = [];
    const api = async (_m: string, path: string) => {
      calls.push(path);
      if (path === "/claim") return { call: { id: "tsk_fixture", lease: 1, roster: [], message: { source: "tech_request", body: "TEST", context: "", tech: { repo: "west-peek-os", component: "TEST" } } } };
      return {};
    };
    const run = vi.fn(async () => ({ log: "", successful: false, stop: "CLAUDE_LIMIT" }));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: [{ lane: "claude_seat", run }], cloudHome: mkdtempSync(join(tmpdir(), "simone-repair-")) } as never).catch(() => null);
    err.mockRestore();
    expect(run).toHaveBeenCalled();
    expect(calls.filter((path) => path.startsWith("/memory-copy"))).toEqual([]);
  });

  it("says the Mac's copy ran only when it went through", async () => {
    const paths: string[] = [];
    const api = async (_m: string, path: string) => void paths.push(path);
    const said: string[] = [];
    const quiet = { report: async () => {}, say: (line: string) => void said.push(line), bad: () => {} };
    expect(await macMemoryCopy(api, { ...quiet, push: async () => [] })).toBe(false);
    expect([paths, said]).toEqual([["/memory-copy/ran"], ["confirmed to Boss OS"]]);
    expect(await macMemoryCopy(api, { ...quiet, push: async () => { throw new Error("tasks: fetch failed"); } })).toBe(true);
    expect([paths, said]).toEqual([["/memory-copy/ran"], ["confirmed to Boss OS"]]);
  });

  it("names each failing streak, so a second failure the same day is not swallowed", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "alarm-")), "alarm.json");
    const sent: any[] = [];
    const api = async (_m: string, _p: string, body: any) => void sent.push(body);
    const at = (hour: number) => ({ file, now: Date.parse(`2026-12-30T${String(hour).padStart(2, "0")}:00:00.000Z`) });
    await reportCopy(api, new Error("one"), at(1));
    await reportCopy(api, new Error("still"), at(2));
    await reportCopy(api, null, at(3));
    await reportCopy(api, new Error("two"), at(4));
    expect(sent.map((b) => b.since)).toEqual(["2026-12-30T01:00:00.000Z", "2026-12-30T01:00:00.000Z", "2026-12-30T04:00:00.000Z"]);
  });
});
