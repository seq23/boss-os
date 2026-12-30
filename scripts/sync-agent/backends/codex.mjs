/**
 * The Codex CLI backend adapter — rung 0b, migration 0256.
 *
 * The SECOND `agent_executed` backend, and the reason it exists is Addendum §1: no critical
 * capability may depend permanently on one external provider. Rung 0 of the ladder was ONE
 * subscription seat. If her Claude plan is exhausted, or the Mac is busy with her own work, every
 * duty fell straight past $0 and into the cloud. Two seats at $0 is the first real continuity this
 * tier has had, and it is the cheapest continuity available anywhere in this system — a plan she
 * already pays for, with no marginal cost per run.
 *
 * ─── NO API KEY EXISTS AND NONE IS REQUESTED ────────────────────────────────────────────────────
 *
 * Verified on the machine on 17 September 2026 rather than assumed, which is the same standard
 * `claudeCode.mjs` held itself to: `/opt/homebrew/bin/codex`, `@openai/codex` 0.135.0, and
 * `~/.codex/auth.json` carrying `auth_mode: "chatgpt"` with `OPENAI_API_KEY: null`. It authenticates
 * against her ChatGPT session, so the cloud half of Boss OS holds no credential for this lane —
 * nothing to leak, nothing to spend. `describeAuth()` below refuses to call that an improvement if a
 * key ever appears in the environment, for the same reason its sibling does.
 *
 * `childEnv()` strips everything credential-shaped before the process starts, so even a key present
 * in the parent environment does not reach the child.
 *
 * ─── THREE TRAPS, ALL CONFIRMED BY RUNNING IT ───────────────────────────────────────────────────
 *
 * Each of these was observed, not read about, and each would have produced a lane that looked
 * registered and then failed on its first real run — the exact failure mode this migration exists
 * to end.
 *
 *   1. WITHOUT `--skip-git-repo-check` IT REFUSES AND RESETS THE WORKING DIRECTORY. Runs happen in a
 *      scratch workspace that is not a git repository, so this flag is not optional here.
 *   2. WITHOUT STDIN CLOSED IT BLOCKS FOREVER. `codex exec` reads stdin when it is a pipe, so an
 *      unattended run hangs until the timeout and holds the single work slot. The prompt goes in
 *      argv for this CLI and stdin is closed immediately — see the note on that trade below.
 *   3. IT WRITES A LOUD NON-FATAL ERROR TO STDERR: "failed to refresh available models: unknown
 *      variant `max`". The process still exits 0 and still answers. Anything that treated stderr as
 *      failure would mark every successful run as broken, so `isBenignStderr()` names this one
 *      pattern explicitly and nothing else is forgiven.
 *
 * ─── WHY THE PROMPT IS IN ARGV HERE AND ON STDIN THERE ──────────────────────────────────────────
 *
 * `claudeCode.mjs` puts the prompt on stdin precisely so a task's untrusted text does not appear in
 * `ps` output. That reasoning is correct and it is not available to us: this CLI takes its
 * instruction as a positional argument and blocks if stdin is a pipe. The trade is recorded rather
 * than hidden, and it is bounded two ways — the prompt is passed as a single argv element through
 * `spawn` with no shell, so nothing in it can be interpreted as a command, and this backend is the
 * SECOND seat rather than the default, so the ordinary run still goes to the one with the better
 * property. If that ever stops being true, this is the paragraph to revisit.
 */
import { childEnv } from "../runner.mjs";
import { detectUsageLimit } from "../../lib/seat-usage-limit.mjs";
import { seatFailureReason } from "../../lib/seat-failure-reason.mjs";
import { parseCodexSearch, researchWasSeen } from "../../lib/codex-search.mjs";

/**
 * The stderr line this CLI always emits and which means nothing.
 *
 * NARROW ON PURPOSE. A broad "ignore stderr" would swallow the real failures — an expired session,
 * a rate limit, a refusal — and those are exactly what a continuity lane must report. One pattern,
 * matched against a line, and everything else is kept.
 */
export const BENIGN_STDERR = /failed to refresh available models/i;

export function isBenignStderr(stderr) {
  const lines = String(stderr ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== "codex");
  if (lines.length === 0) return true;
  return lines.every((l) => BENIGN_STDERR.test(l));
}

