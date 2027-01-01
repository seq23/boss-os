import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { KEPT_CAPITALS, cleanSubject, plainProblems } from "../src/shared/boss/mail/plain.mjs";
import { decisionProblems } from "../src/shared/boss/decisions/decisions.mjs";
import {
  SIMONE_OWN_MAILBOX,
  SIMONE_OWN_SEND_DAILY_CAP,
  simoneSendDecision,
  validateDraftForHer,
  validateSimoneOwnSend,
} from "../src/shared/boss/commands/simoneMail.mjs";
import { INBOX_TIDY_MODE, buildMailNeedsYouSection } from "../src/shared/boss/mail/mailNeedsYou.mjs";
import { auditSearchAlertChain, classifySearchAlert, routeSearchAlert } from "../src/shared/boss/growth/searchAlertChain.mjs";
import {
  DIVINE_9_GOALS,
  evaluateBusinessGoals,
  evaluateProjectDiscipline,
} from "../src/shared/boss/scorecard/businessGoals.mjs";
import { evaluateSpotCheckSample, pickSpotCheckReader } from "../src/shared/boss/simone/spotCheck.mjs";
import { WORKSPACE_TOOL_SCOPES, resolveGitHubBotToken } from "../scripts/ops/lib/simone-mcp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("Step 1: NOT WORKING / COULDN'T CHECK / NOT CHECKED alarms pass on first occurrence", () => {
  const BODY = "Simone checked the operating list and found one miss. Nothing to do.\n\n— Simone";

  it("keeps all three verdict phrases in KEPT_CAPITALS and lets them through plainProblems", () => {
    expect(KEPT_CAPITALS).toContain("NOT WORKING");
    expect(KEPT_CAPITALS).toContain("COULDN'T CHECK");
    expect(KEPT_CAPITALS).toContain("NOT CHECKED");
    for (const subject of [
      "NOT WORKING: Simone’s run produced nothing",
      "COULDN'T CHECK: Simone’s operating check",
      "COULDN’T CHECK: Simone’s operating check",
      "NOT CHECKED: nightly check skipped",
    ]) {
      expect(plainProblems({ subject, text: BODY, layout: "note" }), subject).toEqual([]);
      expect(cleanSubject(subject).startsWith(subject.split(":")[0]!)).toBe(true);
    }
  });

  it("still blocks real shouting in the subject", () => {
    expect(plainProblems({ subject: "URGENT CHECK NOW", text: BODY, layout: "note" }).join(" ")).toMatch(/capitals in the subject/);
    expect(plainProblems({ subject: "NOT WORKING and NOT ready", text: BODY, layout: "note" }).join(" ")).toMatch(/capitals in the subject: "NOT"/);
  });
});

describe("Step 2: Simone's rewritten role description", () => {
  const persona = readFileSync(path.join(ROOT, "scripts/ops/simone/persona.md"), "utf8");

  it("captures personal + Spry full scope, West Peek light by habit / full on word, and daily supervision with a monthly quality check", () => {
    expect(persona).toMatch(/personal life and Spry Labs.*fully/i);
    expect(persona).toMatch(/West Peek.*light by habit/i);
    expect(persona).toMatch(/full(?:y)? whenever Sequoia asks by explicit word/i);
    expect(persona).toMatch(/Noelle’s boss/i);
    expect(persona).toMatch(/hand off busy work/i);
    expect(persona).toMatch(/work owed got done is mine every day, for every job/i);
    expect(persona).toMatch(/monthly spot-check[^.]*never whether it happened/i);
    expect(persona).not.toMatch(/supervision is a monthly/i);
    // A job that never reported work owed is not held for ever; the role names what the list says for it and for a wait.
    expect(persona).toMatch(/RAN AGAIN, work owed not counted, never as fixed/);
    expect(persona).toMatch(/STILL WAITING/);
    expect(persona).not.toMatch(/stays on my list until it is proven/i);
    expect(persona).toMatch(/different model/i);
    expect(persona).toMatch(/KDP way/i);
    expect(persona).toMatch(/Search Console and Ahrefs/i);
  });
});

