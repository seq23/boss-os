import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson, all, row } from "./helpers";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { saveBrain } from "../../src/worker/boss/brains/store";
import { playbookPage } from "../../src/worker/boss/growth/playbookNotes";
import { BRAINS, seedFor } from "../../src/shared/boss/brains/brain.mjs";

/**
 * Her 2 cents on the Growth page and by email (Noelle plan phase 4, 4 Dec 2026), on the real routes and
 * Simone's real tool, against a TEST business in the local test database's `friends` brain. Nothing here
 * reaches a real brain; every note is marked TEST.
 */
const TEST_ENTRY = ["## Growth", "Fixture section.", "", "### TEST Business", "- key: test-business", "- strategy: TEST strategy line",
  "- current bet: TEST 5 sign-ups by 1 Jan", "- sequoia's notes: none yet", "- paused: no", ""].join("\n");

async function friendsMd() {
  return (await row<{ body_md: string }>(`SELECT body_md FROM brains WHERE slug = 'friends'`))!.body_md;
}

beforeEach(async () => {
  await env.DB.exec("DELETE FROM brain_revisions;");
  for (const b of BRAINS) {
    await env.DB.prepare(`UPDATE brains SET body_md = ?, updated_at = ?, updated_by = 'seed' WHERE slug = ?`).bind(seedFor(b.slug, b.title), Date.now(), b.slug).run();
  }
  const md = seedFor("friends", BRAINS.find((b) => b.slug === "friends")!.title);
  await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'friends'`).bind(`${md.trim()}\n\n${TEST_ENTRY}`).run();
});

function testMail(subject: string, body: string) {
  const from = "Sequoia <seq.taylor@gmail.com>";
  const headers = new Headers({ from, subject, "authentication-results": "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=gmail.com", "message-id": `<${Math.random().toString(36).slice(2)}@mail.gmail.com>` });
  const raw = `From: ${from}\r\nSubject: ${subject}\r\n\r\n${body}`;
  return { from: "seq.taylor@gmail.com", to: "boss@sequoiataylor.com", headers, raw: new Response(raw).body!, rawSize: raw.length };
}

describe("the Growth page's playbook cards", () => {
  it("GET /playbooks shows the TEST business's playbook from its brain, and the Bets tab is honest", async () => {
    const r = await apiJson<any>("/api/growth/playbooks");
    expect(r.status).toBe(200);
    const card = r.body.data.cards.find((c: any) => c.key === "test-business");
    expect(card).toMatchObject({ label: "TEST Business", brain: "friends", playbook: true, unread: null, notes: [] });
    expect(card.fields.map((f: any) => f.label)).toEqual(["Strategy", "Current bet"]);
    // A business with no Growth entry in its brain yet says so; it never borrows another's.
    expect(r.body.data.cards.find((c: any) => c.key === "keepmyproof")).toMatchObject({ playbook: false, unread: null });
    expect(r.body.data.bets).toMatchObject({ state: "live", rows: [] });
    expect(r.body.data.bets.why).toBe("No bets yet: Noelle writes each bet here when she starts it.");
  });

  it("a brain that cannot be read makes its cards 'not read', never empty", async () => {
    const map = { businesses: [{ key: "test-x", label: "TEST X", brain: "no-such-brain", status: "live", lead: "Noelle" }] };
    const page = await playbookPage(env as any, map);
    expect(page.cards).toEqual([expect.objectContaining({ key: "test-x", playbook: false, unread: "not read: the brain does not exist" })]);
  });
});

describe("the note box (POST /notes)", () => {
  it("saves her words verbatim and dated as the newest note, writes a revision and says where", async () => {
    const r = await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business", text: "TEST note from the page" } });
    expect(r.status).toBe(200);
    expect(r.body.data.where).toMatch(/^Saved in TEST Business's playbook: the friends brain → Growth → Sequoia's notes, dated \w{3} \d{1,2} \w{3} \d{4}\.$/);
    const md = await friendsMd();
    expect(md).toMatch(/- sequoia's notes: her words, verbatim and dated, newest first; inputs to judgement, never per-post rules\n {2}- \w{3} \d{1,2} \w{3} \d{4}: TEST note from the page\n- paused: no/);
    expect(await all(`SELECT note, changed_by FROM brain_revisions WHERE slug = 'friends'`)).toEqual([{ note: "Note for Noelle on TEST Business (Growth page)", changed_by: "Sequoia" }]);
    const again = await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business", text: "TEST note from the page" } });
    expect(again.body.data).toMatchObject({ already: true });
    expect(again.body.data.where).toMatch(/^Already saved/);
    expect(await all(`SELECT id FROM brain_revisions`)).toHaveLength(1);
  });

  it("refuses a business Noelle has no card for, a business with no playbook yet, an empty note and a bad body, saving nothing", async () => {
    const before = await friendsMd();
    expect((await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "TEST Nobody", text: "TEST" } })).status).toBe(404);
    const none = await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "keepmyproof", text: "TEST" } });
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toMatch(/KeepMyProof has no playbook in the \w[\w-]* brain yet/);
    expect((await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business", text: "  " } })).status).toBe(400);
    expect((await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business" } })).status).toBe(400);
    // A client cannot pick the brain: a `brain` field is ignored and the map decides.
    await apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business", text: "TEST routed", brain: "personal" } });
    expect((await row<any>(`SELECT body_md FROM brains WHERE slug = 'personal'`)).body_md).not.toContain("TEST routed");
    expect(before).not.toContain("TEST routed");
    expect(await friendsMd()).toContain("TEST routed");
    expect(await all(`SELECT slug FROM brain_revisions`)).toEqual([{ slug: "friends" }]);
  });

  it("two notes saved at the same moment are both kept", async () => {
    const send = (text: string) => apiJson<any>("/api/growth/notes", { method: "POST", body: { business: "test-business", text } });
    const rs = await Promise.all([send("TEST at once one"), send("TEST at once two"), send("TEST at once three")]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    const md = await friendsMd();
    for (const t of ["one", "two", "three"]) expect(md).toContain(`TEST at once ${t}`);
    expect(await all(`SELECT id FROM brain_revisions WHERE slug = 'friends'`)).toHaveLength(3);
  });

  it("a save on a brain that changed since it was read is refused, never written over it", async () => {
    const md = await friendsMd();
    await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'friends'`).bind(`${md}\nTEST someone else's edit`).run();
    await expect(saveBrain(env as any, "friends", `${md}\nTEST stale save`, "Sequoia", "TEST", Date.now(), { body: md, revision: "brv_test_stale" }))
      .rejects.toThrow(/changed while/);
    expect(await friendsMd()).toContain("TEST someone else's edit");
  });
});

