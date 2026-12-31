#!/usr/bin/env node
/**
 * NOELLE'S BROKER CLIENT (29 Nov 2026). Copied by lib/noelle-sandbox.sh to ~/.boss-os/noelle/bin/noelle-tool and
 * land-after, and run INSIDE her sandbox, which cannot read this repo: so it imports nothing but node itself.
 * It reads the files a verb takes (open-pr's body, backlinks' list) under her sandbox's own read rules, sends
 * {argv, files} as one JSON line to the broker's socket (scripts/ops/noelle-broker.mjs), and prints the answer.
 * FILE_ARGS must match the broker's VERBS (tests/noelleBroker.test.ts holds them together).
 */
import { createConnection } from "node:net";
import { readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";

export const SOCK = process.env.NOELLE_BROKER_SOCK_FIXED ?? "__SOCK__";
/** This run's secret, in its own run folder: the broker answers no request without it. */
export const KEYFILE = "__KEYFILE__";
export const FILE_ARGS = Object.freeze({ "open-pr": [3], backlinks: [1], bet: [0], "brain-write": [2], "reply-draft": [0], delegate: [1], bridge: [1], read: [3], draft: [3], web: [1], helper: [0], card: [1], data: [1], send: [0], publish: [0] });
// The verbs whose source's PLACE the broker proves (where it sits decides free lanes): sent as an absolute path.
const PLACED = new Set(["read", "draft"]);
export const FILE_MAX = 200_000;

export function request(argv, cwd = process.cwd()) {
  const files = {};
  argv = [...argv];
  for (const i of FILE_ARGS[argv[0]] ?? []) {
    try {
      const full = resolve(cwd, String(argv[i + 1] ?? ""));
      if (PLACED.has(argv[0]) && argv[i + 1] !== undefined) argv[i + 1] = full;
      if (statSync(full).isFile() && statSync(full).size <= FILE_MAX) files[String(i)] = readFileSync(full).toString("base64");
    } catch { /* the broker names the file it did not get */ }
  }
  return { argv, files };
}

export function send(sock, req) {
  return new Promise((done) => {
    const c = createConnection(sock);
    let buf = "";
    c.setEncoding("utf8");
    c.on("connect", () => c.write(JSON.stringify(req) + "\n"));
    c.on("data", (d) => { buf += d; });
    c.on("end", () => { try { done(JSON.parse(buf.trim())); } catch { done(null); } });
    c.on("error", (e) => done({ code: 3, out: `NAMED STOP [BROKER_DOWN] the broker is not running (${e.code ?? e.message}); nothing was done\nOUTPUT 0` }));
  });
}

const me = basename(process.argv[1] ?? "");
if (me === "noelle-tool" || me === "land-after") {
  const argv = me === "land-after" ? ["land-after", ...process.argv.slice(2)] : process.argv.slice(2);
  let key = "";
  try { key = readFileSync(KEYFILE, "utf8"); } catch { /* the broker refuses, naming it */ }
  const res = await send(SOCK, { ...request(argv), key });
  if (!res) { console.log("NAMED STOP [BROKER_NO_ANSWER] the broker gave no answer; nothing was done\nOUTPUT 0"); process.exit(3); }
  if (res.out) process.stdout.write(res.out.endsWith("\n") ? res.out : `${res.out}\n`);
  process.exit(Number.isInteger(res.code) ? res.code : 3);
}
