/**
 * A NAME UNDER `## Secrets` IS NOT ALWAYS A SECRET (29 Dec 2026). A log message a WKYS bullet quoted was waited for as
 * a key and held repo changes. Every case is the shape of a grid runbook, with invented names. Stopping too much is
 * the worse mistake (a real missing key would no longer wait), so each shape also pins what stays.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// @ts-expect-error — plain ESM with no declaration file
import { runbookSecretNames } from "../scripts/ops/lib/runbook.mjs";
// @ts-expect-error — plain .mjs script, no types
import { runbookFor } from "../scripts/ops/repo-change.mjs";

const names = (body: string) => runbookSecretNames(`# R\n\n## Secrets\n\n${body}\n\n## Guards\n\n- \`OUTSIDE_THE_SECTION_KEY\`\n`);

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("the names a runbook declares as secrets", () => {
  it("does not read a quoted log message or a flag as a key, and keeps the key the bullet declares", () => {
    expect(names("- `ACME_SIGNUP_KEY` (Pages secret): without it nothing is saved. `ACME_SIGNUP_DRY_RUN=true` checks without saving (log line `ACME_SIGNUP_FAILED`)."))
      .toEqual(["ACME_SIGNUP_KEY"]);
    expect(names("The job prints `ACME_UPLOAD_ERROR` when it cannot reach the host.")).toEqual([]);
    expect(names("Staging runs on the fake mailer while `FAKE_SERVICES` is \"1\". Local never sends (FAKE_MAIL=1).")).toEqual([]);
  });

  it("still reads a key written in an unusual way, even where the sentence makes it look like something else", () => {
    expect(names("The app reads var `ACME_DATABASE_URL` and the log line `ACME_ADMIN_PASSPHRASE`; keys live in `ACME_API_KEYS`, `scripts/x.mjs`. Also `ACME_APIKEY=1` and the binding `ACME_SLACK_WEBHOOK` (var `ACME_SMTP_PASS`)."))
      .toEqual(["ACME_ADMIN_PASSPHRASE", "ACME_APIKEY", "ACME_API_KEYS", "ACME_DATABASE_URL", "ACME_SLACK_WEBHOOK", "ACME_SMTP_PASS"]);
    expect(names("Set the var `GOOGLE_SA_JSON`, var `ADMIN_PASSCODE`, var `ACME_APITOKEN`, var `ACME_SECRETKEY`, var `ACME_KEY2`, var `ACME_SIGNINGKEY`, var `STRIPE_SK`, var `STRIPE_SK_LIVE`, var `ACME_ADMIN_PIN`, var `ACME_SERVICE_ACCOUNT`."))
      .toEqual(["ACME_ADMIN_PIN", "ACME_APITOKEN", "ACME_KEY2", "ACME_SECRETKEY", "ACME_SERVICE_ACCOUNT", "ACME_SIGNINGKEY", "ADMIN_PASSCODE", "GOOGLE_SA_JSON", "STRIPE_SK", "STRIPE_SK_LIVE"]);
    expect(names("Set the var `ACME_PASSWD`, var `ACME_DB_CONNECTION_STRING`, var `ACME_SESSION_COOKIE`."))
      .toEqual(["ACME_DB_CONNECTION_STRING", "ACME_PASSWD", "ACME_SESSION_COOKIE"]);
    expect(names("Set the var `ACME_PUBLIC_URL` and the var `ACME_KEYS_ON_CLIENT`.")).toEqual([]);
  });

  it("does not read a placeholder, a code constant, a binding or a plain var as a key", () => {
    expect(names("GitHub repo secrets: `CLOUDFLARE_API_TOKEN`, `JOB_SHARED_SECRET_<STUDIO>`; register `<PUBLIC_BASE_URL>/api/callback`."))
      .toEqual(["CLOUDFLARE_API_TOKEN"]);
    expect(names("Sent from `PLATFORM_FROM`, `scripts/studio.mjs`, else `FROM_DEFAULT`\nin `worker/email.ts` (list: `KEYS_ON_CLIENT`, `scripts/ids.mjs`)."))
      .toEqual([]);
    expect(names("Both sites: service binding `FORMS_MAILER`, `LEADS_DB` (D1), the var `EMAIL_SENDER`, `AUTH_MODE` open, `TURNSTILE_SITE_KEY` (plain var, public)."))
      .toEqual([]);
  });

  it("keeps real keys in every runbook shape", () => {
    expect(names("- `OWNER_PASSWORD`, `SESSION_SECRET` — from the vault.\n- **`VOTER_TOKEN_SECRET`** signs tokens.\n- `GIPHY_BETA_KEY` (when handed over)"))
      .toEqual(["GIPHY_BETA_KEY", "OWNER_PASSWORD", "SESSION_SECRET", "VOTER_TOKEN_SECRET"]);
    expect(names("| Name | Where from |\n| --- | --- |\n| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | files `<SLUG>_GOOGLE_CLIENT_ID` |\n| `OWNER_EMAIL` | secret file `<slug>/OWNER_EMAIL` |"))
      .toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "OWNER_EMAIL"]);
    expect(names("Worker (`wrangler secret put NAME`): `SECRETS_KEY` (32 bytes), `RESEND_API_KEY`.\nProduction keeps `INTAKE_URL` + `INTAKE_SECRET`."))
      .toEqual(["INTAKE_SECRET", "INTAKE_URL", "RESEND_API_KEY", "SECRETS_KEY"]);
    expect(names("**Mailer Worker (`mailer`):** `CF_ANALYTICS_TOKEN` (vault `ANALYTICS_READ_TOKEN`), `ALERT_TO` (vault `ACME_ALERT_TO`)."))
      .toEqual(["ACME_ALERT_TO", "ALERT_TO", "ANALYTICS_READ_TOKEN", "CF_ANALYTICS_TOKEN"]);
  });

  it("keeps a key even when the sentence calls it a var or names a source file, or a line opens with it", () => {
    expect(names("The Worker reads the env var `ACME_API_KEY` in `src/index.ts`; `ACME_HOOK_TOKEN`, `scripts/hook.mjs`; `ACME_JOB_SECRET=1` in CI."))
      .toEqual(["ACME_API_KEY", "ACME_HOOK_TOKEN", "ACME_JOB_SECRET"]);
    expect(names("- `STRIPE_MODE` and `LAST_ERROR` are set as secrets.")).toEqual(["LAST_ERROR", "STRIPE_MODE"]);
    expect(names("Set `ACME_SENDER`.\n\nProduction keeps the log line `ACME_SENDER` quiet.\n\n`ACME_SENDER` is the from address.")).toEqual(["ACME_SENDER"]);
  });

  it("counts a name that opens a paragraph, not one a wrapped sentence happens to put first on a line", () => {
    expect(names("- `ACME_KEY`: refusals are logged (log line\n  `ACME_SIGNUP_FAILED`).\n\nA failed send is logged (log line\r\n`ACME_SEND_ERROR`)."))
      .toEqual(["ACME_KEY"]);
    // The first line of the section, a paragraph after a blank line (either line ending) and one under a sub-heading.
    expect(runbookSecretNames("## Secrets\n`LAST_ERROR` is set.\n### Worker\n`STRIPE_MODE` is set.\n\r\n`ACME_DRY_MODE` is set.\n"))
      .toEqual(["ACME_DRY_MODE", "LAST_ERROR", "STRIPE_MODE"]);
  });

  it("hands the repo lane only the declared names, so a real missing key still waits", () => {
    const repo = mkdtempSync(path.join(tmpdir(), "rb-names-"));
    dirs.push(repo);
    writeFileSync(path.join(repo, "RUNBOOK.md"), "# R\n\n## Secrets\n\n- `ACME_SIGNUP_KEY`: refused signups are logged (log line `ACME_SIGNUP_FAILED`).\n");
    expect(runbookFor("acme", "seq23/acme", repo, repo).secrets).toEqual(["ACME_SIGNUP_KEY"]);
  });
});
