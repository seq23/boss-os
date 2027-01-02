#!/usr/bin/env node
/**
 * Deploy the outside grader Worker (src/grader/) and keep its one mail rule: grader@sequoiataylor.com goes to it.
 * Run by `npm run deploy:production` after the main Worker (which holds the door it calls), or alone:
 * `npm run deploy:grader`. Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
 * Only a literal rule for that one address is added: the domain's MX and every other rule are left as they are.
 * A rule that cannot be made is said here and does not stop the deploy; the grader then receives nothing and reports red.
 */
import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const DOMAIN = "sequoiataylor.com";
const ADDRESS = `grader@${DOMAIN}`;
const WORKER = "boss-os-grader";
const API = "https://api.cloudflare.com/client/v4";

const toGrader = (rule) => rule?.enabled && rule.actions?.[0]?.type === "worker" && (rule.actions[0].value ?? []).includes(WORKER);

/** Says in one line what it found or did. A rule for the address that goes elsewhere is never overwritten. */
export async function ensureRule(token, fetchImpl = fetch) {
  const call = async (path, init) => {
    const res = await fetchImpl(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    const out = await res.json().catch(() => null);
    if (!out?.success) throw new Error(`Cloudflare answered ${res.status}`);
    return out.result;
  };
  if (!token) return `NOT MADE: no Cloudflare token, so ${ADDRESS} may not deliver`;
  try {
    const zone = (await call(`/zones?name=${DOMAIN}`))?.[0]?.id;
    if (!zone) return `NOT MADE: the ${DOMAIN} zone was not found`;
    const rules = await call(`/zones/${zone}/email/routing/rules?per_page=50`);
    const existing = rules.find((r) => (r.matchers ?? []).some((m) => m.type === "literal" && String(m.value).toLowerCase() === ADDRESS));
    if (existing) return toGrader(existing) ? "already delivers" : `NOT MADE: a rule for ${ADDRESS} already goes elsewhere`;
    await call(`/zones/${zone}/email/routing/rules`, {
      method: "POST",
      body: JSON.stringify({
        name: `${ADDRESS} → ${WORKER}`, enabled: true,
        matchers: [{ type: "literal", field: "to", value: ADDRESS }],
        actions: [{ type: "worker", value: [WORKER] }],
      }),
    });
    return "made";
  } catch (err) {
    return `NOT MADE: ${err.message}`;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const out = execSync("npx wrangler deploy -c workers/grader/wrangler.toml", { stdio: "pipe", encoding: "utf8" });
    console.log(`grader deployed ${out.match(/Current Version ID:\s*([0-9a-f-]+)/)?.[1] ?? "(version id not reported)"}`);
  } catch (err) {
    console.error(`grader deploy failed:\n${err.stdout ?? ""}${err.stderr ?? err.message}`);
    process.exit(1);
  }
  const rule = await ensureRule(process.env.CLOUDFLARE_API_TOKEN);
  console.log(`grader mail rule: ${rule}`);
  // Said as a warning on the run page: without the rule every agent reads "could not send a TEST mail".
  if (rule.startsWith("NOT MADE")) console.log(`::warning::NAMED STOP [GRADER_MAIL_RULE] ${rule}. Next: fix the rule for ${ADDRESS} in Email Routing, then run npm run deploy:grader.`);
}
