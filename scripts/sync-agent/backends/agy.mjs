/**
 * The Antigravity CLI (`agy`) backend: the third seat that can write her briefing (her ruling: Claude, Codex and
 * Antigravity only), for the morning the Claude plan is out and Codex is spent. Mac only, on her Google plan sign-in;
 * no API key and no paid credits.
 *
 * WHICH MODELS, IN WHAT ORDER: the `agy_*` steps of chains.json kind "2", and nothing typed here.
 *
 * WHAT THE RUN MAY DO: read its own folder and the web. Her own agy settings allow everything and allow paid credits,
 * so every call carries its own settings object, and a run that does not report `request-review` back is refused.
 * Verified on the Mac 24 Dec 2026: an outside file, a command and a file write were all denied; a denied tool still
 * exits 0 with status SUCCESS and an empty answer, so an empty answer is a failure here.
 *
 * NO COMMANDS AND NO WRITES, so the report is the reply itself: the seat is told to answer with the JSON object it
 * would have written to delivers.json.
 */
import { childEnv } from "../runner.mjs";
import { CHAINS } from "../../../src/shared/models/chains.mjs";
import { parseAgyUsage } from "../../lib/agy-usage.mjs";
import { resolveReportLinks } from "../../lib/briefing-links.mjs";
import { detectUsageLimit } from "../../lib/seat-usage-limit.mjs";
import { seatFailureReason } from "../../lib/seat-failure-reason.mjs";

const QUOTA = /RESOURCE_EXHAUSTED|quota (?:has been )?(?:exceeded|exhausted|reached)|out of (?:quota|credits)/i;
/** argv has a system ceiling; a prompt past this is refused by name rather than failing as a spawn error. */
export const PROMPT_MAX_CHARS = 200_000;
const USAGE_SECONDS = 60;
/** Less than this left on the run's clock and no further model is started. */
const MIN_STEP_SECONDS = 60;
const WEB_TOOLS = new Set(["search_web", "read_url_content"]);

export const PROMPT_SUFFIX = [
  "",
  "",
  "HOW THIS RUN WORKS (it overrides anything above about files or commands):",
  "You cannot run commands or write files here; an attempt is refused. Search with your search tool and open pages with your page-reading tool.",
  "Files named above are in the current working folder; read them from there.",
  "Do not write delivers.json. Your entire reply is the one JSON object delivers.json would have held: no words before or after it, no code fence.",
].join("\n");

/** The agy steps of the one model order, each with its model id and the allowance group `agy usage` reports. */
export function agySteps(chains = CHAINS) {
  return chains.kinds["2"].order
    .filter((s) => String(s.lane).startsWith("agy_"))
    .map((s) => ({ lane: s.lane, model: chains.models.agy[s.model], group: chains.lanes[s.lane]?.agyGroup }))
    .filter((s) => s.model && s.group);
}

/** The settings every call carries, whatever her own settings file says. */
export function seatSettings(dir) {
  return {
    useG1Credits: false,
    toolPermission: "request-review",
    allowNonWorkspaceAccess: false,
    enableTerminalSandbox: true,
    permissions: {
      allow: ["read_url(*)", `read_file(${dir})`],
      deny: ["command(*)", "write_file(*)", "mcp(*)", "execute_url(*)"],
    },
  };
}

export function buildArgs({ prompt, model, dir, seconds }) {
  return [
    `-p=${prompt}`,
    "--model", model,
    "--mode", "plan",
    "--output-format", "stream-json",
    "--print-timeout", `${seconds}s`,
    "--settings", JSON.stringify(seatSettings(dir)),
  ];
}

/** Read the CLI's stream: its init row, its web tool calls and its last result. Never throws. */
export function parseAgyStream(stdout) {
  const out = { permissionMode: null, searches: 0, result: null };
  for (const line of String(stdout ?? "").split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.event === "init") out.permissionMode = e.init?.permission_mode ?? null;
    const step = e?.step_update;
    if (step?.step_type === "tool" && step.state === "DONE" && WEB_TOOLS.has(step.tool_name)) out.searches += 1;
    if (e?.event === "result") out.result = e.result ?? null;
  }
  return out;
}