describe("Step 3: send_as_simone own-address sending hard stops", () => {
  const VALID = {
    to: "venue@example.com",
    subject: "Checking availability for Thursday",
    body: "Hi, I'm Simone, Chief of Staff to Sequoia Taylor. Do you have availability for two at 7pm?\n\n— Simone",
  };

  it("allows a clean send from Simone's own mailbox and builds a Decided-for-you log", () => {
    const res = validateSimoneOwnSend(VALID, { sentToday: 0 });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.from).toBe(SIMONE_OWN_MAILBOX);
      expect(res.replyTo).toBe(SIMONE_OWN_MAILBOX);
      const decision = simoneSendDecision({ to: res.to, subject: res.subject, taskId: "tsk_abc123" });
      expect(decision.by).toBe("simone");
      expect(decision.kind).toBe("public");
      expect(decision.source_ref).toBe("simone_send:tsk_abc123:venue@example.com");
      // Stored, not only built: the list refuses an unknown source or a long line, and the send would not show.
      expect(decisionProblems(decision, { slugs: ["personal"] })).toEqual([]);
      expect(decisionProblems(simoneSendDecision({ to: res.to, subject: "Long ".repeat(90), taskId: "tsk_long", sender: "noelle" }), { slugs: ["personal"] })).toEqual([]);
    }
  });

  it("refuses sending in Sequoia's name, spry.vc, and over daily cap; allows ordinary booking wording with card/pay", () => {
    expect(validateSimoneOwnSend({ ...VALID, from: "sequoia@sequoiataylor.com" })).toMatchObject({ ok: false, code: "SENDER_MUST_BE_SIMONE" });
    expect(validateSimoneOwnSend({ ...VALID, body: "Please confirm.\n\nBest,\nSequoia" })).toMatchObject({ ok: false, code: "IN_SEQUOIA_NAME_FORBIDDEN" });
    expect(validateSimoneOwnSend({ ...VALID, body: "Hi, I am Sequoia and I wanted to check in." })).toMatchObject({ ok: false, code: "IN_SEQUOIA_NAME_FORBIDDEN" });
    expect(validateSimoneOwnSend({ ...VALID, body: "Please let us know if a card hold is required or if she can pay on arrival." })).toMatchObject({ ok: true });
    expect(validateSimoneOwnSend({ ...VALID, from: "simone@spry.vc" })).toMatchObject({ ok: false, code: "SPRY_VC_FORBIDDEN" });
    expect(validateSimoneOwnSend({ ...VALID, to: "deals@spry.vc" })).toMatchObject({ ok: false, code: "SPRY_VC_FORBIDDEN" });
    expect(validateSimoneOwnSend(VALID, { sentToday: SIMONE_OWN_SEND_DAILY_CAP })).toMatchObject({ ok: false, code: "SIMONE_DAILY_SEND_CAP" });
  });
});

describe("Step 4: draft_for_her and daily 'mail that needs you' (inbox tidy stays dry-run)", () => {
  it("draft_for_her always requires tap and flags Google Allow for personal Gmail drafts", () => {
    const decide = validateDraftForHer({ business: "west-peek", to: "alex@example.com", subject: "Re: Coffee", body: "Thursday works!" });
    expect(decide).toMatchObject({ ok: true, channel: "decide", from: "sequoia@westpeek.ventures", requiresTap: true, requiresGoogleAllow: false });
    // Nobody else's mail goes from the West Peek mailbox by default, and a tap can only send from a mailbox that sends.
    for (const business of [undefined, "porch-and-party", "brokerage"]) {
      expect(validateDraftForHer({ business, to: "alex@example.com", subject: "Hi", body: "Note" })).toMatchObject({ ok: false, code: "FROM_REQUIRED" });
    }
    expect(validateDraftForHer({ from: "someone@example.org", to: "alex@example.com", subject: "Hi", body: "Note" }))
      .toMatchObject({ ok: false, code: "FROM_CANNOT_SEND" });

    const gmail = validateDraftForHer({ channel: "gmail_draft", to: "alex@example.com", subject: "Re: Coffee", body: "Thursday works!" });
    expect(gmail).toMatchObject({ ok: true, channel: "gmail_draft", requiresTap: true, requiresGoogleAllow: true });

    expect(validateDraftForHer({ from: "st@spry.vc", to: "alex@example.com", subject: "Hi", body: "Note" })).toMatchObject({ ok: false, code: "SPRY_VC_FORBIDDEN" });
    // A tap on a draft from Simone's own address would send with no footer and no unsubscribe link.
    expect(validateDraftForHer({ from: "simone@sequoiataylor.com", to: "alex@example.com", subject: "Hi", body: "Note" }))
      .toMatchObject({ ok: false, code: "OWN_ADDRESS_USES_SEND_OUTREACH" });
  });

  it("handles unreadable inbox as NAMED STOP, empty day as no section, and keeps Step 0 dry-run", () => {
    expect(INBOX_TIDY_MODE).toBe("dry-run");
    const unreadable = buildMailNeedsYouSection(null, { inboxUnreadError: "OAuth expired" });
    expect(unreadable.stop).toMatch(/NAMED STOP \[PERSONAL_GMAIL_UNREAD\]/);
    expect(unreadable.count).toBeNull();

    const empty = buildMailNeedsYouSection([
      { id: "1", from: "noreply@store.com", subject: "Sale", hasListUnsubscribe: true, ownerOpenedBefore: true },
      { id: "2", from: "friend@example.com", subject: "Dinner", lastMessageFromOwner: true, ownerRepliedBefore: true },
    ]);
    expect(empty.stop).toBeNull();
    expect(empty.section).toBeNull();
    expect(empty.count).toBe(0);

    const active = buildMailNeedsYouSection([
      {
        id: "3", from: "partner@example.com", fromName: "Maya", subject: "Quick question on Friday",
        ownerRepliedBefore: true, receivedAt: 1000, draftText: "Friday at 2pm works great.", tapToken: "tok_123",
      },
    ]);
    expect(active.stop).toBeNull();
    expect(active.count).toBe(1);
    expect(active.section?.title).toBe("Mail that needs you (1)");
  });
});

