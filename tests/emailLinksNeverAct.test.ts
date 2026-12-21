/**
 * A page opened from an email link never posts itself (21 Dec 2026): a mail scanner that runs script would
 * send a reply or drop an item. Every worker page that acts waits for her press (lib/pressForm.ts).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pressForm } from "../src/worker/boss/lib/pressForm";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|mjs)$/.test(e.name) ? [join(dir, e.name)] : []);

describe("links in her emails", () => {
  it("no worker page submits a form by script", () => {
    const all = files("src/worker");
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((f) => /\.(requestSubmit|submit)\(\)/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("the button is a plain post with no script, and its words are escaped", () => {
    const html = pressForm("send", "Send <it>");
    expect(html).toContain('method="post"');
    expect(html).not.toMatch(/<script|<it>/);
  });
});