/**
 * The argv for one run.
 *
 * `--sandbox read-only` IS THE OUTER LAYER, NOT THE ENFORCEMENT, and the distinction is the same one
 * `claudeCode.mjs` draws about its deny flags: a flag is a request to the CLI, and a request made to
 * the party being constrained is not a control. The forbidden list is enforced by the runner — the
 * child carries no credentials, every command it proposes is scanned before it runs, and the git
 * state is compared before and after so a commit is detected however it was spelled. The flag means
 * the common case never starts.
 *
 * READ-ONLY IS ALSO A NARROWER GRANT THAN THE CLAUDE CODE LANE HAS. That adapter runs `acceptEdits`
 * because its work is writing files. This seat is registered for research, documents, summarising
 * and classifying — reading work — so it is given the sandbox that matches, and a future envelope
 * that genuinely needs to write is a deliberate change with a diff behind it rather than an
 * authority it already had.
 */
export function buildArgs(envelope, prompt, { model } = {}) {
  /*
   * A RESEARCH RUN WRITES delivers.json AND OPENS THE WEB; read-only cannot do either.
   *
   * `--sandbox read-only` was right for the lane's first proof (a generation with nothing to write).
   * The Executive Intelligence Report is a file the run writes in its own workspace and twenty to
   * forty pages it opens. `workspace-write` confines writes to the cwd — the same directory the
   * envelope's `allowed_paths` names and the runner's scope scan checks after the fact — and
   * `--search` enables the native web_search tool the envelope's `web_tools` asked for. Neither is
   * granted to an envelope that did not ask: no web tools and no research kind means read-only.
   */
  const web = Array.isArray(envelope?.web_tools) ? envelope.web_tools : [];
  // This marker exists ONLY on the runner's local, private reader steps after the claim has been
  // validated. Global Codex config may allow network access or cached searches despite web_tools: [].
  const privateStep = envelope?.private_briefing_step === "daily" || envelope?.private_briefing_step === "weekly";
  if (privateStep && web.length) throw new Error("A private briefing reader may not be given web tools.");
  const writes = web.length > 0 || envelope?.kind === "research" || envelope?.kind === "document";
  /*
   * A RESEARCH RUN USES THE FORM PROVEN ON HER MAC, AND ASKS FOR THE CLI'S OWN RECORD (1 Oct 2026).
   *
   * Until now this was `codex --search exec …`. That parses (30 Sep, CONFIRMED on @openai/codex 0.135.0: `--search`
   * belongs to `codex`, not `codex exec`), but it had never been run through to a finished briefing, it printed no
   * record of what it searched, and this adapter graded the run on a file the model wrote and the last line of stdout
   * — so a briefing written from memory looked exactly like one written from twenty pages.
   *
   * West Peek OS ran `codex exec --json -c web_search=live` on the same Mac on 1 Oct 2026 and captured the stream
   * (tests/fixtures/codex-search-probe.jsonl): one `web_search` item per search and per page opened. That is the form
   * used here, and `--json` is what lets `scripts/lib/codex-search.mjs` count them. A run with no web tools keeps the
   * old argv byte for byte, so nothing that worked changes.
   *
   * The sandbox also blocks the network by default, and a research run opens twenty to forty articles, so a web run
   * gets `network_access=true` (the setting codex-seat.mjs already uses for repo work).
   */
  const args = web.length > 0
    ? ["exec", "--json", "--sandbox", "workspace-write", "--skip-git-repo-check", "-c", "sandbox_workspace_write.network_access=true", "-c", "web_search=live"]
    : ["exec", "--sandbox", writes ? "workspace-write" : "read-only",
       // Runs happen in a scratch workspace, not a repository. Without this the CLI refuses and
       // relocates the working directory out from under the run.
       "--skip-git-repo-check"];
  if (privateStep) {
    // The intended no-web boundary must override the user's general workspace/network settings.
    // Daily reader stages use explicit plan models, so they do not load user-configured MCP
    // servers; auth still uses CODEX_HOME. The weekly retains its existing model configuration.
    args.push("-c", "web_search=disabled", "-c", "sandbox_workspace_write.network_access=false", "--disable", "apps", "--disable", "remote_plugin");
    if (envelope.private_briefing_step === "daily") args.push("--ignore-user-config");
  }
  if (model ?? envelope?.model) args.push("--model", String(model ?? envelope.model));
  // Last, and as ONE argv element. spawn() is called without a shell, so nothing inside it is
  // interpreted; it is text handed to a process, the same as a file would be.
  args.push(String(prompt ?? ""));
  return args;
}

