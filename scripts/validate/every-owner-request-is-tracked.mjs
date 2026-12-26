#!/usr/bin/env node
/**
 * EVERY OWNER REQUEST OR APPROVED DECISION HAS A ROW IN THE OPEN-LOOPS FILE AND A FRESH STATUS FILE.
 *
 * Blameless postmortem guard (theme seen 25 times across 2026-11-29, 2026-11-30, 2026-12-04, 2026-12-05:
 * "Owner request or approved decision missing or unapplied in the tracking file").
 *
 * Checks:
 *   1. Every owner request and approved decision in the four repo registries (`business-map.json`,
 *      `full-agents.json`, `accountsPlan.json`, `accountsSetup.json`) has a row in
 *      `src/shared/boss/openLoops/open-loops.json`.
 *   2. Every tracked row has a valid kind, state (`open`, `parked`, `unproven`, `decide`, `applied`),
 *      real calendar date, and matches its source registry's state, date, `until`, `loop`, and `owner`.
 *   3. No duplicate IDs and no orphaned rows pointing to a removed registry item.
 *   4. `docs/boss/OWNER_REQUESTS_STATUS.md` matches the deterministic output of
 *      `renderOwnerRequestsStatus` byte-for-byte.
 *
 * Rule 0: zero extracted items or zero tracking rows is a HARD FAILURE, never PASS.
 *
 *   node scripts/validate/every-owner-request-is-tracked.mjs
 *   node scripts/validate/every-owner-request-is-tracked.mjs --self-test
 */
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ownerRequestsProblems,
  renderOwnerRequestsStatus,
} from "../../src/shared/boss/openLoops/ownerRequests.mjs";
import {
  OPEN_LOOPS_PATH,
  STATUS_PATH,
  loadRepoState,
} from "../ops/generate-owner-requests-status.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function selfTest() {
  const real = loadRepoState(ROOT);
  const cases = [];

  const check = (name, mutate, wantCode) => {
    const state = {
      sources: clone(real.sources),
      openLoopsFile: clone(real.openLoopsFile),
      statusMarkdown: real.statusMarkdown,
    };
    mutate(state);
    const got = ownerRequestsProblems(state.sources, state.openLoopsFile, {
      statusMarkdown: state.statusMarkdown,
    });
    const ok = wantCode
      ? got.some((p) => p.includes(wantCode))
      : got.length === 0;
    cases.push([name, ok, got.join(" | ")]);
  };

  // An invented missing capability: these cases must not depend on which one is really missing today.
  const inventMissing = (s) => {
    s.sources.fullAgents.agents.Simone.signed_in_browser = { state: "missing", loop: "abc123", due: "2026-12-31" };
    const row = {
      id: "full-agents:simone:signed_in_browser",
      kind: "owner-request",
      item: "Simone: an invented missing capability",
      source: "src/shared/boss/full-agents.json",
      state: "open",
      date: "2026-12-31",
      until: "2026-12-31",
      loop: "abc123",
      owner: "claude",
    };
    s.openLoopsFile.rows.push(row);
    return row;
  };

  check("live repo state passes", () => {}, null);
  check(
    "dropping an owner request row from open-loops.json fails",
    (s) => {
      s.openLoopsFile.rows = s.openLoopsFile.rows.filter(
        (r) => r.id !== "full-agents:noelle:signed_in_browser",
      );
    },
    "MISSING_OPEN_LOOP_ROW",
  );
  check(
    "adding an approved decision to business-map.json without an open-loops row fails",
    (s) => {
      s.sources.businessMap.switches.push({
        key: "new-owner-switch",
        label: "New owner switch",
        status: "off",
        ruling: { brain: "personal", date: "2026-12-06", words: "keep this new switch off" },
      });
    },
    "MISSING_OPEN_LOOP_ROW",
  );
  check(
    "adding an accounts setup step without an open-loops row fails",
    (s) => {
      s.sources.accountsSetup.steps.push({
        n: 11,
        date: "2026-12-10",
        who: "claude",
        account: "Test account",
        do: "Verify the new account step",
      });
    },
    "MISSING_OPEN_LOOP_ROW",
  );
  check(
    "marking a missing full-agent capability as applied in open-loops.json fails",
    (s) => {
      inventMissing(s).state = "applied";
    },
    "STATE_MISMATCH",
  );
  check(
    "changing a ruling date without updating open-loops.json fails",
    (s) => {
      const row = s.openLoopsFile.rows.find((r) => r.id === "map:business:brokerage");
      row.date = "2026-12-01";
    },
    "DATE_MISMATCH",
  );
  check(
    "mismatched Open Loops ID fails",
    (s) => {
      inventMissing(s).loop = "zzzzzz";
    },
    "LOOP_MISMATCH",
  );
  check(
    "impossible calendar date fails",
    (s) => {
      const row = s.openLoopsFile.rows.find((r) => r.id === "accounts-setup:step-1");
      row.date = "2026-02-30";
    },
    "BAD_DATE",
  );
  check(
    "unproven row without proof_pr fails",
    (s) => {
      const row = s.openLoopsFile.rows.find((r) => r.id === "accounts-setup:step-1");
      row.state = "unproven";
      delete row.proof_pr;
    },
    "UNPROVEN_NO_PR",
  );
  check(
    "duplicate row ID in open-loops.json fails",
    (s) => {
      s.openLoopsFile.rows.push(clone(s.openLoopsFile.rows[0]));
    },
    "DUPLICATE_OPEN_LOOP_ROW",
  );
  check(
    "orphan row pointing to a removed source item fails",
    (s) => {
      s.openLoopsFile.rows.push({
        id: "map:business:ghost",
        kind: "approved-decision",
        item: "Ghost business",
        source: "src/shared/boss/business-map.json",
        state: "applied",
        date: "2026-12-05",
      });
    },
    "ORPHAN_OPEN_LOOP_ROW",
  );
  check(
    "manual owner-request row with regenerated status passes",
    (s) => {
      s.openLoopsFile.rows.push({
        id: "manual:sample-request",
        kind: "owner-request",
        item: "Sample manual owner request",
        source: "manual",
        state: "open",
        date: "2026-12-06",
        owner: "claude",
      });
      s.statusMarkdown = renderOwnerRequestsStatus(s.sources, s.openLoopsFile);
    },
    null,
  );
  check(
    "stale generated status file fails",
    (s) => {
      s.statusMarkdown = s.statusMarkdown.replace("2026-12-11", "2026-12-01");
    },
    "STALE_STATUS_FILE",
  );
  check(
    "RULE 0: empty open-loops.json fails",
    (s) => {
      s.openLoopsFile.rows = [];
    },
    "NO_OPEN_LOOPS_ROWS",
  );
  check(
    "RULE 0: empty repo sources fail",
    (s) => {
      s.sources = {};
    },
    "NO_OWNER_REQUESTS",
  );

  const failed = cases.filter(([, ok]) => !ok);
  for (const [name, ok, detail] of cases) {
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${detail || "no problems reported"}`}`);
  }
  if (failed.length) {
    console.log(`NAMED STOP [OWNER_REQUESTS_SELF_TEST] ${failed.length} of ${cases.length} cases wrong`);
    process.exit(1);
  }
  console.log(`OUTPUT ${cases.length} self-test cases`);
}

function main() {
  if (process.argv.includes("--self-test")) {
    selfTest();
    return;
  }
  const { sources, openLoopsFile, statusMarkdown } = loadRepoState(ROOT);
  const found = ownerRequestsProblems(sources, openLoopsFile, { statusMarkdown });
  if (found.length) {
    for (const p of found) console.log(`FAIL ${p}`);
    console.log(`NAMED STOP [OWNER_REQUEST_UNTRACKED] ${found.length} problem(s) across ${OPEN_LOOPS_PATH} and ${STATUS_PATH}`);
    process.exit(1);
  }
  console.log(`OUTPUT ${openLoopsFile.rows.length} owner requests/decisions tracked in ${OPEN_LOOPS_PATH} and synced in ${STATUS_PATH}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
