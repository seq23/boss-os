/*
 * THE ONE JUDGE OF AN AGENT'S LAND (scripts/ops/lib/agent-land-judge.mjs): what neither Simone nor Noelle lands
 * without a person. Every case here has a body saying "Review class: none" and a reader answering "none": only the
 * diff stops it. The data is invented.
 */
import { describe, expect, it } from "vitest";
import { bodyStop, changedFiles, judgeDiff, MAX_CLASS_DIFF, neverNone, readClass, readsLine, readVerdict } from "../scripts/ops/lib/agent-land-judge.mjs";

const patch = (path: string, lines: string[], extra: string[] = []) =>
  [`diff --git a/${path} b/${path}`, ...extra, "index 1111111..2222222 100644", `--- a/${path}`, `+++ b/${path}`, "@@ -1 +1 @@", ...lines].join("\n");
const typo = (path: string) => patch(path, ["-<p>Welcom to the guide</p>", "+<p>Welcome to the guide</p>"]);
const READS = { expert: "one typo in one paragraph is fixed", buyer: "the reader sees the word spelled right", lawyer: "n/a - a spelling fix only" };
const says = (cls: string, reads: unknown = readsLine(READS)) => ({ verdictOf: async () => ({ class: cls, reads }) });
const judge = (path: string, diff = typo(path), status = "M", repo = "porch-and-party") =>
  judgeDiff({ repo, title: "Fix a typo", body: "Review class: none", files: [{ path, status }], diff }, says("none") as never);

describe("the body alone", () => {
  it.each([
    ["Review class: none — a typo", [], null],
    ["Review class: money — charges", [], "LAND_NEEDS_REVIEW"],
    ["Fix it.", [], "LAND_CLASS_UNDECLARED"],
    ["Review class: none\nReview class: delete — rows", [], "LAND_NEEDS_REVIEW"],
    ["Review class: none — a typo", [{ name: "review-required" }], "LAND_NEEDS_REVIEW"],
  ])("%j with labels %j", (body, labels, code) => {
    expect(bodyStop({ body, labels })?.code ?? null).toBe(code);
  });
});

describe("the diff, whatever the body and the reader claim", () => {
  it("passes a typo on a page, with the reads land takes", async () => {
    await expect(judge("index.html")).resolves.toEqual({
      ok: true,
      reads: "expert: one typo in one paragraph is fixed (independent model read) | buyer: the reader sees the word spelled right (independent model read) | lawyer: n/a - a spelling fix only (independent model read)",
    });
  });

  it.each([
    [".env.production"], ["wrangler.toml"], ["package.json"], ["public/_redirects"],
    ["public/robots.txt"], ["astro.config.mjs"], ["functions/contact.js"], ["src/pages/api/subscribe.ts"], ["_worker.js"],
    ["src/lib/authGate.ts"], ["src/checkoutButton.ts"], ["src/lib/analytics.ts"], ["src/redirects.ts"],
  ])("stops %s by its path", async (path) => {
    await expect(judge(path)).resolves.toMatchObject({ ok: false, code: "LAND_NEEDS_REVIEW" });
  });

  it.each([
    ["money", "+<p>Now only $9</p>"],
    ["a price word", "+const price = base;"],
    ["an environment read", "+const key = process.env.SITE_ID;"],
    ["a secret", "+headers.authorization = value;"],
    ["a form", '+<form action="/send">'],
    ["a form handler", "+const data = await request.formData();"],
    ["a tracker", '+<script src="//cdn.invalid/x.js"></script>'],
    ["a redirect", "+location.href = next;"],
    ["noindex", '+<meta name="robots" content="noindex">'],
    ["a line taken out", "-<form>"],
    ["a new outside link", '+<a href="https://elsewhere.invalid/x">here</a>'],
    ["a new address", "+Write to someone@elsewhere.invalid"],
  ])("stops a changed line with %s", async (_name, line) => {
    await expect(judge("src/copy.ts", patch("src/copy.ts", [line]))).resolves.toMatchObject({ ok: false, code: "LAND_NEEDS_REVIEW" });
  });

  it("lets a link stay where it was, and reads no line rules in a code test", async () => {
    const same = patch("about.md", ["-Se https://example.invalid/a", "+See https://example.invalid/a"]);
    await expect(judge("about.md", same)).resolves.toMatchObject({ ok: true });
    await expect(judge("tests/cart.ts", patch("tests/cart.ts", ["+expect(total).toBe('$9');"]))).resolves.toMatchObject({ ok: false });
    await expect(judge("tests/sum.test.ts", patch("tests/sum.test.ts", ["+expect(total).toBe('$9');"]))).resolves.toMatchObject({ ok: true });
  });

  it("stops a removed file, a new page, and what cannot be read", async () => {
    await expect(judge("about.html", typo("about.html"), "D")).resolves.toMatchObject({ code: "LAND_NEEDS_REVIEW" });
    await expect(judge("new.html", typo("new.html"), "A")).resolves.toMatchObject({ code: "LAND_NEEDS_REVIEW" });
    await expect(judge("logo.png", "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ"))
      .resolves.toMatchObject({ why: "a binary file cannot be read" });
    await expect(judge("docs/link", patch("docs/link", ["+target"], ["new file mode 120000"])))
      .resolves.toMatchObject({ why: "a symlink or submodule cannot be read" });
    await expect(judge("vendor/thing", "diff --git a/vendor/thing b/vendor/thing\nindex 1111111..2222222 160000\n--- a/vendor/thing\n+++ b/vendor/thing\n@@ -1 +1 @@\n+Subproject commit 2222222"))
      .resolves.toMatchObject({ why: "a symlink or submodule cannot be read" });
  });

  it("stops a protected path, a diff too large to read whole, and an empty or unread diff", async () => {
    await expect(judge("scripts/ops/lib/agent-land-judge.mjs", typo("scripts/ops/lib/agent-land-judge.mjs"), "M", "boss-os"))
      .resolves.toMatchObject({ code: "PROTECTED_PATH" });
    await expect(judge(".github/workflows/deploy.yml")).resolves.toMatchObject({ code: "PROTECTED_PATH" });
    const room = MAX_CLASS_DIFF - patch("about.md", ["+"]).length;
    await expect(judge("about.md", patch("about.md", [`+${"a".repeat(room)}`]))).resolves.toMatchObject({ ok: true });
    await expect(judge("about.md", patch("about.md", [`+${"a".repeat(room + 1)}`]))).resolves.toMatchObject({ code: "LAND_NEEDS_REVIEW" });
    await expect(judge("about.md", patch("about.md", [`+${"a ".repeat(MAX_CLASS_DIFF)}`]))).resolves.toMatchObject({ why: "its diff is too large to read whole" });
    await expect(judge("about.md", "")).resolves.toMatchObject({ code: "LAND_CLASS_UNCHECKED" });
    await expect(judgeDiff({ repo: "porch-and-party", files: null, diff: typo("a.md") } as never, says("none") as never))
      .resolves.toMatchObject({ code: "LAND_CLASS_UNCHECKED" });
  });

  it("refuses when the reader judges a class, is down, or gives no reads", async () => {
    const ask = { repo: "porch-and-party", files: [{ path: "about.md", status: "M" }], diff: typo("about.md") };
    await expect(judgeDiff(ask, says("outreach") as never)).resolves.toMatchObject({ code: "LAND_NEEDS_REVIEW" });
    await expect(judgeDiff(ask, { verdictOf: async () => null })).resolves.toMatchObject({ code: "LAND_CLASS_UNCHECKED" });
    await expect(judgeDiff(ask, { verdictOf: async () => { throw new Error("seat down"); } })).resolves.toMatchObject({ code: "LAND_CLASS_UNCHECKED" });
    await expect(judgeDiff(ask, says("none", null) as never)).resolves.toMatchObject({ code: "LAND_CLASS_UNCHECKED" });
  });
});