/**
 * The answer is the LAST non-empty line of stdout.
 *
 * `codex exec` streams its reasoning and its tool activity to stdout and finishes with the reply.
 * There is no `--output-format json` on this CLI, so unlike the Claude Code adapter there is no
 * envelope to parse and no `total_cost_usd` to read.
 *
 * IT NEVER THROWS. Output here is downstream of untrusted text, and a malformed stdout must produce
 * a packet that says so rather than an exception that produces no packet at all — a run that
 * vanishes is worse than a run that failed, because only one of them gets looked at.
 */
export function parseCodexStdout(stdout) {
  const lines = String(stdout ?? "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { summary: "", parse_error: "stdout was empty" };
  return { summary: lines[lines.length - 1].trim(), parse_error: null };
}

/**
 * Run the CLI once.
 *
 * Returns the adapter half of an evidence packet, in the same shape `claudeCodeExecutor` returns so
 * `executeRun()` needs no branch. It never decides the run's status — a backend grading its own
 * homework is the failure this whole design is arranged to avoid.
 */
export async function codexExecutor(
  { envelope, prompt, cwd },
  { spawnImpl, binary = "codex", readDelivers } = {},
) {
  const spawn = spawnImpl ?? (await import("node:child_process")).spawn;
  const args = buildArgs(envelope, prompt);
  const timeoutMs = Math.max(1, Number(envelope?.max_seconds ?? 900)) * 1000;

  const child = spawn(binary, args, {
    cwd,
    env: childEnv(typeof process === "undefined" ? {} : process.env),
    // stdin is a PIPE that is closed immediately. "ignore" would leave the CLI reading from the
    // runner's own stdin on some platforms; an explicit, immediately-ended pipe is the unambiguous
    // way to say "there is no input and there never will be".
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (c) => { stdout += c; });
  child.stderr?.on("data", (c) => { stderr = (stderr + c).slice(-8000); });
  // TRAP 2. Closing stdin before anything is written is what stops the run blocking for ever.
  child.stdin?.end();

  const outcome = await new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    // A hard timeout, because an unattended run that hangs holds the single work slot for ever and
    // looks identical to one that is thinking.
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
      finish({ exit_code: 124, timed_out: true });
    }, timeoutMs);
    child.on?.("close", (code) => { clearTimeout(timer); finish({ exit_code: code ?? -1, timed_out: false }); });
    child.on?.("error", (err) => { clearTimeout(timer); finish({ exit_code: -1, timed_out: false, spawn_error: String(err) }); });
  });

  /*
   * THE RECORDED INVOCATION ELIDES THE PROMPT, and this is the same class of bug the sibling
   * adapter hit with its deny flags. The prompt is a task's untrusted text; recording it verbatim
   * into `backend_runs.commands` would put it through the runner's forbidden-command scanner, so any
   * task whose text happened to contain "git push" would convict itself. The flags are a constant a
   * reviewer can read; the prompt is already stored as the envelope's instruction.
   */
  const shown = `${binary} ${args.slice(0, -1).join(" ")} <prompt ${String(prompt ?? "").length} chars>`;

  /*
   * A WEB RUN'S STDOUT IS A JSON EVENT STREAM, NOT PROSE. Its answer is the last agent message, its failures are
   * `turn.failed` / `error` rows, and its searches are `web_search` rows — all read by `parseCodexSearch`. A run with
   * no web tools is read exactly as before.
   */
  const wantsWeb = Array.isArray(envelope?.web_tools) && envelope.web_tools.length > 0;
  const stream = wantsWeb ? parseCodexSearch(stdout) : null;
  const parsed = stream?.jsonl
    ? { summary: stream.answer || stream.errorText, parse_error: stream.answer || stream.errorText ? null : "stdout held no answer" }
    : parseCodexStdout(stdout);
  const benign = isBenignStderr(stderr);

  const risks = [];
  if (outcome.timed_out) risks.push(`The run was killed after ${timeoutMs / 1000}s; its answer is missing or partial.`);
  if (parsed.parse_error) risks.push("Codex produced no output on stdout, so there is no answer to read; the observed facts below still stand.");
  if (outcome.spawn_error) risks.push(`Codex CLI could not be started: ${outcome.spawn_error}`);
  if (stderr && !benign) risks.push(`Codex wrote to stderr: ${stderr.slice(-500)}`);

  /*
   * THE DELIVERABLE IS READ FROM A FILE, for the reason `claudeCode.mjs` gives at length: everything
   * in `summary` is the CLI's own account, and fishing JSON out of prose would mean this process
   * INTERPRETING that claim. A file the run wrote and this process read is the same class of
   * evidence as an exit code — observed here, not asserted there.
   *
   * The reader is the sibling's, imported lazily rather than copied, so there is ONE statement of
   * where a deliverable lives and what the cap on it is. Two adapters each keeping their own idea of
   * that is the defect this repository names most often.
   */
  const read = readDelivers ?? (await import("./claudeCode.mjs")).defaultReadDelivers;
  let delivers = null;
  try {
    const raw = await read(cwd);
    if (raw === null) {
      // The ordinary case for every kind of run that is not contracted to produce structure.
    } else if (raw.length > 1_000_000) {
      risks.push(`delivers.json is ${raw.length} bytes, past the 1MB cap; nothing was delivered from it.`);
    } else {
      const obj = JSON.parse(raw);
      if (Array.isArray(obj)) {
        // 16 Nov 2026: a monthly quality read wrote its three reads as a bare array and lost all of
        // them here. A run's finished work is never thrown away over a wrapper: it is kept under
        // `delivers`, and the kind's own reader still decides whether it counts.
        delivers = { delivers: obj };
        risks.push("delivers.json was a bare JSON array, not an object; it was kept under \"delivers\" for the kind's reader to judge.");
      } else if (typeof obj !== "object" || obj === null) {
        risks.push("delivers.json did not contain a JSON object; nothing was delivered from it.");
      } else {
        delivers = obj;
      }
    }
  } catch (err) {
    risks.push(`delivers.json could not be read: ${err?.code ?? err?.message ?? "unreadable"}`);
  }

  /*
   * A REPORT FROM A RUN THAT NEVER SEARCHED IS NOT A REPORT (1 Oct 2026). The run was sent to read the web; the CLI's
   * own record says whether it did. Zero counted searches, or a turn that failed, and the deliverable is set aside:
   * the run FAILS with the sentence below, so the Today screen says what happened instead of showing figures nothing
   * read. A stream that could not be read as JSON is not judged (the caller is told nothing was counted).
   */
  const seen = stream ? researchWasSeen(stream, { delivered: delivers !== null }) : { ok: true, searches: null };
  let searchRefusal = null;
  // A TIMEOUT DOES NOT EXCUSE IT (review of #57): a run killed on its leash after writing a `complete` report with no search on
  // the record would otherwise be filed as a success, because the runner lets a finished deliverable outrank exit 124.
  if (stream && !seen.ok) {
    searchRefusal = seen.reason;
    if (delivers !== null) risks.push("A delivers.json was on disk but the run's own record shows it did not search, so it was set aside.");
    delivers = null;
  } else if (stream && seen.ok && seen.searches === null) {
    risks.push("Codex's output was not the JSON event stream, so the number of searches it ran could not be counted.");
  }

  const claimed = typeof delivers?.status === "string" ? delivers.status : null;
  const delivery = delivers === null
    ? { present: false, status: null }
    : {
        present: true,
        status:
          claimed === "complete" ? "complete"
          : claimed === "partial" || claimed === "failed" ? claimed
          : outcome.timed_out ? "partial" : "complete",
      };

  if (delivery.present && delivery.status === "complete" && outcome.timed_out) {
    risks.push(
      "The process was killed on its timeout AFTER the deliverable was complete. The report stands; " +
      "the leash is short, not the work.",
    );
  }
  if (delivery.present && delivery.status === "partial") {
    risks.push("This deliverable reports itself as partial. Read it as an incomplete answer, not as a finished one.");
  }

  const deliveredWhole = delivery.present && delivery.status === "complete";

  /*
   * A SPENT PLAN IS NOT AN ANSWER (29 Sep 2026) — the same rule as claudeCode.mjs, for the second
   * seat. Codex on her ChatGPT Plus prints "You've hit your usage limit …" and may exit 0. The
   * benign models-refresh line is filtered first so it can never be read as, or hide, a real notice.
   */
  const limit = deliveredWhole ? { limited: false } : detectUsageLimit({ stdout: stream?.jsonl ? (stream.errorText || stream.answer) : parsed.summary, stderr: benign ? "" : stderr });
  const seatExhausted = limit.limited ? { notice: limit.snippet, retry_after_seconds: limit.retryAfterSeconds } : null;

  return {
    seat_exhausted: seatExhausted,
    summary: parsed.summary || (stderr && !benign ? `No answer. stderr tail: ${stderr}` : "No answer was produced."),
    delivers,
    delivery,
    exit_code: outcome.exit_code,
    commands: [{ cmd: shown, exit_code: outcome.exit_code }],
    /*
     * ALWAYS ZERO, AND THAT IS A FACT RATHER THAN A GAP. This lane runs on her ChatGPT Plus
     * subscription: no money leaves the account per run, and there is no figure the CLI could
     * report that would be a charge. 0239's lesson is that a number which looks like a bill and is
     * not one had her reading a fake invoice for a week — so the honest entry is 0, with
     * `execution_backends.cost_basis = 'plan_equivalent'` carrying the explanation next to it.
     */
    cost_micros: 0,
    remaining_risks: risks,
    // How many searches the CLI's own record shows (null: not counted). Evidence beside the answer, never inside it.
    web_searches: stream ? seen.searches ?? null : null,
    // Tells the runner this run FAILS even on exit 0: it was sent to read the web and the CLI's record says it did not.
    search_refused: searchRefusal !== null,
    error:
      seatExhausted
        ? `Codex has run out of usage and said: ${seatExhausted.notice}`
        : searchRefusal
        ? searchRefusal
        : deliveredWhole
        ? null
        : outcome.exit_code !== 0 || parsed.parse_error
          // ONE SEAM FOR BOTH SEATS (5 Dec 2026): every fact composed, the exit code last and never
          // alone. TRAP 3 holds: the benign "failed to refresh available models" line is never passed
          // in, so it can never become, or sit inside, a run's reason.
          ? seatFailureReason({
              seat: "Codex",
              exit_code: outcome.exit_code,
              timed_out: outcome.timed_out,
              timeout_seconds: timeoutMs / 1000,
              spawn_error: outcome.spawn_error,
              stderr: benign ? "" : stderr,
              parse_error: parsed.parse_error,
              cli_words: parsed.summary,
              delivery,
            })
          : null,
    session_id: null,
  };
}

