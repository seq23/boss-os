/**
 * A cloud turn works only while the shared lease is its own. No lease, no run. A lease that is lost, or
 * that cannot be reached for 8 minutes (it lasts 10), stops the work before anyone else can take it.
 * Logs name the stop and nothing else: never an error's text, which may quote a request.
 */
export const RENEW_MS = 2 * 60_000;
export const UNREACHABLE_MS = 8 * 60_000;

const everyMs = (fn, ms) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

/**
 * renew() resolves true (still ours) or false (not ours) and rejects when it could not be asked.
 * work(signal) resolves its exit code and stops when the signal aborts. end(ok) is told whether the work finished
 * unstopped with exit 0. Returns the exit code.
 */
export async function runLeased({ renew, end, work, log, onStopSignal = () => {}, now = Date.now, every = everyMs }) {
  const stop = new AbortController();
  const halt = (why) => {
    if (stop.signal.aborted) return;
    log(`NAMED STOP [${why}] the turn is stopping`);
    stop.abort(why);
  };
  onStopSignal(halt);
  const ask = () => Promise.resolve().then(renew).then((held) => (held === true ? "held" : "lost"), () => "unknown");

  let lastHeld = now();
  const first = await ask();
  if (first !== "held") {
    log(`NAMED STOP [${first === "lost" ? "NO_LEASE" : "LEASE_UNREACHABLE"}] nothing was run`);
    return 3;
  }

  const untick = every(async () => {
    const asked = now();
    const answer = await ask();
    if (answer === "held") lastHeld = asked;
    else if (answer === "lost") halt("LEASE_LOST");
    else if (asked - lastHeld >= UNREACHABLE_MS) halt("LEASE_UNREACHABLE");
  }, RENEW_MS);

  let code = 1;
  try {
    code = await work(stop.signal);
  } catch {
    log("NAMED STOP [TURN_FAILED] the turn could not run");
  } finally {
    untick();
    // After the work has stopped, never before: ending frees the lease for someone else.
    await Promise.resolve().then(() => end(!stop.signal.aborted && code === 0)).catch(() => log("NAMED STOP [END_NOT_TAKEN] the lease will run out by itself"));
  }
  return stop.signal.aborted ? 1 : code;
}
