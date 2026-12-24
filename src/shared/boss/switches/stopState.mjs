/**
 * DID IT REALLY STOP? (23 Dec 2026). After "Noelle off" or "stop everything", every channel that command
 * covers (cover.mjs) is judged from a read taken AFTER she asked:
 *
 *   off          read back closed, since she asked
 *   still_on     read back open, or a run that had already started is still going, since she asked
 *   checking     not read again yet, and she asked less than WAIT_MS ago
 *   not_checked  anything else: not read, read before she asked, cannot be read, or not on the list
 *
 * "Stopped" is said only when every covered channel is off. Pure: the caller hands it the reads.
 */
import { BY_HAND, classesFor, feedClass, JOBS } from "./cover.mjs";
import { POSTERS } from "./posting.mjs";

/** How long a channel may stay unread before the answer stops being "checking". */
export const WAIT_MS = 10 * 60_000;

const isWorkflow = (file) => /^\.github\/workflows\//.test(file ?? "");
const PLACE_KEYS = { GitHub: "github", Buffer: "buffer", "Pin feeds": "pins", "Your Mac and Cloudflare timers": "mac" };

/**
 * `view` is viewFor()'s answer, `reads` a Map of key -> { v, at } (the same rows, plus `run:<repo>`),
 * `manifest` the Schedule list, `operatingStopped` the Worker's own stop flag as just read.
 */
export function stopState({ command, askedAt, keepsSearch = true, view, reads, manifest, operatingStopped, now, hands = BY_HAND }) {
  const classes = new Set(classesFor(command, keepsSearch));
  const classOfRow = new Map(Object.entries(JOBS).flatMap(([cls, list]) => list.map((id) => [id, cls])));
  const rows = new Map(manifest.rows.map((r) => [r.id, r]));
  const pending = now - askedAt < WAIT_MS ? "checking" : "not_checked";
  const since = (at) => typeof at === "number" && at >= askedAt;

  const channels = [];
  const add = (id, name, state, why) => channels.push({ id, name, state, ...(why ? { why } : {}) });

  for (const item of view.items) {
    const row = rows.get(item.id);
    // A sender that answers on its own site is a channel from the first moment, read or not.
    if (item.id.startsWith("poster:")) {
      if (!classes.has(POSTERS[item.id.slice("poster:".length)])) continue;
      const read = reads.get(item.id);
      const said = read && since(read.at) ? read.v.switch : undefined;
      if (said === "held") add(item.id, item.name, "off");
      else if (said === "on") add(item.id, item.name, "still_on", item.what);
      else add(item.id, item.name, said === undefined && !(read && since(read.at)) ? pending : "not_checked", item.what);
      continue;
    }
    if (!row) {
      const read = reads.get(item.id);
      if (!read || !classes.has(feedClass(read.v.business))) continue;
      if (item.id.startsWith("pin:")) {
        const said = since(read.at) ? read.v.switch : undefined;
        // A pin dated after the day she asked was released after the stop. A quiet feed proves nothing.
        const late = since(read.at) && read.v.last && read.v.last > new Date(askedAt).toISOString().slice(0, 10);
        if (said === "held") add(item.id, item.name, "off");
        else if (said === "on") add(item.id, item.name, "still_on", "The feed says the stop does not reach it.");
        else if (said === "unreadable") add(item.id, item.name, "not_checked", item.what);
        else if (late) add(item.id, item.name, "still_on", "A pin dated after you asked is in the feed.");
        else add(item.id, item.name, "not_checked", "This feed does not obey the stop switch yet, and a quiet feed proves nothing.");
      } else {
        add(item.id, item.name, item.state === "unknown" || !since(read.at) ? pending : item.state === "off" ? "off" : "still_on", item.what);
      }
      continue;
    }
    // A row nobody placed is covered: it must show, not vanish.
    if (!classes.has(classOfRow.get(row.id) ?? "marketing")) continue;
    if (classOfRow.get(row.id) === "westpeek") {
      add(row.id, item.name, "not_checked", "West Peek OS has its own switch.");
      continue;
    }

    const t = row.trigger ?? {};
    // "Stop everything" closes the Worker's clock at once, whatever an older read says.
    const clockClosed = command === "everything" && operatingStopped && t.clock === "worker" && !t.launchd?.length;
    const runs = t.repo && isWorkflow(t.file) ? reads.get(`run:${t.repo}`) : undefined;
    if (runs && since(runs.at) && runs.v.files.includes(t.file)) {
      add(row.id, item.name, "still_on", "A run that had already started is still going.");
    } else if (t.repo && isWorkflow(t.file) && !(runs && since(runs.at))) {
      add(row.id, item.name, pending, "Its runs have not been read since you asked.");
    } else if (clockClosed || (item.state === "off" && since(item.at))) {
      add(row.id, item.name, "off");
    } else if (item.state === "on" && since(item.at)) {
      add(row.id, item.name, "still_on");
    } else {
      add(row.id, item.name, pending);
    }
  }

  // A place that could not be read in full has no rows to judge, so it is a channel of its own.
  for (const place of view.places) {
    const read = reads.get(`reader:${PLACE_KEYS[place.label]}`);
    if (place.ok && since(read?.at)) continue;
    add(`place:${PLACE_KEYS[place.label]}`, place.label, pending, place.ok ? "Not read since you asked." : place.error);
  }
  // A job file not opened yet may hold a timer: until every one is, the list of senders is not whole.
  if (!view.unlisted_complete) add("unlisted:pending", "GitHub jobs not on the list", pending, "Not every GitHub job file has been opened yet.");
  for (const u of view.unlisted) {
    if (u.state === "off") continue;
    add(u.id, `${u.repo}: ${u.name}`, "not_checked", "A timed job that is not on the switch list.");
  }
  for (const hand of hands) {
    if (classes.has(hand.cls)) add(hand.id, hand.name, "not_checked", hand.why);
  }

  const count = (state) => channels.filter((c) => c.state === state).length;
  const totals = { off: count("off"), still_on: count("still_on"), checking: count("checking"), not_checked: count("not_checked"), total: channels.length };
  const stopped = totals.total > 0 && totals.off === totals.total;
  return { command, asked_at: askedAt, stopped, line: lineFor(totals, stopped), totals, channels };
}

function lineFor(t, stopped) {
  if (stopped) return `Stopped. All ${t.total} were read back off.`;
  const parts = [`${t.off} read back off`];
  if (t.still_on) parts.push(`${t.still_on} still on`);
  if (t.checking) parts.push(`${t.checking} being checked`);
  if (t.not_checked) parts.push(`${t.not_checked} could not be checked`);
  return `${t.still_on ? "Not stopped" : "Not confirmed stopped"}: ${parts.join(", ")}.`;
}
