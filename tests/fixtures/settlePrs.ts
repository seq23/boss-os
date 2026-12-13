/** What `gh` and land's own read-only `land --check` answer, in their real shapes, for the settlePrs tests. */
export const OPEN_PR = { number: 1, state: "OPEN", isDraft: false, mergeable: "MERGEABLE", headRefName: "danielle/site-audit-123", headRefOid: "abc1234", baseRefName: "main", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] };
export const CHECK_OK = { status: 0, out: "==> land --check: reading PR #1's description gates\nland --check: PR #1's description has everything land asks at head abc1234." };
/** land --check with problems, as problems_print and problems_stop write them (seq-bin land, 13 Dec 2026). */
export const checkAsks = (...codes: string[]) => ({ status: 1, out: [
  `PR #1: ${codes.length} problem(s) to fix in its description. ALL of them are listed here, each with the line to add (the forms live in pr-body-template.md, seq-bin):`,
  ...codes.map((c, i) => `  ${i + 1}. [${c}] why ${c} is asked\n       add: the line`),
  "", `\u001b[31mSTOPPED: NAMED STOP [${codes[0]}] why ${codes[0]} is asked${codes.length > 1 ? ` And ${codes.length - 1} more (${codes.slice(1).join(", ")}): every one is listed above` : ""}\u001b[0m`,
  "  expected:      PR #1 open into main, with every description line land reads", `  what happened: why ${codes[0]} is asked failed`, "  where to look: land --check 1; ~/bin/pr-body-template.md",
].join("\n") });
export const CHECK_UNREAD = { status: 75, out: "\u001b[31mSTOPPED: could not verify (network) — PR #1 could not be read. Nothing was merged by this step; land again when GitHub answers.\u001b[0m\n  expected: x" };

/** gh writes this to stderr beside the JSON of every open PR (13 Dec 2026); `out` holds both streams. */
export const GH_HINT = "hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:\n";
const json = (v: unknown): Answer => ({ status: 0, out: `${JSON.stringify(v)}\n${GH_HINT}`, stdout: JSON.stringify(v) });

type Answer = { status: number; out: string; stdout?: string };
/** A `run` for settlePrs. `asked` is land --check's answers in order (the last one repeats); every call is kept. */
export function fakeRun({ pr = OPEN_PR, asked = [CHECK_OK], checks = { status: 0, out: "" }, click, commits = [] }: { pr?: any; asked?: Answer[]; checks?: Answer; click?: Answer; commits?: any[] } = {}) {
  const calls: { argv: string[]; cwd?: string; env?: any }[] = [];
  let n = 0;
  const run = (cmd: string, args: string[], cwd?: string, env?: any): Answer => {
    calls.push({ argv: [cmd, ...args], cwd, env });
    if (args.includes("--check")) return asked[Math.min(n++, asked.length - 1)]!;
    if (args.includes("checks")) return checks;
    if (args.some((a) => a.endsWith("clickthrough.mjs"))) return click ?? { status: 1, out: "not expected" };
    if (cmd === "gh" && args[1] === "view") return pr === null ? { status: 1, out: "HTTP 502" } : json(typeof pr === "function" ? pr(args[2]) : pr);
    if (cmd === "gh" && args[0] === "api") return json(commits);
    return { status: 0, out: "" };
  };
  return { run, calls, of: (x: string) => calls.filter((c) => c.argv.some((a) => a === x || a.endsWith(x))) };
}
