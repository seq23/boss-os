/*
 * SIMONE HAS NONE OF THE FLAWS FOUND IN WREN AND WALKER (28 Nov 2026, her ask: "did u make sure simone has all the
 * things that we found were messed up with walker/wren"). One row per HOW IT BREAKS line of the brief, on the real
 * broker (real Git, the real socket) where the path allows it. The Worker half is tests/boss/simoneParity.test.ts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import VAULT from "../scripts/vault/cloudflare-mapping.json" with { type: "json" };
import { carriesSecretLine, containsCredential, decodedViews, MAX_VIEWS, VAULT_NAMES } from "../src/shared/boss/service/secretLines.mjs";
import { chiefSignoff, protectedChiefPath, verdictStatus, VERDICT_CONTEXT } from "../scripts/ops/simone/chief-signoff.mjs";
import { simoneGitHub } from "../scripts/ops/simone/github.mjs";
import { publicDraftProblem, readDraft, repoKnownRuns, runReadings, sandboxReadRoots } from "../scripts/ops/simone/public-draft.mjs";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";

const KEY = "fx-live-9f8e7d6c5b4a3210zyxw";
const b64 = (text: string) => Buffer.from(text).toString("base64");
const b64url = (text: string) => Buffer.from(text).toString("base64url");

describe("the secret scrub reads every vault name and every encoding", () => {
  it("counts every name the vault holds, read from the vault's own names list", () => {
    const names = new Set([...VAULT.secret_names, ...Object.keys(VAULT.not_synced)]);
    expect(new Set(VAULT_NAMES)).toEqual(names);
    for (const name of ["GSC_SERVICE_ACCOUNT_JSON", "BOSS_OS_SECRET_HANDOFF_KEY", "GITHUB_SEQ23_PAT", "ASC_API_KEY_P8",
      "PBS_RCLONE_CONF", "KMP_PLAY_REVIEW_CODE", "CAL_ICS_SEQ_TAYLOR", "DWB_TURNSTILE_SECRET_KEY"]) {
      expect(containsCredential(`out: ${KEY}`, { [name]: KEY }), name).toBe(true);
    }
    const missed = VAULT_NAMES.filter((name) => !containsCredential(`out: ${KEY}`, { [name]: KEY }));
    // Only identifiers and keys published by design are left out, by their own suffix.
    expect(missed.every((name) => /(?:_ID(?:_NEW)?|_PUBLISHABLE|_PUBLIC_KEY|_SITE_KEY)$/.test(name)), missed.join(" ")).toBe(true);
    // A value that is only an address is an identifier: her own mail shows it on every read.
    expect(containsCredential("To: owner@example.test", { BOSS_NOTIFY_TO: "owner@example.test" })).toBe(false);
  });

  it("catches base64, base64url, wrapped MIME base64, quoted-printable and nested encodings", () => {
    const env = { GSC_SERVICE_ACCOUNT_JSON: KEY };
    const mime = b64(`Hello,\r\nhere it is: ${KEY}\r\nthanks\r\n`).replace(/(.{76})/g, "$1\r\n");
    const qp = `key=3D${KEY.slice(0, 9)}=\r\n${KEY.slice(9)}`;
    const gmail = JSON.stringify({ payload: { parts: [{ body: { data: b64url(`body ${KEY}`) } }] } });
    for (const [label, text] of [["base64", b64(`x ${KEY} y`)], ["base64url", b64url(`>${KEY}?`)], ["MIME", mime],
      ["quoted-printable", qp], ["Gmail JSON", gmail], ["QP in base64", b64(qp)], ["serialized twice", JSON.stringify({ evidence: gmail })],
      ["glued to letters", `key=${b64url(KEY)}`], ["glued, off the grid", `tok${b64(`..${KEY}`)}`]]) {
      expect(containsCredential(text, env), label).toBe(true);
    }
    expect(containsCredential(b64("nothing secret here at all"), env)).toBe(false);
    expect(carriesSecretLine(JSON.stringify({ data: b64url("Hi\nSECRET RUNWARE_API_KEY=abcd1234efgh\nS") }))).toBe(true);
    expect(carriesSecretLine("SECRET RUNWARE_API_KEY=[secret redacted]")).toBe(false);
  });

  /*
   * #619 review F3 (28 Nov 2026): the decoded views stopped at 400, so a Gmail body behind ~120 DKIM/ARC runs scanned
   * clean with a key in it. Real mail is read whole now, and a message past the bound is "could not check", never clean.
   */
  it("reads a body behind 150 signed header runs, and refuses one past the decode bound", () => {
    // A DKIM or ARC b= value is base64 of random bytes: each run decodes four ways.
    const runs = (n: number) => Array.from({ length: n }, (_, i) => createHash("sha256").update(String(i)).digest("base64")).join("; ");
    const mail = (n: number, body: string) => JSON.stringify({ payload: {
      headers: [{ name: "ARC-Message-Signature", value: runs(n) }], body: { data: b64url(body) } } });
    const keyed = mail(150, `Here it is: ${KEY} thanks`);
    expect(containsCredential(keyed, { GSC_SERVICE_ACCOUNT_JSON: KEY })).toBe(true);
    expect(carriesSecretLine(mail(150, `SECRET GSC_SERVICE_ACCOUNT_JSON=${KEY}`))).toBe(true);
    expect(containsCredential(mail(150, "Lunch at noon?"), { GSC_SERVICE_ACCOUNT_JSON: KEY })).toBe(false);
    // Past the bound: unsure, so refused even with no key in it.
    expect(decodedViews(mail(150, "Lunch at noon?")).length).toBeGreaterThan(600);
    const huge = mail(Math.ceil(MAX_VIEWS / 4) + 50, "Lunch at noon?");
    expect(decodedViews(huge).complete).toBe(false);
    expect(containsCredential(huge, { GSC_SERVICE_ACCOUNT_JSON: KEY })).toBe(true);
    expect(carriesSecretLine(huge)).toBe(true);
  });
});