/** The reply as a report object, or why it is not one. */
export function parseReport(response) {
  const text = String(response ?? "").trim();
  if (!text) return { report: null, why: "the answer was empty" };
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from < 0 || to <= from) return { report: null, why: "the answer held no JSON object" };
  let obj;
  try { obj = JSON.parse(text.slice(from, to + 1)); } catch { return { report: null, why: "the answer's JSON was cut off or broken" }; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { report: null, why: "the answer was not a JSON object" };
  if (!Array.isArray(obj.sections) || obj.sections.length === 0) return { report: null, why: "the answer held no report sections" };
  return { report: obj, why: null };
}

function runCli(spawn, binary, args, { cwd, timeoutMs }) {
  let child;
  try {
    child = spawn(binary, args, { cwd, env: childEnv(typeof process === "undefined" ? {} : process.env), stdio: ["pipe", "pipe", "pipe"] });
  } catch (err) {
    return Promise.resolve({ stdout: "", stderr: "", exit_code: -1, timed_out: false, spawn_error: String(err) });
  }
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (c) => { stdout += c; });
  child.stderr?.on("data", (c) => { stderr = (stderr + c).slice(-8000); });
  child.stdin?.end();
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve({ stdout, stderr, ...v }); } };
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
      finish({ exit_code: 124, timed_out: true });
    }, timeoutMs);
    child.on?.("close", (code) => { clearTimeout(timer); finish({ exit_code: code ?? -1, timed_out: false }); });
    child.on?.("error", (err) => { clearTimeout(timer); finish({ exit_code: -1, timed_out: false, spawn_error: String(err) }); });
  });
}

/** The weekly room per allowance group, or null when it cannot be read (unknown, never room). */
async function readUsage(spawn, binary, cwd) {
  const r = await runCli(spawn, binary, ["usage"], { cwd, timeoutMs: USAGE_SECONDS * 1000 });
  return r.exit_code === 0 ? parseAgyUsage(r.stdout) : null;
}

/**
 * Run the seat: each agy model of the order in turn until one returns a usable report.
 *
 * `seat_exhausted` only when EVERY model's allowance is spent. Usage that cannot be read is a failure with its own
 * name, never a spent plan and never a success.
 */
