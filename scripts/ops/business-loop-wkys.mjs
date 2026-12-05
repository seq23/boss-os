#!/usr/bin/env node
// The daily loop for We Keep You Spry (Noelle's business, a read-only script; duty_business_loop_wkys, launchd com.seq.boss-business-loops, 05:20 Central).
// The shared reader, business-loops.mjs, for this business alone; the file exists so the duty has its own
// duty-run.sh token. Exit codes are the reader's: 2 = nothing read (named stop), 8 = morning section refused.
const { main } = await import("./business-loops.mjs");
process.exit(await main(["--business", "wkys", ...process.argv.slice(2)]));
