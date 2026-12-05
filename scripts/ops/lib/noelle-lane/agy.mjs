#!/usr/bin/env node
// Her agy lane (AI_RUN_AGY_BIN, set by noelle.sh): the engine inside her walls. See ../noelle-lane.mjs.
import { main } from "../noelle-lane.mjs";
main("agy", process.argv.slice(2));