describe("Step 5: Search alert chain (GSC & Ahrefs -> Danielle -> Noelle -> Simone monthly check)", () => {
  it("classifies and routes GSC and Ahrefs alerts cleanly", () => {
    const gsc = classifySearchAlert({
      from: "sc-noreply@google.com",
      subject: "New Indexing issues detected for approvalprep.com",
      body: "5 pages are not indexed.",
    });
    expect(gsc).toMatchObject({ source: "gsc", site: "approvalprep.com", severity: "high" });
    expect(routeSearchAlert(gsc)).toMatchObject({ owner: "danielle", chaser: "noelle", verifier: "simone", chaseAfterDays: 3, verifyCadence: "monthly" });

    const ahrefs = classifySearchAlert({
      from: "alerts@ahrefs.com",
      subject: "Ahrefs Site Audit: 12 new broken links on keepmyproof.com",
      body: "Health score dropped.",
    });
    expect(ahrefs).toMatchObject({ source: "ahrefs", site: "keepmyproof.com" });
    expect(classifySearchAlert({ from: "friend@example.com", subject: "Lunch?" })).toBeNull();
  });

  it("flags dropped fixes or missing Noelle chases in Simone's monthly audit", () => {
    const now = Date.UTC(2026, 11, 10);
    const fiveDaysAgo = now - 5 * 86_400_000;
    const alerts = [
      { id: "a1", source: "gsc", site: "approvalprep.com", receivedAt: fiveDaysAgo },
      { id: "a2", source: "ahrefs", site: "keepmyproof.com", receivedAt: fiveDaysAgo },
    ];
    const bad = auditSearchAlertChain(alerts, {
      danielleFixes: [{ alertId: "a1", status: "open" }],
      noelleChases: [],
      now,
    });
    expect(bad.ok).toBe(false);
    expect(bad.issues.join("\n")).toMatch(/Danielle never opened a fix.*a2/);
    expect(bad.issues.join("\n")).toMatch(/Noelle did not chase stale.*a1/);

    const good = auditSearchAlertChain(alerts, {
      danielleFixes: [{ alertId: "a1", status: "fixed" }, { alertId: "a2", status: "open" }],
      noelleChases: [{ alertId: "a2", chasedAt: now - 86_400_000 }],
      now,
    });
    expect(good.ok).toBe(true);
    expect(good.issues).toEqual([]);
  });
});

