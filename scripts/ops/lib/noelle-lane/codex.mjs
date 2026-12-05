#!/usr/bin/env node
// Her codex lane (AI_RUN_CODEX_BIN, set by noelle.sh): the engine inside her walls. See ../noelle-lane.mjs.
import { main } from "../noelle-lane.mjs";
main("codex", process.argv.slice(2));