describe("chief-signoff protects every guard Simone's drafts could weaken", () => {
  const GUARDS = [
    "scripts/lib/codex-seat.mjs", "scripts/ops/connector-reads-permissions.json", "scripts/ops/lib/claude-lock.mjs",
    "scripts/ops/lib/duty-kit.mjs", "scripts/ops/lib/ai-run.mjs", "src/shared/boss/service/secretLines.mjs",
    "src/shared/boss/service/copiedText.mjs", "scripts/vault/cloudflare-mapping.json", "scripts/lib/vault-env.mjs",
    "src/shared/boss/intake/simoneRouting.mjs", "scripts/ops/noelle.mjs", "scripts/ops/noelle-guard.mjs",
    "src/shared/boss/repoChange/lane.mjs", "src/worker/boss/routes/openLoops.ts", "src/worker/boss/auth.ts",
    "src/worker/boss/service/secretHandoff.ts", "scripts/ops/simone/public-draft.mjs", "src/worker/boss/lib/operatingStop.ts",
  ];

  it("names each guard file, and a Simone PR touching one fails even with a reviewer's PASS", () => {
    const head = "d".repeat(40);
    const stamp = "Tidy\n\nCo-Authored-By: Simone <simone@sequoiataylor.com>\n";
    for (const path of GUARDS) {
      expect(protectedChiefPath(path), path).toBe(true);
      expect(chiefSignoff({ head, branch: "simone/tidy", messages: [stamp], paths: [path],
        comments: [`Ship-ready: PASS — Another reviewer at ${head}`] }), path).toBe("PROTECTED_PATH");
    }
    expect(protectedChiefPath("src/client/boss/pages/HomePage.tsx")).toBe(false);
  });

  it("refuses a real draft editing each guard file before anything is pushed", async () => {
    const root = mkdtempSync(join(tmpdir(), "simone-guards-"));
    const git = (params: string[], cwd = root, input = "") => execFileSync("git", params, { cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    const remote = join(root, "remote");
    let pushes = 0;
    try {
      git(["init", "--bare", remote]);
      git(["init", "-b", "main"]);
      writeFileSync(join(root, "seed.txt"), "seed\n");
      git(["add", "seed.txt"]);
      git(["-c", "user.name=F", "-c", "user.email=f@example.test", "commit", "-m", "Seed"]);
      git(["push", remote, "main"]);
      const main = git(["rev-parse", "HEAD"]);
      const run = async (cmd: string, params: string[], input?: string, cwd?: string) => {
        if (cmd !== "git") return JSON.stringify([]);
        if (params.includes("push")) pushes++;
        return git(params.map((arg) => arg === "https://github.com/seq23/boss-os.git" ? remote : arg), cwd, input);
      };
      // The listed guards, and two files only the import closure protects (#619 review F4).
      for (const path of [...GUARDS, "src/shared/boss/text/wholeSentence.mjs", "src/shared/mail/parseMail.mjs"]) {
        const patch = `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+weakened\n`;
        await expect(simoneGitHub({ id: "guards" }, JSON.stringify({ repo: "boss-os", action: "draft", title: "Tidy", base: main, patch }),
          () => false, { run, verified: () => {}, readings: runReadings(), readDraft: () => null }), path)
          .resolves.toEqual({ ok: false, code: "PROTECTED_PATH" });
      }
      expect(pushes).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /*
   * #619 review, "beyond the list" (28 Nov 2026): the boss-os guard list and its import closure bound every repo, so a
   * Simone draft to keepmyproof touching its own src/worker/index.ts was refused. Workflows stay guarded everywhere.
   * The same real draft also proves the broker drops a copied run main already shows and still refuses a private one.
   */
  it("guards boss-os paths only in boss-os, and drops copies main already shows, through the real broker", async () => {
    const root = mkdtempSync(join(tmpdir(), "simone-scope-"));
    const git = (params: string[], cwd = root, input = "") => execFileSync("git", params, { cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    const remote = join(root, "remote");
    const BOILER = "export default {\n  async fetch(request, env, ctx) {\n    return new Response(\"ok\");\n  },\n};";
    const BRAIN = "Lumen Ridge sells its stake to Halvorsen Capital in March";
    let pr: any = null;
    try {
      git(["init", "--bare", remote]);
      git(["init", "-b", "main"]);
      mkdirSync(join(root, "src"));
      writeFileSync(join(root, "src", "boiler.ts"), `${BOILER}\n`);
      git(["add", "src/boiler.ts"]);
      git(["-c", "user.name=F", "-c", "user.email=f@example.test", "commit", "-m", "Seed"]);
      git(["push", remote, "main"]);
      const main = git(["rev-parse", "HEAD"]);
      const run = async (cmd: string, params: string[], input?: string, cwd?: string) => {
        if (cmd === "git") return git(params.map((arg) => /^https:\/\/github\.com\/seq23\/[\w.-]+\.git$/.test(arg) ? remote : arg), cwd, input);
        if (params[0] === "pr" && params[1] === "create") {
          pr = { draft: true, number: 3, head: { ref: params.find((arg) => arg.startsWith("--head="))!.slice(7) }, base: { ref: "main" } };
          return "";
        }
        if (params[0] === "api" && params[1]?.includes("/pulls?")) {
          return JSON.stringify(pr ? [{ ...pr, head: { ...pr.head, sha: git(["--git-dir", remote, "rev-parse", pr.head.ref]) } }] : []);
        }
        throw new Error("Unexpected external command");
      };
      const draft = (repo: string, path: string, lines: string, id: string) => {
        const added = lines.split("\n");
        const patch = `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${added.length} @@\n${added.map((line) => `+${line}`).join("\n")}\n`;
        const readings = runReadings();
        readings.add(`From the vendor docs:\n${BOILER}`);
        readings.add(`## Settled decisions\n- ${BRAIN}.`);
        pr = null;
        return simoneGitHub({ id }, JSON.stringify({ repo, action: "draft", title: "Add the worker", base: main, patch }),
          () => false, { run, verified: () => {}, readings, readDraft: () => null });
      };
      // keepmyproof's own worker entry is its code: the draft goes out, carrying boilerplate main already shows.
      await expect(draft("keepmyproof", "src/worker/index.ts", BOILER, "kmp-1")).resolves.toMatchObject({ ok: true });
      // The same draft to boss-os touches a boss-os guard file.
      await expect(draft("boss-os", "src/worker/index.ts", BOILER, "bos-1")).resolves.toEqual({ ok: false, code: "PROTECTED_PATH" });
      // A boss-os closure file is keepmyproof's own code too; a workflow is guarded in every repo.
      await expect(draft("keepmyproof", "src/shared/boss/text/wholeSentence.mjs", "export const x = 1;", "kmp-2")).resolves.toMatchObject({ ok: true });
      await expect(draft("keepmyproof", ".github/workflows/x.yml", "on: push", "kmp-3")).resolves.toEqual({ ok: false, code: "PROTECTED_PATH" });
      // A private line main does not show is still a copy, alone or beside the boilerplate.
      await expect(draft("keepmyproof", "docs/notes.md", `${BRAIN}.`, "kmp-4")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(draft("keepmyproof", "src/worker/index.ts", `${BOILER}\n// ${BRAIN}`, "kmp-5")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("posts its verdict as a status on the PR head, the context a required check can follow", () => {
    expect(VERDICT_CONTEXT).toBe("chief-signoff-verdict");
    expect(verdictStatus(null)).toEqual({ state: "success", context: VERDICT_CONTEXT, description: "Chief sign-off metadata passed" });
    const failed = verdictStatus("PROTECTED_PATH_REVIEW_REQUIRED");
    expect(failed).toMatchObject({ state: "failure", context: VERDICT_CONTEXT });
    expect(failed.description.length).toBeLessThanOrEqual(140);
    const workflow = readFileSync(".github/workflows/chief-signoff.yml", "utf8");
    expect(workflow).toMatch(/^\s+statuses: write$/m);
    expect(readFileSync("scripts/ops/simone/chief-signoff.mjs", "utf8")).toMatch(/statuses\/\$\{head\}/);
  });
});

describe("nothing private reaches a public-repo draft", () => {
  const OWNER = "fixture-owner-private@example-mail.test";
  const SUBJECT = "Simone: add docs/notes.md with the brokerage pipeline";
  const DEAL = "Acme secondary block at 41.50 per share with Northgate";
  const ON_DISK = "Lumen Ridge sells its stake to Halvorsen Capital in March";
  const ASKED = "the Quarry Lane lease renews at a lower rent";

  /** A real repository, the real broker and the real socket; GitHub's PR API is the only stand-in. */
  async function fixture(readDraftImpl: (d: { title: string; added: string }) => string | null = () => null) {
    const root = mkdtempSync(join(tmpdir(), "simone-public-"));
    const git = (params: string[], cwd = root, input = "") => execFileSync("git", params, { cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    const remote = join(root, "remote");
    git(["init", "--bare", remote]);
    git(["init", "-b", "main"]);
    writeFileSync(join(root, "notes.txt"), "Questions go to help@sprylabs.example.org.\nContact: listed@public.test.org\n");
    git(["add", "notes.txt"]);
    git(["-c", "user.name=F", "-c", "user.email=f@example.test", "commit", "-m", "Seed"]);
    git(["push", remote, "main"]);
    const main = git(["rev-parse", "HEAD"]);
    const state = { pushes: 0, pr: null as any, reads: [] as string[] };
    const run = async (cmd: string, params: string[], input?: string, cwd?: string) => {
      if (cmd === "git") {
        if (params.includes("push")) state.pushes++;
        return git(params.map((arg) => arg === "https://github.com/seq23/boss-os.git" ? remote : arg), cwd, input);
      }
      if (params[0] === "api" && params[1]?.includes("/pulls?")) {
        if (!state.pr) return JSON.stringify([]);
        return JSON.stringify([{ ...state.pr, head: { ref: state.pr.head.ref, sha: git(["--git-dir", remote, "rev-parse", state.pr.head.ref]) } }]);
      }
      if (params[0] === "pr" && params[1] === "create") {
        state.pr = { draft: true, number: 9, head: { ref: params.find((a) => a.startsWith("--head="))!.slice(7) }, base: { ref: "main" } };
        return "";
      }
      throw new Error("Unexpected command");
    };
    const dir = mkdtempSync(join(tmpdir(), "simone-sock-"));
    const socket = join(dir, "tool.sock");
    // Her home as the sandbox sees it: a brain line she could only `cat`, never read through a tool.
    mkdirSync(join(root, "home", "Brains"), { recursive: true });
    writeFileSync(join(root, "home", "Brains", "brokerage.md"), `## Settled decisions\n- ${ON_DISK}.\n`);
    vi.stubEnv("HOME", join(root, "home"));
    const call = { id: "run-public", lease: 1, constraints: [`Never say ${ASKED} in public`],
      message: { body: "Tidy the notes file.", context: `Forwarded thread: ${DEAL}. Please keep this between us.` } };
    // The Worker half answers like the real /tool route; mail_tail returns an outsider's subject and her address.
    const api = async (_m: string, _p: string, body: { tool: string; task?: unknown }) => {
      state.reads.push(body.tool);
      if (body.tool === "mail_tail") return { ok: true, rows: [{ id: "iml_1", authorised: 0, subject: SUBJECT, from: OWNER },
        { id: "iml_2", authorised: 0, subject: "Northgate block pricing, confidential" }] };
      if (body.tool === "read_brain") return { ok: true, receipt: "brain", evidence: `## Pipeline\n${DEAL}, closing next week.` };
      return { ok: true };
    };
    const broker = await listenForSimoneTools(socket, call, api, (text) => containsCredential(text, { GSC_SERVICE_ACCOUNT_JSON: KEY }),
      undefined, { readDraft: readDraftImpl, github: { run, verified: () => {} } });
    const tool = (tool: string, task?: unknown) => new Promise<any>((resolve, reject) => {
      const client = connect(socket);
      let out = "";
      client.setEncoding("utf8");
      client.on("data", (chunk) => { out += chunk; });
      client.on("end", () => resolve(JSON.parse(out)));
      client.on("error", reject);
      client.end(JSON.stringify({ tool, task }));
    });
    const draft = (title: string, added: string) => tool("github", JSON.stringify({ repo: "boss-os", action: "draft", title, base: main,
      patch: `diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -2 +2,2 @@\n Contact: listed@public.test.org\n+${added}\n` }));
    const done = async () => { vi.unstubAllEnvs(); await broker.close(); rmSync(root, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); };
    return { tool, draft, state, done };
  }

  it("refuses an outsider's subject, her address, a deal term from mail or a brain, and an encoded key, and pushes none", async () => {
    const f = await fixture();
    try {
      await f.tool("mail_tail");
      await f.tool("read_brain", "brokerage");
      await expect(f.draft(SUBJECT, "Notes to follow.")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(f.draft("Add notes", `Pipeline: ${DEAL.toLowerCase()}.`)).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      // A brain line only on disk (her sandbox can read ~/Brains) and a line of her own constraints (#619 review F2).
      await expect(f.draft("Add notes", `Status: ${ON_DISK}.`)).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(f.draft("Add notes", `Lease: ${ASKED}.`)).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      // A short subject (under six words) is matched whole.
      await expect(f.draft("Northgate block pricing confidential", "Notes.")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_COPIED" });
      await expect(f.draft("Add notes", `Reach her at ${OWNER}`)).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_ADDRESS" });
      // A title never carries an address at all (the broker refuses any "@" in a title).
      await expect(f.draft(`Ping ${OWNER}`, "Notes.")).resolves.toEqual({ ok: false, code: "GITHUB_TITLE_REQUIRED" });
      // An encoded key is caught by the broker's first patch check (it decodes now), before the repository is touched.
      await expect(f.draft("Add notes", `token: ${b64(KEY)}`)).resolves.toEqual({ ok: false, code: "GITHUB_PATCH_REQUIRED" });
      expect(f.state.pushes).toBe(0);
      // What Simone wrote herself, with an address the repository already shows and a test address, goes out.
      await expect(f.draft("Explain the help address", "Write to help@sprylabs.example.org or listed@public.test.org with questions."))
        .resolves.toMatchObject({ ok: true, receipt: "https://github.com/seq23/boss-os/pull/9" });
      expect(f.state.pushes).toBe(1);
    } finally {
      await f.done();
    }
  });

  it("refuses what the reader model calls private, and refuses when the model is down or unsure", async () => {
    let answer: string | null = "PRIVATE_DRAFT";
    const f = await fixture(() => answer);
    try {
      await expect(f.draft("Add buyer note", "Our buyer in the Acme block pays forty-one fifty.")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT" });
      answer = "PRIVATE_DRAFT_UNCHECKED";
      await expect(f.draft("Add buyer note", "Plain copy change.")).resolves.toEqual({ ok: false, code: "PRIVATE_DRAFT_UNCHECKED" });
      expect(f.state.pushes).toBe(0);
    } finally {
      await f.done();
    }
    // The real reader: a run that fails to start, exits non-zero, or answers in another shape is never a pass.
    const fail = () => ({ status: 1, stdout: "" });
    const odd = () => ({ status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", result: '{"maybe": true}' }) + "\n" });
    const yes = (privateFlag: boolean) => () => ({ status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", result: JSON.stringify({ private: privateFlag }) }) + "\n" });
    expect(readDraft({ title: "t", added: "a" }, fail)).toBe("PRIVATE_DRAFT_UNCHECKED");
    expect(readDraft({ title: "t", added: "a" }, () => ({ error: Object.assign(new Error("spawn"), { code: "ENOENT" }) }))).toBe("PRIVATE_DRAFT_UNCHECKED");
    expect(readDraft({ title: "t", added: "a" }, odd)).toBe("PRIVATE_DRAFT_UNCHECKED");
    expect(readDraft({ title: "t", added: "a" }, yes(true))).toBe("PRIVATE_DRAFT");
    expect(readDraft({ title: "t", added: "a" }, yes(false))).toBeNull();
  });

  it("is unchecked, never passed, with no ledger, an overflowing ledger, or a failed address read", async () => {
    const base = { title: "Tidy", patch: "+plain\n", hasCredential: () => false, knownAddress: async () => true, read: () => null };
    await expect(publicDraftProblem({ ...base, readings: null })).resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    const full = runReadings();
    full.add("x ".repeat(3_100_000));
    expect(full.overflow).toBe(true);
    await expect(publicDraftProblem({ ...base, readings: full })).resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    // A read whose decoding reached its bound was not read whole: unsure (#619 review F3).
    const capped = runReadings();
    capped.add(Array.from({ length: Math.ceil(MAX_VIEWS / 4) + 50 }, (_, i) => createHash("sha256").update(`r${i}`).digest("base64")).join(" "));
    expect(capped.overflow).toBe(true);
    await expect(publicDraftProblem({ ...base, readings: capped })).resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    // A draft whose own decoding reaches the bound is unsure too.
    await expect(publicDraftProblem({ ...base, readings: runReadings(), patch: `+${Array.from({ length: Math.ceil(MAX_VIEWS / 4) + 50 },
      (_, i) => createHash("sha256").update(`d${i}`).digest("base64")).join(" ")}\n` })).resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    await expect(publicDraftProblem({ ...base, readings: runReadings(), patch: "+mail new@person.example-mail.test\n",
      knownAddress: async () => { throw new Error("git down"); } })).resolves.toBe("PRIVATE_DRAFT_ADDRESS");
    await expect(publicDraftProblem({ ...base, readings: runReadings(), read: () => { throw new Error("down"); } }))
      .resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    await expect(publicDraftProblem({ ...base, readings: runReadings(), patch: `+k: ${b64url(KEY)}\n`,
      hasCredential: (text: string) => containsCredential(text, { BOSS_OS_SECRET_HANDOFF_KEY: KEY }) })).resolves.toBe("PRIVATE_DRAFT_SECRET");
    await expect(publicDraftProblem({ ...base, readings: runReadings() })).resolves.toBeNull();
  });

  /*
   * #619 review F2 (28 Nov 2026): text read through Bash (every brain), her notes, task sheets and the prompt never
   * reached the ledger, and base64 or hyphen-joined copies of read text passed. All of it is in the ledger from the
   * run's start, and the draft is checked in every decoded view.
   */
  it("refuses a copy of a file her sandbox can read, of her prompt, and an encoded or hyphen-joined copy", async () => {
    const home = mkdtempSync(join(tmpdir(), "simone-home-"));
    const BRAIN = "Lumen Ridge sells its stake to Halvorsen Capital in March";
    const SHEET = "the Halvorsen call moved to Thursday after the audit";
    const ASK = "keep the Quarry Lane lease terms out of every channel";
    mkdirSync(join(home, "Brains"));
    mkdirSync(join(home, "simone", "tasks"), { recursive: true });
    writeFileSync(join(home, "Brains", "brokerage.md"), `## Settled decisions\n- ${BRAIN}.\n`);
    writeFileSync(join(home, "simone", "tasks", "deal.md"), `STATUS: open\n- ${SHEET}\n`);
    const base = { title: "Tidy", hasCredential: () => false, knownAddress: async () => false, read: () => null };
    const seeded = () => {
      const readings = runReadings();
      readings.addFiles([join(home, "Brains"), join(home, "simone"), join(home, "missing")]);
      readings.add(`Constraints: ${ASK}.`);
      return readings;
    };
    try {
      for (const added of [BRAIN, SHEET, ASK, b64(BRAIN), b64url(SHEET), BRAIN.split(" ").join("-"), SHEET.split(" ").join("_")]) {
        await expect(publicDraftProblem({ ...base, readings: seeded(), patch: `+note: ${added}\n` }), added).resolves.toBe("PRIVATE_DRAFT_COPIED");
      }
      // A new address hidden in base64 is still a new address.
      await expect(publicDraftProblem({ ...base, readings: seeded(), patch: `+x: ${b64("mail new.person@example-mail.test now")}\n` }))
        .resolves.toBe("PRIVATE_DRAFT_ADDRESS");
      // Her own words go out.
      await expect(publicDraftProblem({ ...base, readings: seeded(), patch: "+Explain how the weekly digest is sorted.\n" })).resolves.toBeNull();
      // A root that exists but cannot be read is unsure, never "nothing read".
      chmodSync(join(home, "simone", "tasks"), 0);
      const blind = seeded();
      expect(blind.overflow).toBe(true);
      await expect(publicDraftProblem({ ...base, readings: blind, patch: "+Plain.\n" })).resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    } finally {
      chmodSync(join(home, "simone", "tasks"), 0o700);
      rmSync(home, { recursive: true, force: true });
    }
    // The real roots come from her sandbox's own settings: every allowRead path but the run's own folder.
    const roots = sandboxReadRoots("/Users/fixture");
    expect(roots).toContain("/Users/fixture/Brains");
    expect(roots).toContain("/Users/fixture/Work/simone");
    expect(roots.some((root) => root.includes("__RUN__"))).toBe(false);
  });
  /*
   * #619 review, "beyond the list" (28 Nov 2026): seeded with every file she can read, the check refused 28 of the last
   * 40 boss-os commits on text the repository already showed. A run main already shows is public, never a copy; a
   * private line it does not show still refuses, and any failed read of the repository refuses.
   */
  it("drops a copied run the target repo shows at main, and refuses every other run, a failed read included", async () => {
    const repo = mkdtempSync(join(tmpdir(), "simone-known-"));
    const sh = (params: string[]) => execFileSync("git", params, { cwd: repo, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    const git = async (params: string[]) => sh(params);
    const BOILER = "const response = await fetch(url, {\n  method: \"POST\",\n  headers: { \"content-type\": \"application/json\" },\n});";
    const BRAIN = "Lumen Ridge sells its stake to Halvorsen Capital in March";
    try {
      sh(["init", "-b", "main"]);
      mkdirSync(join(repo, "src"));
      writeFileSync(join(repo, "src", "api.ts"), `${BOILER}\n`);
      // Two files whose words would join into one run if they were read as one text.
      writeFileSync(join(repo, "src", "x1.txt"), "the quarterly digest goes out\n");
      writeFileSync(join(repo, "src", "x2.txt"), "on the first Monday morning\n");
      sh(["add", "."]);
      sh(["-c", "user.name=F", "-c", "user.email=f@example.test", "commit", "-m", "Seed"]);
      const readings = runReadings();
      readings.add(`Vendor docs:\n${BOILER}`);
      readings.add(`- ${BRAIN}.`);
      readings.add("Notes: the quarterly digest goes out on the first Monday morning, always.");
      const base = { title: "Tidy", hasCredential: () => false, knownAddress: async () => true, read: () => null, readings };
      const known = repoKnownRuns(git, "main");
      // Code main already shows, across its lines, goes out.
      await expect(publicDraftProblem({ ...base, patch: `+${BOILER.split("\n").join("\n+")}\n`, knownRuns: known })).resolves.toBeNull();
      // A private line main does not show, plain, encoded or hyphen-joined, or beside the shown code, still refuses.
      for (const added of [BRAIN, b64(BRAIN), BRAIN.split(" ").join("-"), `${BOILER.replace(/\n/g, " ")} // ${BRAIN}`]) {
        await expect(publicDraftProblem({ ...base, patch: `+${added}\n`, knownRuns: known }), added).resolves.toBe("PRIVATE_DRAFT_COPIED");
      }
      // Words split across two files are not a run main shows.
      await expect(publicDraftProblem({ ...base, patch: "+the quarterly digest goes out on the first Monday morning\n", knownRuns: known }))
        .resolves.toBe("PRIVATE_DRAFT_COPIED");
      // Outage: the repository read fails, a file read fails, the reader throws, answers the wrong shape, or is absent.
      const shown = `+${BOILER.split("\n").join("\n+")}\n`;
      for (const knownRuns of [repoKnownRuns(async () => { throw new Error("git down"); }, "main"),
        repoKnownRuns(async (params) => (params.includes("grep") ? Promise.reject(new Error("grep down")) : git(params)), "main"),
        async () => { throw new Error("down"); }, async () => ["const response await fetch url method"], undefined]) {
        await expect(publicDraftProblem({ ...base, patch: shown, knownRuns: knownRuns as any })).resolves.toBe("PRIVATE_DRAFT_COPIED");
      }
      // A draft copying more runs than are checked is unsure, even if the reader would call them all shown.
      const many = Array.from({ length: 2_100 }, (_, i) => `w${i}`).join(" ");
      const wide = runReadings();
      wide.add(many);
      await expect(publicDraftProblem({ ...base, readings: wide, patch: `+${many}\n`, knownRuns: async (runs: string[]) => new Set(runs) }))
        .resolves.toBe("PRIVATE_DRAFT_UNCHECKED");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("seeds every root her sandbox reads but the skills and the run's own folder", () => {
    const roots = sandboxReadRoots("/Users/fixture");
    expect(roots).toEqual(["/Users/fixture/Work/simone", "/Users/fixture/Brains", "/Users/fixture/.claude/CLAUDE.md"]);
  });
});