describe("the reader", () => {
  const run = (json: unknown) => (() => ({ status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", result: JSON.stringify(json) }), stderr: "" })) as never;

  it("takes only a known class, and reads only when all three say something", () => {
    expect(readVerdict({ diff: "x" }, run({ class: "none", reads: READS }))).toEqual({ class: "none", reads: readsLine(READS) });
    expect(readClass({ diff: "x" }, run({ class: "harmless" }))).toBeNull();
    expect(readVerdict({ diff: "x" }, run({ class: "none", reads: { ...READS, buyer: "fine" } }))).toEqual({ class: "none", reads: null });
    expect(readsLine({ ...READS, expert: "ok fine | buyer: customer-read:abc" })).toContain("expert: ok fine buyer: abc (independent model read) | buyer: ");
  });

  it("is told that a new claim a visitor can read is never none, and its answer is kept", async () => {
    // A live page gains a results claim and a comparison: no price, no new address, so only a reader of the words can stop it.
    const diff = patch("coaching/index.html", [
      "-<p>Weekly sessions with a plan you keep.</p>",
      "+<p>Clients double their savings in 90 days, unlike Acme Coaching.</p>",
    ]);
    expect(neverNone([{ path: "coaching/index.html", status: "M" }], diff)).toBeNull();

    let asked = "";
    const reader = (answer: string) => ((_cmd: string, args: string[], options: { input?: string } = {}) => {
      asked = `${args.join(" ")}\n${options.input ?? ""}`;
      return { status: 0, stdout: JSON.stringify({ type: "result", subtype: "success", result: JSON.stringify({ class: answer, reads: READS }) }), stderr: "" };
    }) as never;
    const judged = await judgeDiff(
      { repo: "porch-and-party", title: "Tidy copy", body: "Review class: none - a copy tidy", files: [{ path: "coaching/index.html", status: "M" }], diff },
      { verdictOf: (input: never) => readVerdict(input, reader("outreach")) } as never,
    );

    expect(asked).toContain("A new or changed claim a visitor can read about results, health, money, legal terms, privacy, or a comparison");
    expect(asked).toContain("is never none");
    expect(asked).toContain("Clients double their savings in 90 days, unlike Acme Coaching.");
    expect(judged).toMatchObject({ ok: false });
    expect(JSON.stringify(judged)).toContain("judged it outreach");
  });

  it("parses git's name-status list, and refuses one it cannot", () => {
    expect(changedFiles("M\0a.md\0D\0b.md\0")).toEqual([{ status: "M", path: "a.md" }, { status: "D", path: "b.md" }]);
    expect(changedFiles("R100\0a.md\0b.md\0")).toBeNull();
    expect(changedFiles("")).toBeNull();
    expect(neverNone([{ path: "docs/authors.md", status: "M" }], typo("docs/authors.md"))).toBeNull();
  });
});