describe("Simone's note_for_noelle (a marked TEST email)", () => {
  async function askSimone(body: string) {
    const intake = await handleBossInboundMail(testMail("TEST note for Noelle", body), env);
    expect(intake).toMatchObject({ outcome: "SIMONE_QUEUED" });
    const run = await claimSimone(env);
    expect(run?.id).toBe(intake.taskId);
    return (args: Record<string, string>) => simoneTool(env, { ...run!, tool: "note_for_noelle", task: JSON.stringify(args) });
  }

  it("writes her words after the business into its notes and answers with one line saying where; a retry is one revision", async () => {
    const tool = await askSimone("note for Noelle: TEST Business: TEST — lead with the January reset\n\nThanks");
    const r = await tool({ business: "TEST Business", quote: "note for Noelle: TEST Business: TEST — lead with the January reset" });
    expect(r).toMatchObject({ ok: true, note: expect.stringMatching(/^Saved in TEST Business's playbook: the friends brain → Growth → Sequoia's notes, dated /) });
    const md = await friendsMd();
    expect(md).toMatch(/\n {2}- \w{3} \d{1,2} \w{3} \d{4}: TEST — lead with the January reset\n/);
    expect(md).not.toContain("Thanks");
    expect(md).not.toMatch(/: note for Noelle/);
    await expect(tool({ business: "TEST Business", quote: "note for Noelle: TEST Business: TEST — lead with the January reset" })).resolves.toMatchObject({ ok: true });
    expect(await all(`SELECT note FROM brain_revisions WHERE slug = 'friends'`)).toEqual([{ note: "Note for Noelle on TEST Business (by email)" }]);
  });

  it("refuses words she did not write, a business with no card, and says why", async () => {
    const tool = await askSimone("note for Noelle: TEST Business: TEST real words");
    await expect(tool({ business: "TEST Business", quote: "TEST words she never wrote" })).resolves.toMatchObject({ ok: false, code: "OWNER_INSTRUCTION_REQUIRED" });
    await expect(tool({ business: "TEST Nobody", quote: "TEST real words" })).resolves.toMatchObject({ ok: false, code: "NO_SUCH_BUSINESS", note: expect.stringMatching(/no business called "TEST Nobody"/) });
    expect(await all(`SELECT id FROM brain_revisions`)).toEqual([]);
  });
});

