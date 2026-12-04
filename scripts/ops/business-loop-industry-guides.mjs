#!/usr/bin/env node
// Renee's daily loop for Industry Guides (duty_business_loop_industry_guides, launchd com.seq.boss-business-loops, 05:20 Central).
// The shared reader, business-loops.mjs, for this business alone; the file exists so the duty has its own
// duty-run.sh token. Exit codes are the reader's: 2 = nothing read (named stop), 8 = morning section refused.
const { main } = await import("./business-loops.mjs");
process.exit(await main(["--business", "industry-guides", ...process.argv.slice(2)]));
