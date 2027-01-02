/**
 * A free lane's draft is read on the job's own page, in plain words, marked as not sent (1 Jan 2027).
 * Renders the REAL body the task page uses. Invented text only.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskBody } from "../src/client/boss/pages/MorningItem";

const long = `Hello there.\n${"The garden walk moves to Tuesday. ".repeat(20)}\nLAST-LINE-OF-THE-DRAFT`;
const held = (over: Record<string, unknown> = {}) => ({
  id: "tsk_e2edraft1", title: "Reply about the garden walk", status: "queued", created_at: 1_790_000_000_000,
  input: JSON.stringify({ source: "boss_inbound_mail", simone_draft: { lane: "free_lane_x", text: long, needs_tools: true, lease: 7 } }),
  ...over,
});
const page = (task: unknown) => renderToStaticMarkup(createElement(TaskBody, { task }));

describe("the draft on the job's page", () => {
  it("shows the whole draft as plain text, marked as not sent", () => {
    const html = page(held());
    expect(html).toContain("Draft only, not sent");
    expect(html).toContain("The draft has not been sent");
    expect(html).toContain("LAST-LINE-OF-THE-DRAFT");
    // The date on the page is when the job was booked: a job still waiting never says it started.
    expect(html).toContain("Waiting to start. Added ");
    expect(html).not.toContain("Started ");
    for (const raw of ["free_lane_x", "needs_tools", "lease", "simone_draft"]) expect(html, raw).not.toContain(raw);
  });

  it("shows no draft on a job that ended, holds none, or whose input cannot be read", () => {
    for (const task of [held({ status: "done" }), held({ status: "cancelled" }), held({ input: "{}" }), held({ input: "{not json" }), held({ input: null })]) {
      const html = page(task);
      expect(html).toContain("Reply about the garden walk");
      expect(html).not.toContain("Draft only, not sent");
    }
  });
});
