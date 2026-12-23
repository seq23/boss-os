#!/usr/bin/env node
/**
 * THE "BOSS SIMONE" SIRI SHORTCUT, written here so a test can read what it sends. No key is ever inside: the Text
 * action is empty and an import question fills it on her phone (Apple drops the answer when a shortcut is shared).
 *
 *   node scripts/shortcut/boss-simone.mjs   -> signs it (macOS) into src/client/public/Boss Simone.shortcut
 *
 * Signing uses `shortcuts sign --mode anyone`, so anyone's iPhone will open it.
 */
export const DOOR_URL = "https://boss.sequoiataylor.com/api/boss/simone/voice";
export const ASK_PROMPT = "What should I tell Simone?";
export const KEY_QUESTION = "Paste your Siri key from Boss OS Settings";

const id = (n) => `B055510E-0000-4000-8000-00000000000${n}`;
const output = (n, name) => ({ OutputUUID: id(n), OutputName: name, Type: "ActionOutput" });
const variable = (n, name) => ({ Value: output(n, name), WFSerializationType: "WFTextTokenAttachment" });
/** A string with one earlier action's output in it: the placeholder character marks where. */
const textWith = (before, n, name) => ({
  Value: { string: `${before}\uFFFC`, attachmentsByRange: { [`{${before.length}, 1}`]: output(n, name) } },
  WFSerializationType: "WFTextTokenString",
});
const plain = (string) => ({ Value: { string }, WFSerializationType: "WFTextTokenString" });
const dictionary = (fields) => ({
  Value: { WFDictionaryFieldValueItems: fields.map(([key, value]) => ({ WFItemType: 0, WFKey: plain(key), WFValue: value })) },
  WFSerializationType: "WFDictionaryFieldValue",
});
const action = (name, params) => ({ WFWorkflowActionIdentifier: `is.workflow.actions.${name}`, WFWorkflowActionParameters: params });

export function shortcut() {
  return {
    WFWorkflowClientVersion: "2302.0.4",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4282601983, WFWorkflowIconGlyphNumber: 59511 },
    WFWorkflowTypes: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowImportQuestions: [{ ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", Text: KEY_QUESTION, DefaultValue: "" }],
    WFWorkflowActions: [
      action("gettext", { UUID: id(1), WFTextActionText: "" }),
      action("ask", { UUID: id(2), WFAskActionPrompt: ASK_PROMPT, WFInputType: "Text" }),
      action("downloadurl", {
        UUID: id(3), WFURL: DOOR_URL, WFHTTPMethod: "POST", ShowHeaders: true,
        WFHTTPHeaders: dictionary([["Authorization", textWith("Bearer ", 1, "Text")]]),
        WFHTTPBodyType: "JSON",
        WFJSONValues: dictionary([["text", textWith("", 2, "Provided Input")]]),
      }),
      action("getvalueforkey", { UUID: id(4), WFGetDictionaryValueType: "Value", WFDictionaryKey: "say", WFInput: variable(3, "Contents of URL") }),
      action("speaktext", { WFText: textWith("", 4, "Dictionary Value") }),
    ],
  };
}

const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function xml(value) {
  if (Array.isArray(value)) return `<array>${value.map(xml).join("")}</array>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (typeof value === "number") return `<integer>${value}</integer>`;
  if (typeof value === "string") return `<string>${escape(value)}</string>`;
  return `<dict>${Object.entries(value).map(([key, v]) => `<key>${escape(key)}</key>${xml(v)}`).join("")}</dict>`;
}
export const plist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${xml(shortcut())}</plist>
`;

// The Node parts load only when this file is run, so a test inside the Worker can import the shortcut itself.
if (globalThis.process?.argv?.[1]?.endsWith("boss-simone.mjs")) {
  const [{ execFileSync }, { mkdtempSync, rmSync, writeFileSync }, { tmpdir }, { join }, { fileURLToPath }] = await Promise.all(
    [import("node:child_process"), import("node:fs"), import("node:os"), import("node:path"), import("node:url")]);
  const dir = mkdtempSync(join(tmpdir(), "voice-shortcut-"));
  try {
    const unsigned = join(dir, "Boss Simone.shortcut");
    writeFileSync(unsigned, plist());
    execFileSync("plutil", ["-convert", "binary1", unsigned]);
    const signed = fileURLToPath(new URL("../../src/client/public/Boss Simone.shortcut", import.meta.url));
    execFileSync("shortcuts", ["sign", "--mode", "anyone", "--input", unsigned, "--output", signed], { stdio: "inherit" });
    console.log(`signed: ${signed}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
