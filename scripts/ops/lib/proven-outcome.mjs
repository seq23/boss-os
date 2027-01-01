/**
 * "IT IS ALREADY TRUE" IS CHECKED BY CODE (1 Jan 2027, tsk_mb7x882z3t8sfrpb: the repair of a failed live check found
 * the outcome met, blocked with nothing to build, and was saved as failed, which nothing can settle).
 *
 * The planner's word only asks. The check is the one post-land-check recorded in its verdict comment, named by the
 * repair's own task input, and it is run again here through ~/bin/outcome-read (no shell, no sign-in) and read the way
 * post-land-check's `evaluate` reads it. Anything missing, edited, refused, foreign, unread or short of the floor is
 * not proof, and the repair fails as before.
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { GRID_OWNER } from "../../../src/shared/boss/grid.mjs";

export const PROVEN_TAG = "OUTCOME_ALREADY_PROVEN";

const no = (why) => ({ proven: false, why });

/** The merge and verdict comment a live-check repair is about, as ~/bin/live-repair-intake.mjs writes them. */
function recordedVerdict(input) {
  let value = input;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  if (value?.repair_source !== "live_outcome") return null;
  const m = new RegExp(`after merge ([a-f0-9]{7,40})\\. The public verdict is https://github\\.com/${GRID_OWNER}/([\\w-][\\w.-]*)/pull/([1-9]\\d*)#issuecomment-(\\d+)\\.`)
    .exec(String(value.prompt ?? ""));
  return m ? { sha: m[1], repo: m[2], number: m[3], comment: m[4] } : null;
}

/** The check and floor in a verdict comment, or why it is not one to run. */
function checkIn(comment, { repo, number }) {
  if (comment?.user?.login !== GRID_OWNER) return no("the verdict comment is not the owner account's");
  if (!String(comment.issue_url ?? "").endsWith(`/repos/${GRID_OWNER}/${repo}/issues/${number}`)) return no("the verdict comment is on another pull request");
  if (!comment.created_at || comment.created_at !== comment.updated_at) return no("the verdict comment was edited after it was posted");
  const body = String(comment.body ?? "").replace(/\r/g, "");
  if (!/^Outcome check \(live\): (FAIL|COULDNT-CHECK)\b/.test(body)) return no("the comment is not a failed live check");
  const line = /^Check: `(.+)` \(expect (count:)?>=([1-9]\d*)\), on /m.exec(body);
  if (!line) return no("the verdict records no check with a floor above zero");
  // post-land-check masks addresses before posting, so a masked check is not the check that was recorded.
  if (line[1].includes("[email]")) return no("the recorded check has a masked address");
  return { proven: true, check: line[1], integerOnly: Boolean(line[2]), floor: Number(line[3]) };
}

/** outcome-read's output against the floor, as post-land-check counts it. */
function meetsFloor(output, { check, floor, integerOnly }) {
  const rows = String(output).split("\n").map((r) => r.trim()).filter(Boolean);
  if (!rows.length) return no("the check printed nothing");
  const integer = rows.length === 1 && /^\d{1,18}$/.test(rows[0]);
  const count = integer ? Number(rows[0]) : rows.length;
  // A page's status is a code, never a count.
  if (check.includes("%{http_code}") && !check.includes("|")) {
    const want = floor >= 100 && floor <= 599 ? floor : 200;
    return count === want ? { proven: true, seen: `the page answered ${count}` } : no(`the page answered ${count}, needed ${want}`);
  }
  if (integerOnly && !integer) return no("the check printed no explicit count");
  return count >= floor ? { proven: true, seen: `count ${count}, needed at least ${floor}` } : no(`count ${count}, needed at least ${floor}`);
}

/** Run the recorded check now. `{ proven: true, reason }` only when it passes. */
export function provenOutcome(input, { githubDir, reader }) {
  const at = recordedVerdict(input);
  if (!at) return no("the repair records no live-check verdict");
  const full = `${GRID_OWNER}/${at.repo}`;
  const read = spawnSync("gh", ["api", `repos/${full}/issues/comments/${at.comment}`], { encoding: "utf8", timeout: 60_000 });
  if (read.status !== 0) return no("the verdict comment could not be read");
  let comment;
  try { comment = JSON.parse(read.stdout); } catch { return no("the verdict comment could not be read"); }
  const recorded = checkIn(comment, at);
  if (!recorded.proven) return recorded;
  // The reader holds no login, and is handed none of this run's keys.
  const outcomeRead = (args) => spawnSync(reader, args, {
    encoding: "utf8", timeout: 300_000, env: { HOME: homedir(), PATH: process.env.PATH, OUTCOME_READ_REPO: full },
  });
  const source = outcomeRead(["--provenance", join(githubDir, at.repo), at.sha, recorded.check]);
  if (source.status !== 0) return no(`the check's source was not confirmed (outcome-read exit ${source.status})`);
  const ran = outcomeRead(["--floor", String(recorded.floor), at.sha, recorded.check]);
  if (ran.status !== 0) return no(`the check did not run (outcome-read exit ${ran.status})`);
  const met = meetsFloor(ran.stdout, recorded);
  if (!met.proven) return met;
  return { proven: true, reason: `nothing to build: the recorded live check of ${full}#${at.number} passed when code ran it again (${met.seen}): https://github.com/${full}/pull/${at.number}#issuecomment-${at.comment}` };
}