describe("Scooter's reply on Top Barz's held items (a marked TEST email)", () => {
  const SCOOTER = "scooter-test@example.com";
  const TOPBARZ = ["", "### TEST Top Barz", "- key: topbarz", "- strategy: TEST strategy", "- sequoia's notes: none yet", "- paused: no", ""].join("\n");
  async function withScooter(address: string | null) {
    let md = (await friendsMd()) + TOPBARZ;
    if (address) md = md.replace(/^## Settled decisions\s*$/m, `## Settled decisions\n- 2026-12-05 — TEST Scooter's email is ${address} — for Top Barz's held items`);
    await env.DB.prepare(`UPDATE brains SET body_md = ? WHERE slug = 'friends'`).bind(md).run();
  }
  function mailFrom(from: string, subject: string, body: string) {
    const headers = new Headers({ from, subject, "authentication-results": `mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=${from.split("@")[1]}`, "message-id": `<${Math.random().toString(36).slice(2)}@example.com>` });
    const raw = `From: ${from}\r\nSubject: ${subject}\r\n\r\n${body}`;
    return { from, to: "noelle@sequoiataylor.com", headers, raw: new Response(raw).body!, rawSize: raw.length };
  }
  const SUBJECT = "Re: TEST Top Barz: 2 thing(s) for this week, yours to say yes to";

  it("files his words verbatim on Top Barz's playbook and runs nothing", async () => {
    await withScooter(SCOOTER);
    const r = await handleBossInboundMail(mailFrom(SCOOTER, SUBJECT, "TEST yes to both\n\nOn Sun, Noelle wrote:\n> o1: a page"), env);
    expect(r).toMatchObject({ outcome: "SCOOTER_REPLY", taskId: null, reply: null });
    const md = await friendsMd();
    expect(md).toMatch(/Scooter's reply on the 2 held item\(s\): TEST yes to both/);
    expect(md).not.toContain("o1: a page");
  });

  it("his reply to the email's subject since 5 Dec 2026 files the same way (old and new subjects both route)", async () => {
    await withScooter(SCOOTER);
    const r = await handleBossInboundMail(mailFrom(SCOOTER, "Re: TEST — Top Barz: 2 post ideas for the week of 7 Dec. Yes, no or changes?", "TEST skip the Instagram one\n\nOn Sun, Noelle wrote:\n> The two ideas"), env);
    expect(r).toMatchObject({ outcome: "SCOOTER_REPLY", taskId: null, reply: null });
    expect(await friendsMd()).toMatch(/Scooter's reply on the 2 held item\(s\): TEST skip the Instagram one/);
  });

  it("anyone else, a brain with no address for him, or another subject is refused as before and files nothing", async () => {
    await withScooter(SCOOTER);
    expect(await handleBossInboundMail(mailFrom("someone-test@example.com", SUBJECT, "TEST yes"), env)).toMatchObject({ outcome: "REFUSED_SENDER" });
    expect(await handleBossInboundMail(mailFrom(SCOOTER, "Re: TEST something else", "TEST yes"), env)).toMatchObject({ outcome: "REFUSED_SENDER" });
    expect(await friendsMd()).not.toContain("Scooter's reply");
  });
  it("with no address for him in the friends brain's Settled decisions, his mail is refused and nothing is filed", async () => {
    await withScooter(null);
    expect(await handleBossInboundMail(mailFrom(SCOOTER, SUBJECT, "TEST yes"), env)).toMatchObject({ outcome: "REFUSED_SENDER" });
    expect(await friendsMd()).not.toContain("Scooter's reply");
  });
});
