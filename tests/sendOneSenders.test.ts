// A sender Google refuses fails only when it is used, so every place that sets one, and every use of the send call,
// is listed here. Read from the parsed code, so another name for the send call or another writer cannot slip past.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/** The From of each direct `sendOne` call, and why Google takes it. */
const CALLS = [
  "worker/boss/commands/run.ts spec.from_mailbox", // checked when filed; an assistant's address goes to the Mac's outbox before this call
  "worker/boss/commands/run.ts DEFAULT_MAILBOX", // her Workspace mailbox
  "worker/boss/invitations/tap.ts row.inbox", // an invitation reply, only where mailboxAllowed(row.inbox)
];
/** Each place that sets a row's From. */
const WRITES = [
  "worker/boss/agents/simoneTools.ts validated.from", // validateDraftForHer: a mailbox her Send can use
  "worker/boss/agents/gatedSend.ts who.mailbox", // an assistant's own address: goes by the Mac's outbox
  "worker/boss/agents/gatedSend.ts valid.from", // the same, sent on its own
];

function scan(file: string, source: string) {
  const calls: string[] = [], writes: string[] = [], indirect: string[] = [];
  const add = (list: string[], what: string) => list.push(`${file} ${what.slice(0, 80)}`);
  const visit = (n: ts.Node): void => {
    const p = n.parent;
    if (ts.isIdentifier(n) && n.text === "sendOne") {
      if (ts.isCallExpression(p) && p.expression === n) {
        const arg = p.arguments[1];
        const props = arg && ts.isObjectLiteralExpression(arg) && !arg.properties.some(ts.isSpreadAssignment) ? arg.properties : undefined;
        const from = props?.find((q) => q.name?.getText() === "from");
        add(calls, from && ts.isPropertyAssignment(from) ? from.initializer.getText() : "not written as { from: … }");
      } else if (!(ts.isFunctionDeclaration(p) && p.name === n) && !(ts.isImportSpecifier(p) && !p.propertyName)) {
        add(indirect, p.getText());
      }
    }
    if (ts.isStringLiteralLike(n) && n.text === "sendOne") add(indirect, p.getText());
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) && n.name.getText().replace(/["']/g, "") === "from_mailbox") {
      add(writes, ts.isPropertyAssignment(n) ? n.initializer.getText() : n.getText());
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && /(\.from_mailbox|\[["']from_mailbox["']\])$/.test(n.left.getText())) {
      add(writes, n.right.getText());
    }
    if ((ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) && /json_(set|object|insert|replace|patch)\b[\s\S]*from_mailbox/i.test(n.getText())) {
      add(writes, "set in SQL");
    }
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  return { calls, writes, indirect };
}

const unlisted = ({ calls, writes, indirect }: ReturnType<typeof scan>) =>
  [...indirect, ...calls.filter((c) => !CALLS.includes(c)), ...writes.filter((w) => !WRITES.includes(w))];

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)]));

it("every place that sets a From, and every use of sendOne, is on the sendable list", () => {
  const src = join(__dirname, "..", "src");
  const found = files(src).filter((f) => /\.(ts|tsx|mjs)$/.test(f))
    .map((f) => scan(relative(src, f), readFileSync(f, "utf8")));

  expect(found.flatMap((f) => f.calls).length).toBeGreaterThanOrEqual(2);
  expect(found.flatMap((f) => f.writes).length).toBeGreaterThanOrEqual(3);
  expect(found.flatMap(unlisted)).toEqual([]);
});

it.each([
  ["a new row from a refused address", 'const row = { kind: "email", spec: JSON.stringify({ from_mailbox: "a@example.com" }) };'],
  ["a From passed by short name", "const spec = { from_mailbox, to };"],
  ["a From changed afterwards", 'spec.from_mailbox = "a@example.com";'],
  ["a From set in SQL", "db.prepare(\"UPDATE boss_commands SET spec = json_set(spec, '$.from_mailbox', ?)\");"],
  ["a call with a refused sender", 'sendOne(env, { from: "a@example.com" });'],
  ["a From hidden in a spread", "sendOne(env, { from: row.inbox, ...input });"],
  ["the send call under another name", 'const deliver = sendOne; deliver(env, { from: "a@example.com" });'],
  ["the send call renamed on import", 'import { sendOne as post } from "./google";'],
  ["the send call reached through its module", 'google.sendOne(env, { from: "a@example.com" });'],
  ["the send call reached by its name in quotes", 'google["sendOne"](env, { from: "a@example.com" });'],
])("%s is caught", (_what, source) => {
  expect(unlisted(scan("worker/boss/probe.ts", source))).not.toEqual([]);
});