/**
 * Is this backend usable on this machine, and what does it authenticate as?
 *
 * A backend that cannot run must say WHICH thing is missing rather than failing obscurely.
 *
 * IT READS THE ENVIRONMENT, NOT `auth.json`. Whether the session on disk is still valid is a fact
 * only the CLI can establish, and guessing at it from a file would be a second opinion that goes
 * stale. What this answers is the question the Stage 1 acceptance sentence asks: is there a
 * credential here that should not be.
 *
 * THE ENVIRONMENT IT READS IS THE CHILD'S. Callers pass `childEnv(process.env)`, for the reason
 * spelled out at the same function in `claudeCode.mjs`: OPENAI_API_KEY is in the vault, the claimer
 * runs under `vault:run`, and judging the PARENT would refuse this seat every single time while the
 * allowlist in `childEnv` already guarantees the CLI never sees a key. That is the exact fault that
 * stopped the Claude Code seat and the morning brief on 18 Sep 2026, written here before it could
 * happen to the second seat as well. The refusal stays live and fires if the allowlist ever leaks.
 */
export function describeAuth(source = typeof process === "undefined" ? {} : process.env) {
  if (source.OPENAI_API_KEY) {
    return {
      mode: "api_key",
      ok: false,
      // NOT AN IMPROVEMENT, and the same refusal `claudeCode.mjs` makes about ANTHROPIC_API_KEY. A
      // key here would be a credential this design says must not exist, and it would be billed
      // separately from the seat she already pays for. Name it; do not quietly use it.
      detail: "OPENAI_API_KEY is set. This backend is designed to run on the owner's own ChatGPT session; remove the key or register a separate keyed backend deliberately.",
    };
  }
  return {
    mode: "owner_session",
    ok: true,
    detail: "Codex CLI authenticates as the owner via her ChatGPT session (~/.codex/auth.json, auth_mode \"chatgpt\", OPENAI_API_KEY null). No API key is held here or in the cloud half.",
  };
}
