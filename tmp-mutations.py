"""Throwaway (tmp/ branch only, never merged): break one guard, run its test, expect red, restore."""
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path.cwd()


def boss(test):
    return ["npx", "vitest", "run", "-c", "vitest.boss.config.ts", test, "--reporter=verbose"]


def unit(test):
    return ["npx", "vitest", "run", test, "--reporter=verbose"]


SPENT = boss("tests/boss/aSpentPlanHandsTheRunToTheNextSeat.test.ts")
MAC = boss("tests/boss/aMacJobSaysWhatItDid.test.ts")
SEND = unit("tests/macRunRecord.test.ts")
BACKENDS = "src/worker/boss/routes/backends.ts"
FREE = "src/worker/boss/queue/freeRung.ts"
CONSUMER = "src/worker/boss/queue/consumer.ts"
MACRUN = "src/worker/boss/agents/macRun.ts"
RUNREC = "src/worker/boss/agents/runRecord.ts"
SUPER = "src/worker/boss/agents/supervision.ts"
RULES = "src/shared/boss/supervision/macRun.mjs"
SENDER = "scripts/ops/mac-run-record.mjs"
WAITS = "(parkedRequested.codex_limit_waits === true && backendId !== CLAUDE_SEAT)"

PARTS = {
    "spent-codex": [
        ("consumer asks seatReady (online now) again", CONSUMER, "await seatClaimsAfterRest(env, CLAUDE_SEAT)",
         '(await (await import("./freeRung")).seatReady(env, CLAUDE_SEAT))', SPENT),
        ("Claude refused under codex_limit_waits again", BACKENDS, WAITS, "parkedRequested.codex_limit_waits === true", SPENT),
        ("free_rung mark no longer holds", BACKENDS, "parkedRequested.codex_limit_free_rung === true || ", "", SPENT),
        ("codex_limit_waits no longer holds other seats", BACKENDS, WAITS, "false", SPENT),
        ("a Mac seen ever counts, however long ago", FREE,
         "return seen !== null && pollingHoursMs(seen, now) < MAC_SEEN_MS;", "return seen !== null;", SPENT),
    ],
    "mac-record": [
        ("unknown label is kept", MACRUN, 'if (!row) return "no Mac job',
         'if (!row) return { recorded: false, job: "x" }; if (!row) return "no Mac job', MAC),
        ("duty job writes its own row", MACRUN, "if (row.trigger?.duty) return", 'if (row.trigger?.duty === "never") return', MAC),
        ("a bad count is turned into a number", MACRUN, "owed: owed ?? undefined,", "owed: owed ?? 0,", MAC),
        ("a failed write is swallowed", RUNREC, "r.waitFor?.slice(0, 120) ?? null,\n  ).run();",
         "r.waitFor?.slice(0, 120) ?? null,\n  ).run().catch(() => {});", MAC),
        ("every recording job counts as reporting", SUPER, "(slot && slot.reports !== 0)", "(slot)", MAC),
        ("the day is not Central", RUNREC, "`${job}:own:${dayOf(now, CENTRAL)}`",
         "`${job}:own:${new Date(now).toISOString().slice(0, 10)}`", MAC),
        ("a quiet second run wipes the count", RUNREC,
         "owed_count = CASE WHEN ${KEEP} THEN cloud_job_dispatches.owed_count ELSE excluded.owed_count END",
         "owed_count = excluded.owed_count", MAC),
        ("the restart time is dropped", MACRUN, "waitUntil: restart(b.wait_until, now),", "waitUntil: null,", MAC),
        ("the restart time is capped like a count", MACRUN, "waitUntil: restart(b.wait_until, now),", "waitUntil: count(b.wait_until),", MAC),
        ("a restart time weeks out is kept", MACRUN, " && v <= now + 8 * 86_400_000", "", MAC),
        ("several OWED lines are guessed", RULES, "if (said.length > 1)", "if (said.length > 99)", SEND),
        ("a shrunk log is read", SENDER, "size < from || size - from > MOST) return null;",
         "size - from > MOST) return null;\n    from = Math.min(from, size);", SEND),
        ("a refused write passes", SENDER, "if (!res.ok) throw", "if (!res.ok && res.status === 999) throw", SEND),
        ("a failed send exits 0", SENDER, "The job's own result stands.`);\n    return 6;",
         "The job's own result stands.`);\n    return 0;", SEND),
        ("no passcode reads as sent", SENDER, "return 4;", "return 0;", SEND),
        ("a kept record says nothing", SENDER, "console.log(`RUN_RECORD_KEPT", "void (`RUN_RECORD_KEPT", SEND),
        ("dry mode sends", SENDER, "if (process.env.MAC_RUN_DRY)", "if (process.env.MAC_RUN_DRY_OFF)", SEND),
        ("an unknown label is sent", SENDER, "if (!row || row.trigger?.duty) return 0;", "if (row?.trigger?.duty) return 0;", SEND),
    ],
}


def run(cmd):
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=900, env={**os.environ, "NO_COLOR": "1"})
    lines = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr).splitlines()
    total = [x.strip() for x in lines if re.match(r"\s*Tests\s+\d", x)]
    failed = [x.strip() for x in lines if x.strip().startswith("×")]
    return p.returncode, (total[-1] if total else "no count"), failed, lines


bad = 0
mutations = PARTS[sys.argv[1]]
for cmd in {tuple(m[4]) for m in mutations}:
    code, total, failed, lines = run(list(cmd))
    print(f"BASELINE {cmd[-2]}: exit {code} {total}", flush=True)
    if code != 0:
        bad += 1
        print("\n".join(lines[-30:]), flush=True)

for name, rel, old, new, cmd in mutations:
    path = ROOT / rel
    before = path.read_text()
    if before.count(old) != 1:
        print(f"MUTATION {name}: NOT RUN, the text to break was found {before.count(old)} times", flush=True)
        bad += 1
        continue
    try:
        path.write_text(before.replace(old, new))
        code, total, failed, _ = run(cmd)
    finally:
        path.write_text(before)
    red = code != 0 and bool(failed)
    bad += 0 if red else 1
    print(f"MUTATION {name}: {'RED' if red else 'NOT RED'} {total}", flush=True)
    for line in failed[:3]:
        print(f"RED_TEST {name} :: {line[:220]}", flush=True)

print(f"DONE {sys.argv[1]}: {len(mutations)} mutations, {bad} problems", flush=True)
sys.exit(1 if bad else 0)
