#!/usr/bin/env node
// Lena's daily loop for Time-2-Read (heygetonmylevel included) (duty_business_loop_time_2_read, launchd com.seq.boss-business-loops, 05:20 Central).
// The shared reader, business-loops.mjs, for this business alone; the file exists so the duty has its own
// duty-run.sh token. Exit codes are the reader's: 2 = nothing read (named stop), 8 = morning section refused.
const { main } = await import("./business-loops.mjs");
process.exit(await main(["--business", "time-2-read", ...process.argv.slice(2)]));
