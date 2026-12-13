/**
 * NO SCRIPT USES A NAME THAT DOES NOT EXIST (13 Dec 2026). The .mjs jobs are outside `npm run typecheck`, so a renamed
 * constant left `mailbox` undefined in `interest-ledger.mjs --senders` with every check green: it would only have
 * failed when the job ran. The compiler reads every script and shared module; only unknown names count here.
 */
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { expect, test } from "vitest";

const UNKNOWN_NAME = new Set([2304, 2552, 18004]);
const options: ts.CompilerOptions = {
  noEmit: true, allowJs: true, checkJs: true, skipLibCheck: true, strict: false, allowImportingTsExtensions: true,
  module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: ["node", "@cloudflare/workers-types"],
};
function unknownNames(files: string[], edit: (file: string, text: string) => string = (_f, text) => text): string[] {
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, target, ...rest) => files.includes(name)
    ? ts.createSourceFile(name, edit(name, ts.sys.readFile(name) ?? ""), target, true, ts.ScriptKind.JS) : read(name, target, ...rest);
  const program = ts.createProgram(files, options, host);
  return files.flatMap((f) => program.getSemanticDiagnostics(program.getSourceFile(f)))
    .filter((d) => UNKNOWN_NAME.has(d.code))
    .map((d) => `${d.file?.fileName}:${(d.file?.getLineAndCharacterOfPosition(d.start ?? 0).line ?? 0) + 1} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
}

test("every script and shared module uses only names that exist", () => {
  const files = execFileSync("git", ["ls-files", "scripts/*.mjs", "src/*.mjs"], { encoding: "utf8" }).split("\n").filter(Boolean);
  expect(files).toContain("scripts/ops/interest-ledger.mjs"); // an empty list would pass while reading nothing
  expect(unknownNames(files)).toEqual([]);
}, 120_000);

test("the check catches the one that got through", () => {
  const file = "scripts/ops/interest-ledger.mjs";
  const found = unknownNames([file], (_f, text) => text.replace("outbound: from === brokerageMailbox(),", "outbound: from === mailbox,"));
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("'mailbox'");
}, 60_000);
