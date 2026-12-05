/**
 * NOELLE'S PLAYBOOK VERSIONS AND HER DAY'S SESSIONS (Noelle phase 3, steps 3 and 5; her yes "i want it all
 * done", 4 Dec 2026).
 *
 * Versions: the Worker hands her context's playbooks (src/shared/boss/growth/sessionPlaybooks.mjs, built from the
 * brains and privacy-screened there); here, outside her sandbox, each text is issued `pb:<key>:<12 hex of
 * sha256(text)>` and the versions go to her guard (`~/.boss-os/noelle/guard/playbooks.json`, which her sandbox
 * cannot write). Her broker refuses an outward act whose `--playbook` receipt was not issued there. A context
 * with no playbooks issues nothing (fail closed): every outward act that wake is refused.
 */
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PLAYBOOKS_FILE = "playbooks.json";

export const versionOf = (key, text) => `pb:${key}:${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;

/** { playbooks: { key: { version, held, label, text } }, stops } from her context. */
export function playbookVersions(context) {
  const given = context?.playbooks;
  if (!given || typeof given !== "object" || Array.isArray(given)) return { playbooks: {}, stops: ["NAMED STOP [PLAYBOOKS_UNREAD] her context carried no playbooks, so none was issued and nothing outward runs this wake"] };
  const playbooks = {};
  for (const [key, p] of Object.entries(given)) {
    if (!/^[a-z0-9-]{1,60}$/.test(key) || typeof p?.text !== "string" || !p.text.trim()) continue;
    playbooks[key] = { version: versionOf(key, p.text), held: p.held === true, label: String(p.label ?? key), text: p.text };
  }
  return { playbooks, stops: Array.isArray(context.playbookStops) ? context.playbookStops.map(String) : [] };
}

/** The guard copy: versions and held only (the text stays in her run folder), written whole or not at all. */
export function writeIssued(guardDir, runId, playbooks, nowMs = Date.now()) {
  mkdirSync(guardDir, { recursive: true });
  const issued = Object.fromEntries(Object.entries(playbooks).map(([k, p]) => [k, { version: p.version, held: p.held }]));
  const tmp = join(guardDir, `${PLAYBOOKS_FILE}.tmp`);
  writeFileSync(tmp, JSON.stringify({ runId, at: nowMs, playbooks: issued }));
  renameSync(tmp, join(guardDir, PLAYBOOKS_FILE));
  return issued;
}
