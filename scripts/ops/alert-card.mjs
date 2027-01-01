#!/usr/bin/env node
/**
 * A FAILURE ON THE MAC WITH NO EMAIL BEHIND IT GOES THROUGH THE ALERT DOOR (1 Jan 2027).
 *
 *   node scripts/vault/vault.mjs run -- node scripts/ops/alert-card.mjs <kind> <key> <subject…>
 *
 * Exit 1 means no card was raised, so the caller shows its own pop-up.
 */
import { raiseCard } from "./notify.mjs";

const [kind, key, ...words] = process.argv.slice(2);
const raised = await raiseCard({ name: "Simone" }, { kind, key, subject: words.join(" ") }, fetch, new Set(), "The Mac pop-up shows instead.");
process.exitCode = raised ? 0 : 1;