export async function agyExecutor(
  { envelope, prompt, cwd },
  { spawnImpl, binary = "agy", usageImpl, fetchImpl, realpathImpl, now = Date.now } = {},
) {
  const spawn = spawnImpl ?? (await import("node:child_process")).spawn;
  const realpath = realpathImpl ?? (await import("node:fs/promises")).realpath;
  const usage = usageImpl ?? (() => readUsage(spawn, binary, cwd));
  const dir = await realpath(cwd);
  const fullPrompt = `${String(prompt ?? "")}${PROMPT_SUFFIX}`;
  const wantsWeb = Array.isArray(envelope?.web_tools) && envelope.web_tools.length > 0;
  const budget = Math.max(1, Number(envelope?.max_seconds ?? 900));
  const deadline = now() + budget * 1000;

  const steps = agySteps();
  const commands = [];
  const risks = [];
  const failures = [];
  let spent = 0;
  let searches = 0;
  let searchRefused = false;
  let retryAfter = null;

  const finish = (extra) => ({
    seat_exhausted: null,
    summary: "No answer was produced.",
    delivers: null,
    delivery: { present: false, status: null },
    exit_code: 1,
    commands,
    cost_micros: 0,
    remaining_risks: risks,
    web_searches: searches,
    search_refused: false,
    error: null,
    session_id: null,
    ...extra,
  });

  if (fullPrompt.length > PROMPT_MAX_CHARS) {
    return finish({ error: `NAMED STOP [AGY_PROMPT_TOO_LONG] the prompt is ${fullPrompt.length} characters, past the ${PROMPT_MAX_CHARS} this seat can be handed.` });
  }

  for (const step of steps) {
    const left = Math.floor((deadline - now()) / 1000);
    if (commands.length > 0 && left < MIN_STEP_SECONDS) { failures.push(`${step.model}: not tried, the run's time was used up`); break; }

    let room = null;
    try { room = (await usage())?.[step.group] ?? null; } catch { room = null; }
    if (room === null) { failures.push(`NAMED STOP [AGY_USAGE_UNREADABLE] ${step.model}: its allowance could not be read, so it was not run`); continue; }
    if (room <= 0) { spent += 1; failures.push(`${step.model}: its weekly allowance is used up`); continue; }

    const seconds = Math.max(1, left);
    const args = buildArgs({ prompt: fullPrompt, model: step.model, dir, seconds });
    const run = await runCli(spawn, binary, args, { cwd: dir, timeoutMs: seconds * 1000 });
    commands.push({ cmd: `${binary} ${args.slice(1, -1).join(" ")} <settings> <prompt ${fullPrompt.length} chars>`, exit_code: run.exit_code });

    const stream = parseAgyStream(run.stdout);
    searches += stream.searches;
    const ok = run.exit_code === 0 && stream.result?.status === "SUCCESS";
    const locked = stream.permissionMode === "request-review";
    const parsed = ok ? parseReport(stream.result.response) : { report: null, why: stream.result ? `the CLI reported ${stream.result.status}` : "the CLI returned no result" };

    if (parsed.report && !locked) {
      // The settings did not take: what it did is unknown, so nothing it wrote is used and no other model is tried.
      return finish({ error: `NAMED STOP [AGY_NOT_LOCKED_DOWN] ${step.model} did not report the read-only permission mode (it said ${stream.permissionMode ?? "nothing"}), so its answer was not used.` });
    }

    if (parsed.report && wantsWeb && stream.searches === 0) {
      searchRefused = true;
      failures.push(`${step.model}: sent to read the web and its own record shows no search or page opened`);
      continue;
    }

    if (parsed.report) {
      const links = await resolveReportLinks(parsed.report, fetchImpl ? { fetchImpl } : {});
      if (links.blind) {
        return finish({ error: "NAMED STOP [AGY_LINKS_UNVERIFIABLE] none of the report's links answered, so none could be checked and the report was not used." });
      }
      if (links.droppedSources || links.droppedClaims) {
        risks.push(`${links.droppedSources} dead link(s) and ${links.droppedClaims} line(s) resting only on them were removed.`);
      }
      const status = ["complete", "partial", "failed"].includes(links.report.status) ? links.report.status : "complete";
      if (failures.length) risks.push(`Earlier Antigravity models did not answer: ${failures.join("; ")}`);
      return finish({
        summary: String(links.report.headline ?? links.report.summary ?? "The report was written.").slice(0, 500),
        delivers: links.report,
        delivery: { present: true, status },
        exit_code: 0,
      });
    }

    const said = stream.result?.error ?? "";
    const limit = detectUsageLimit({ stdout: String(said), stderr: run.stderr });
    let out = limit.limited || QUOTA.test(`${said}\n${run.stderr}`);
    if (!out) {
      // A run that died quietly may have used the last of the week: ask again before calling it a crash.
      try { out = (await usage())?.[step.group] <= 0; } catch { out = false; }
    }
    if (out) {
      spent += 1;
      retryAfter = limit.retryAfterSeconds ?? retryAfter;
      failures.push(`${step.model}: its allowance ran out during the run`);
      continue;
    }
    failures.push(`${step.model}: ${seatFailureReason({
      seat: "Antigravity",
      exit_code: run.exit_code,
      timed_out: run.timed_out,
      timeout_seconds: seconds,
      spawn_error: run.spawn_error,
      stderr: run.stderr,
      parse_error: parsed.why,
      cli_words: String(said),
      delivery: { present: false, status: null },
    })}`);
  }

  const detail = failures.join("; ") || "chains.json names no Antigravity model for this kind of work";
  if (steps.length > 0 && spent === steps.length) {
    return finish({
      seat_exhausted: { notice: detail.slice(0, 240), retry_after_seconds: retryAfter },
      summary: "Antigravity's allowance is used up.",
      error: `Antigravity has run out of usage: ${detail}`,
    });
  }
  return finish({ summary: detail.slice(0, 500), search_refused: searchRefused, error: detail });
}

/** What this seat authenticates as. The CLI uses her own Google sign-in; an API key here would be a billed credential. */
export function describeAuth(source = typeof process === "undefined" ? {} : process.env) {
  if (source.GEMINI_API_KEY || source.GOOGLE_API_KEY) {
    return { mode: "api_key", ok: false, detail: "A Google API key is set in this process. This seat runs on the owner's Antigravity sign-in only; a key would be billed separately." };
  }
  return { mode: "owner_session", ok: true, detail: "Antigravity CLI signs in as the owner (her Google plan). No API key is held and paid credits are switched off on every call." };
}
