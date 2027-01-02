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
/** Each try waits about 25 seconds at the door, so she waits about two and a half minutes at most. */
export const ANSWER_TRIES = 6;
export const STILL_WORKING = "I am still working on it. I will read it to you the next time you say hey Simone.";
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

const group = (n) => `B055510E-0000-4000-9000-00000000000${n}`;
const post = (n, fields) => [action("downloadurl", {
  UUID: id(n), WFURL: DOOR_URL, WFHTTPMethod: "POST", ShowHeaders: true,
  WFHTTPHeaders: dictionary([["Authorization", textWith("Bearer ", 1, "Text")]]),
  WFHTTPBodyType: "JSON", WFJSONValues: dictionary(fields),
})];
const value = (n, key, from) => action("getvalueforkey",
  { UUID: id(n), WFGetDictionaryValueType: "Value", WFDictionaryKey: key, WFInput: variable(from, "Contents of URL") });
const speak = (n) => action("speaktext", { WFText: textWith("", n, "Dictionary Value") });
/** "If this has any value" (100): the door leaves the field out when there is nothing to read. */
const when = (n, g, then) => [
  action("conditional", { GroupingIdentifier: group(g), WFControlFlowMode: 0, WFCondition: 100, WFInput: { Type: "Variable", Variable: variable(n, "Dictionary Value") } }),
  ...then,
  action("conditional", { GroupingIdentifier: group(g), WFControlFlowMode: 2 }),
];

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
      // An answer that came after the last run stopped waiting is read first.
      ...post(2, [["answer", plain("late")]]),
      value(3, "say", 2),
      ...when(3, 1, [speak(3)]),
      action("ask", { UUID: id(4), WFAskActionPrompt: ASK_PROMPT, WFInputType: "Text" }),
      ...post(5, [["text", textWith("", 4, "Provided Input")]]),
      value(6, "say", 5),
      speak(6),
      value(7, "id", 5),
      ...when(7, 2, [
        action("repeat.count", { GroupingIdentifier: group(3), WFControlFlowMode: 0, WFRepeatCount: ANSWER_TRIES }),
        ...post(8, [["answer", textWith("", 7, "Dictionary Value")]]),
        value(9, "say", 8),
        ...when(9, 4, [speak(9), action("exit", {})]),
        action("repeat.count", { GroupingIdentifier: group(3), WFControlFlowMode: 2 }),
        action("speaktext", { WFText: STILL_WORKING }),
      ]),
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