describe("Step 6: Monthly per-business goals & KDP-style project discipline + Simone scorecard row", () => {
  it("rejects zero goals, rejects client data, shows 'not read' instead of $0, and computes behind status", () => {
    expect(evaluateBusinessGoals([])).toMatchObject({ ok: false, stop: expect.stringContaining("GOALS_EMPTY") });
    expect(evaluateBusinessGoals(DIVINE_9_GOALS, { "porch-and-party": { amountUsd: 500 } })).toMatchObject({
      ok: false,
      stop: expect.stringContaining("CLIENT_DATA_MIXED"),
    });

    const evalRes = evaluateBusinessGoals(DIVINE_9_GOALS, {
      keepmyproof: { amountUsd: 250 },
      approvalprep: { error: "Stripe key expired" },
    }, { now: Date.UTC(2026, 11, 3) });
    expect(evalRes.ok).toBe(true);
    const kmp = evalRes.rows.find((r) => r.id === "keepmyproof");
    const ap = evalRes.rows.find((r) => r.id === "approvalprep");
    expect(kmp?.status).toBe("behind");
    expect(ap?.status).toBe("not_read");
    expect(String(ap?.moneyDisplay)).toMatch(/^not read: Stripe key expired/);
  });

  it("enforces KDP-style purpose, real read, stop rules, and hands-off on Sequoia's special items", () => {
    const res = evaluateProjectDiscipline([
      { id: "p1", name: "Special Book", specialItem: true, metricValue: 0, weeksMeasured: 20 },
      { id: "p2", name: "No Purpose", purpose: null, metricValue: 5, weeksMeasured: 4 },
      { id: "p3", name: "Broken Reader", purpose: "sales", metricError: "API 500", weeksMeasured: 4 },
      { id: "p4", name: "Stale Channel", purpose: "growth_for:keepmyproof", metricValue: 0, floor: 1, weeksMeasured: 8, stopAfterWeeks: 8 },
      { id: "p5", name: "Working Channel", purpose: "sales", metricValue: 12, floor: 5, weeksMeasured: 6 },
    ]);
    expect(res.ok).toBe(true);
    expect(Object.fromEntries(res.results.map((r) => [r.id, r.decision]))).toEqual({
      p1: "hands_off",
      p2: "change",
      p3: "fix_read_first",
      p4: "stop",
      p5: "keep",
    });
  });

  it("includes Simone's own Scorecard row in manifest.json", () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "src/shared/boss/scorecard/manifest.json"), "utf8"));
    const row = manifest.rows.find((r: { id: string }) => r.id === "simone-chief-of-staff");
    expect(row).toBeDefined();
    expect(row.business).toBe("personal");
  });
});

describe("Step 7: Monthly spot-checks by a different model reading real output", () => {
  it("never lets an agent grade its own work and fails agents with 0 outputs", () => {
    expect(pickSpotCheckReader("claude-sonnet", ["claude-opus"])).toMatchObject({ ok: false, stop: expect.stringContaining("SAME_MODEL_READER") });
    expect(pickSpotCheckReader("claude-sonnet", ["claude-opus", "codex"])).toMatchObject({ ok: true, readerModel: "codex" });

    expect(evaluateSpotCheckSample({
      agent: "Noelle", agentModel: "claude-sonnet", readerModel: "claude-opus",
      outputs: [{ id: "1", verdict: "pass" }],
    })).toMatchObject({ ok: false, stop: expect.stringContaining("SAME_MODEL_READER") });

    expect(evaluateSpotCheckSample({
      agent: "Noelle", agentModel: "claude-sonnet", readerModel: "codex", outputs: [], outputNoun: "posts",
    })).toMatchObject({ ok: true, passed: false, verdict: "NOT WORKING" });

    const fixed = evaluateSpotCheckSample({
      agent: "Noelle", agentModel: "claude-sonnet", readerModel: "codex", outputNoun: "posts",
      outputs: [
        { id: "1", verdict: "pass" },
        { id: "2", verdict: "weak", fixed: true },
        { id: "3", verdict: "pass" },
      ],
    });
    expect(fixed).toMatchObject({ ok: true, passed: true, verdict: "PASS", line: "3 of Noelle's posts read by codex, 1 weak, fixed." });
  });
});

describe("Step 8: Workspace scopes and seq23-bot helper", () => {
  it("keeps Drive MCP off Gmail and resolves the seq23-bot token", () => {
    expect(WORKSPACE_TOOL_SCOPES.driveDocsSheets.gmailScopeAllowed).toBe(false);
    expect(resolveGitHubBotToken({})).toMatchObject({ token: null, actor: null });
    expect(resolveGitHubBotToken({ GITHUB_BOT_TOKEN: "ghp_test" })).toMatchObject({ token: "ghp_test", actor: "seq23-bot" });
  });
});

describe("Simone's own goals (16 Dec 2026 plan)", () => {
  const persona = readFileSync(path.join(ROOT, "scripts/ops/simone/persona.md"), "utf8");
  it("names her dated goals and her weekly learn, and claims no new power", () => {
    expect(persona).toMatch(/My goal is to keep Sequoia’s whole system together/);
    expect(persona).toMatch(/every agent I run is on track against its own goals/);
    expect(persona).toMatch(/answered with proof within one working day/);
    expect(persona).toMatch(/inbox clean-out goes live by 31 Dec 2026, once she has read its dry run/);
    expect(persona).toMatch(/from 1 Feb 2027 she gets a monthly grid/);
    expect(persona).toMatch(/I own the Boss OS weekly learn/);
    expect(persona).toMatch(/not a setting I can write yet/);
  });
});
