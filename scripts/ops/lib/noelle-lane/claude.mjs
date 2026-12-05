#!/usr/bin/env node
// Her claude lane (AI_RUN_CLAUDE_BIN, set by noelle.sh): the engine inside her walls. See ../noelle-lane.mjs.
import { main } from "../noelle-lane.mjs";
main("claude", process.argv.slice(2));
