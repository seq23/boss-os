/**
 * ONE SEND PER ITEM, WHEREVER THE JOB RUNS (16 Dec 2026, Simone off the Mac: "make sure no email is ever sent twice").
 *
 * While her commands run both on the Mac and off it, the same errand, follow-up or notice can reach two copies of the
 * job in the same ten minutes. Every such send carries this key as Resend's Idempotency-Key: the first copy sends, the
 * second gets a 409 and sends nothing (notify.mjs `resendDuplicate`). The key is the kind, the item's id and, where
 * one item can be sent more than once with different words (a follow-up, a notice), a hash of what is sent, so a new
 * answer is a new send and the same answer is never a second one. Resend caps a key at 256 characters.
 */
import { createHash } from "node:crypto";

const KINDS = new Set(["errand", "errand-follow-up", "notice", "campaign-notice", "own-send"]);

export function sendKey(kind, id, content) {
  if (!KINDS.has(kind)) throw new Error(`unknown send kind ${kind}`);
  const item = String(id ?? "").trim();
  if (!item) throw new Error("a send key needs the item's id");
  const hash = content === undefined ? "" : `:${createHash("sha256").update(typeof content === "string" ? content : JSON.stringify(content ?? null)).digest("hex").slice(0, 32)}`;
  return `simone:${kind}:${item}${hash}`.slice(0, 256);
}
