/**
 * The billing check classifies candidates from sender, subject, date and Gmail's short preview.
 * The direct Gmail scans can include LP and brokerage mail, so both model reads ask for the name mask (paid lanes first)
 * unless the mailbox is her personal Gmail, which she allowed on free lanes as it is (18 Dec 2026).
 */
import { describe, expect, it, vi } from "vitest";
import { classifyToniPreviews, PREVIEW_CHARS, scanToniMailbox } from "../scripts/ops/lib/toni-mail.mjs";
import { BILLING_MAIL } from "../scripts/ops/risk-watch.mjs";
import { MASKED } from "../src/shared/boss/mail/maskNames.mjs";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const rowsOf = [
  { id: "m1", from: "Stripe <billing@stripe.example>", subject: "Your payment failed", at: NOW - 3_600_000, snippet: "We could not charge your card ending 4242. We will retry on Dec 20." },
  { id: "m2", from: "Mom <mom@family.example>", subject: "Dinner?", at: NOW - 7_200_000, snippet: "Are you coming Sunday" },
];
const list = async () => [["t1", new Set(["m1"])], ["t2", new Set(["m2"])]] as [string, Set<string>][];
const headers = async (ids: string[]) => rowsOf.filter((r) => ids.includes(r.id));
const noThread = vi.fn(async () => { throw new Error("a thread was opened: full text must never be read"); });

/** A fake reader: triage says worth opening for all; the preview call answers with `verdict`. */
const reader = (verdict: (ids: string[]) => unknown) => vi.fn(async (input: { source: string; json?: { name: string } }) => {
  const ids = JSON.parse(input.source).messages.map((m: { id: string }) => m.id);
  if (input.json?.name === "toni_triage") return { status: "ok", provider: "workers-ai", text: JSON.stringify({ messages: ids.map((id: string) => ({ id, worth: true })) }) };
  return verdict(ids);
});
const ok = (notices: unknown[]) => ({ status: "ok", provider: "workers-ai", text: JSON.stringify({ notices }) });
const scan = (read: unknown, previous = {}) => scanToniMailbox({ token: async () => "fixture", rule: BILLING_MAIL, now: NOW, previous, list, load: noThread, headers, read: read as never });

describe("the billing rule is a preview rule", () => {
  it("is switched on in the risk watch's rule", () => { expect(BILLING_MAIL.preview).toBe(true); });

  it("asks for the name mask on both billing triage and previews when a candidate could be brokerage mail", async () => {
    const read = reader((ids) => ok(ids.map((id) => ({ id, kind: "other", vendor: "", detail: "" }))));
    const session = await scanToniMailbox({
      token: async () => "fixture", rule: BILLING_MAIL, now: NOW, list, load: noThread, read,
      headers: async (ids) => (await headers(ids)).map((row) => ({
        ...row, subject: "Payment terms for a secondary sale", snippet: "Here is the bid from the fund.",
      })),
    });
    expect(session.why).toBeNull();
    expect(read.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ private: MASKED, json: expect.objectContaining({ name: "toni_triage" }) }),
      expect.objectContaining({ private: MASKED, json: expect.objectContaining({ name: "toni_preview_notices" }) }),
    ]);
  });

  it("sorts her personal Gmail on free lanes, as she ruled on 18 Dec 2026", async () => {
    const read = reader((ids) => ok(ids.map((id) => ({ id, kind: "other", vendor: "", detail: "" }))));
    await scanToniMailbox({ token: async () => "fixture", rule: { ...BILLING_MAIL, freeLanes: true }, now: NOW, list, load: noThread, headers, read: read as never });
    expect(read.mock.calls.map(([input]) => (input as { private?: boolean }).private)).toEqual([false, false]);
  });

  it("the masked read gets sender, subject, date and a short preview only, without opening a thread", async () => {
    rowsOf[0]!.snippet = "S".repeat(900); // a long snippet is cut to the preview cap
    const read = reader((ids) => ok(ids.map((id) => ({ id, kind: id === "m1" ? "payment_failed" : "personal", vendor: id === "m1" ? "Stripe" : "", detail: id === "m1" ? "card declined" : "" }))));
    const out = await scan(read);
    rowsOf[0]!.snippet = "We could not charge your card ending 4242. We will retry on Dec 20.";
    const previewCall = read.mock.calls.map((c) => c[0] as { private?: boolean; source: string; json?: { name: string } }).find((i) => i.json?.name === "toni_preview_notices")!;
    expect(previewCall.private).toBe(MASKED);
    const sent = JSON.parse(previewCall.source).messages;
    expect(Object.keys(sent[0]).sort()).toEqual(["date", "from", "id", "preview", "subject"]);
    expect(sent[0].preview.length).toBe(PREVIEW_CHARS);
    expect(noThread).not.toHaveBeenCalled();
    expect(out.why).toBeNull();
    expect(out.notices.find((n) => n.id === "m1")).toMatchObject({ kind: "payment_failed", vendor: "Stripe" });
    expect(out.notices.find((n) => n.id === "m2")).toMatchObject({ kind: "personal" });
  });

  it("an outage is a named 'couldn't read' for the mailbox, never a clean all-clear", async () => {
    const read = reader(() => ({ status: "unavailable", provider: "workers-ai", why: "workers-ai 503" }));
    const out = await scan(read);
    expect(out.why).toMatch(/free reader could not read these previews \(unavailable: workers-ai 503\)/);
    expect(out.notices.filter((n) => n.kind === "payment_failed")).toEqual([]);
    expect(out.handled).toBeLessThan(out.count);
  });

  it("a preview that does not settle it comes back uncertain and is never a receipt or a failed charge", async () => {
    const read = reader((ids) => ok(ids.map((id) => ({ id, kind: "uncertain", vendor: "", detail: "" }))));
    const first = await scan(read);
    expect(first.notices.some((n) => n.kind !== "other")).toBe(false);
    expect(first.why).toMatch(/could not decide a message yet/);
    let cp = first.checkpoint; let last = first;
    for (let i = 0; i < 2; i += 1) { last = await scan(read, cp); cp = last.checkpoint; }
    expect(last.held.length).toBeGreaterThan(0); // held for her after the third unsure read
  });

  it("a refused allowance is read again next run, named", async () => {
    const out = await scan(reader(() => ({ status: "allowance-exhausted", provider: "workers-ai" })));
    expect(out.why).toMatch(/FREE_ALLOWANCE_EXHAUSTED/);
  });

  it("an answer for the wrong ids is not trusted: it reads as uncertain, never as a verdict", async () => {
    const rows = await classifyToniPreviews([rowsOf[0]!], BILLING_MAIL, async () => ({ status: "ok", provider: "workers-ai", text: JSON.stringify({ notices: [{ id: "zzz", kind: "receipt", vendor: "x", detail: "y" }] }) }) as never);
    expect(rows).toEqual([{ id: "m1", at: rowsOf[0]!.at, kind: "uncertain" }]);
  });
});
