/**
 * Simone's add-only write to live data (FEATURE_RULES "Simone: adding to live data"). Invented names only.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { claimSimone, fileSimoneMessage, type SimoneMessage } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { addRecord, ADDABLE } from "../../src/worker/boss/agents/liveDataAdds";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { all, apiJson, row, uid } from "./helpers";

const worker = { ...env, TASKS: { send: async () => {} } } as unknown as typeof env;

async function aRun(source: SimoneMessage["source"] = "boss_page") {
  const id = await fileSimoneMessage(env, { source, subject: `Add it ${uid("sub")}`, body: "Put it on the books." } as SimoneMessage);
  const { lease } = (await claimSimone(env))!;
  return { id, lease };
}

async function simone(source?: SimoneMessage["source"], on = worker) {
  const run = await aRun(source);
  return {
    run,
    add: (args: Record<string, unknown> | string) => simoneTool(on, {
      ...run, tool: "add_record", task: typeof args === "string" ? args : JSON.stringify(args),
    }) as Promise<any>,
  };
}

const count = async (table: string) => (await row<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
const audit = (id: string) => all<{ actor: string; action: string; lane: string }>(
  "SELECT actor, action, lane FROM audit_log WHERE entity_id = ?", id);
const vendor = () => ({ record: "organization", name: `Lantern Print Co ${uid("org")}`, kind: "vendor", reason: "New printer we use." });

describe("adding a row", () => {
  it("adds an organization, a person and a follow-up, each logged under Simone", async () => {
    const { add } = await simone();
    const org = await add(vendor());
    expect(org).toMatchObject({ ok: true, record: "organization" });
    expect(await row("SELECT lane, kind, status FROM organizations WHERE id = ?", org.receipt))
      .toEqual({ lane: "ops", kind: "vendor", status: "active" });
    expect(await audit(org.receipt)).toEqual([{ actor: "Simone", action: "record.added", lane: "ops" }]);

    const person = await add({ record: "person", full_name: `Robin Vale ${uid("p")}`, organization_id: org.receipt, reason: "Our contact there." });
    expect(person).toMatchObject({ ok: true });
    expect(await row("SELECT privacy_class, organization_id, status FROM people WHERE id = ?", person.receipt))
      .toEqual({ privacy_class: "private", organization_id: org.receipt, status: "active" });
    expect(await audit(person.receipt)).toHaveLength(1);

    const next = await add({ record: "follow_up", person_id: person.receipt, title: "Send the proof sheet", due: "2099-03-04", reason: "Promised." });
    expect(next).toMatchObject({ ok: true });
    expect(await row("SELECT lane, owner, status, due_at FROM follow_ups WHERE id = ?", next.receipt))
      .toEqual({ lane: "ops", owner: "boss", status: "open", due_at: Date.parse("2099-03-04T17:00:00Z") });
    expect(await audit(next.receipt)).toHaveLength(1);
  });

  it("refuses a second copy by naming the one on file", async () => {
    const { add } = await simone();
    const first = vendor();
    const org = await add(first);
    expect(await add({ ...first, name: first.name.toUpperCase() })).toEqual({ ok: false, code: "RECORD_ALREADY_ON_FILE", id: org.receipt });
    const who = { record: "person", full_name: `Sam Reed ${uid("p")}`, email: `sam.${uid("e")}@example.com`, reason: "Met today." };
    const person = await add(who);
    expect(await add({ ...who, full_name: "A different spelling" })).toMatchObject({ code: "RECORD_ALREADY_ON_FILE", id: person.receipt });
    const fup = { record: "follow_up", person_id: person.receipt, title: "Call back", due: "2099-01-05", reason: "Asked." };
    const made = await add(fup);
    expect(await add(fup)).toMatchObject({ code: "RECORD_ALREADY_ON_FILE", id: made.receipt });
    expect(await audit(org.receipt)).toHaveLength(1);
  });
});

describe("the list is the boundary", () => {
  it("lists only organizations, people and follow-ups", () => {
    expect(Object.values(ADDABLE).map((a) => a.table)).toEqual(["organizations", "people", "follow_ups"]);
  });

  it("refuses any other record and any other column", async () => {
    const { add } = await simone();
    for (const record of ["lp", "deal", "money_entry", "relationship", "constructor", "toString"]) {
      expect(await add({ record, name: "x", reason: "y" }), record).toMatchObject({ ok: false, code: "RECORD_NOT_LISTED" });
    }
    const before = await count("people");
    for (const column of ["id", "lane", "privacy_class", "status", "created_at"]) {
      expect(await add({ record: "person", full_name: `Kit Moss ${uid("p")}`, reason: "r", [column]: "public" }), column)
        .toMatchObject({ ok: false, code: "RECORD_FIELD_NOT_LISTED" });
    }
    expect(await count("people")).toBe(before);
  });

  it("refuses a missing reason, a bad value, an unknown parent and a date that is gone or impossible", async () => {
    const { add } = await simone();
    expect(await add("not json")).toEqual({ ok: false, code: "RECORD_ARGUMENTS_REQUIRED" });
    expect(await add({ record: "organization", name: "No reason given" })).toEqual({ ok: false, code: "RECORD_REASON_REQUIRED" });
    expect(await add({ ...vendor(), name: "x".repeat(201) })).toEqual({ ok: false, code: "RECORD_NAME_REQUIRED" });
    expect(await add({ ...vendor(), kind: "lp" })).toMatchObject({ ok: false, code: "RECORD_KIND_NOT_LISTED" });
    expect(await add({ record: "person", full_name: "Jo Park", email: "not-an-address", reason: "r" })).toMatchObject({ code: "RECORD_EMAIL_REQUIRED" });
    expect(await add({ record: "person", full_name: "Jo Park", organization_id: "org_nobody", reason: "r" }))
      .toEqual({ ok: false, code: "RECORD_ORGANIZATION_NOT_FOUND" });
    expect(await add({ record: "follow_up", person_id: "per_nobody", title: "t", due: "2099-01-01", reason: "r" }))
      .toEqual({ ok: false, code: "RECORD_PERSON_NOT_FOUND" });
    const person = await add({ record: "person", full_name: `Lee Ash ${uid("p")}`, reason: "r" });
    const fup = { record: "follow_up", person_id: person.receipt, title: "t", reason: "r" };
    expect(await add({ ...fup, due: "2099-02-30" })).toEqual({ ok: false, code: "RECORD_DUE_REQUIRED" });
    expect(await add({ ...fup, due: "2020-01-01" })).toEqual({ ok: false, code: "RECORD_DUE_IN_THE_PAST" });
    expect(await add({ ...fup, due: "2099-01-01", owner: "claude" })).toMatchObject({ code: "RECORD_OWNER_REQUIRED" });
  });

  it("never stores a secret the worker holds", async () => {
    const secret = `sk-fixture-${uid("secret")}-${"q".repeat(24)}`;
    const { add } = await simone("boss_page", { ...worker, ANTHROPIC_API_KEY: secret } as typeof env);
    expect(await add({ ...vendor(), notes: `the key is ${secret}` })).toEqual({ ok: false, code: "RECORD_HOLDS_A_SECRET" });
  });
});

describe("only a trusted, live run may add", () => {
  it("refuses a run filed by mail that no verified message of hers stands behind", async () => {
    const before = await count("organizations");
    const { add } = await simone("boss_inbound_mail");
    expect(await add(vendor())).toEqual({ ok: false, code: "CARD_NOT_AUTHORIZED" });
    expect(await count("organizations")).toBe(before);
  });

  it("writes nothing and logs nothing when the run stops being live before the insert", async () => {
    const before = [await count("organizations"), await count("audit_log")];
    expect(await addRecord(env, { task: JSON.stringify(vendor()) }, { run: "id = ?", lease: ["tsk_gone"] }, Date.now()))
      .toEqual({ ok: false, code: "STALE_SIMONE_RUN" });
    expect([await count("organizations"), await count("audit_log")]).toEqual(before);
  });

  it("goes through the real /api/simone/tool route and shows up in Decided for you", async () => {
    const token = `olt_${"e".repeat(64)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    const run = await aRun();
    const made = (await apiJson<any>("/api/simone/tool",
      { method: "POST", body: { ...run, tool: "add_record", task: JSON.stringify(vendor()) }, headers: { authorization: `Bearer ${token}` } })).body.data;
    expect(made).toMatchObject({ ok: true });
    const decided = await row<{ what: string; undo: string; kind: string }>(
      "SELECT what, undo, kind FROM decision WHERE source_ref LIKE ?", `simone:${run.id}:add_record:%`);
    expect(decided?.what).toContain(`Added a new organization to your records: "${made.name}"`);
    expect(decided?.undo).toBe(`Mark that row archived (${made.receipt}); nothing is deleted`);
  });
});
