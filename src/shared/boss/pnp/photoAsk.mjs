import { aiLineFor, htmlWithAiLine } from "../mail/aiLine.mjs";

/**
 * MONTHLY REAL-WORK PHOTO ASK TO VALERIE (owner ruling, 8 Dec 2026 — kills the 1 Nov 2026 "never
 * Valerie" / weekly Sequoia Decide-item rule). When nothing new has come in for 30 days, Noelle
 * emails Valerie (hello@porchandparty901.com) at most once a month asking for her latest porch and
 * party photos from her camera roll, with the direct P&P Studio upload link. Between jobs, Noelle
 * fills calendar gaps with AI-generated porch and party photos.
 *
 * The pure rule: whether today's run asks, and the email it sends to Valerie. Read by
 * `scripts/ops/pnp-photo-ask.mjs`, which ~/bin/pnp-listings.sh runs before every listings run.
 */
export const NOTHING_NEW_DAYS = 30;
export const ASK_EVERY_DAYS = 30;
export const STUDIO_URL = "https://pnpstudio.spryexecutiveos.com";
export const PHOTO_ASK_TO = "hello@porchandparty901.com";
const DAY = 86_400_000;

/**
 * WHAT COUNTS AS NEW REAL WORK IN P&P STUDIO: an uploaded photo or video, a clip, AND A PHOTO SET
 * (13 Nov 2026: photo sets, `pack_photos`, were not counted, so the newest real work read 24 Oct when
 * photos had come in on 12 Nov, and she was about to be asked again for photos she had just added).
 * Only sets uploaded as real work count (`photo_packs.made_by = 'studio'`): the content engine
 * writes its own designed carousels as photo sets (`made_by = 'engine'`), and counting them would
 * mean Valerie is never asked for real job photos again.
 * One row: `n` on file, `newest` the latest created_at.
 */
export const STUDIO_PHOTOS_SQL = "SELECT COUNT(*) AS n, MAX(created_at) AS newest FROM ("
  + "SELECT created_at FROM assets WHERE upload_status = 'uploaded' AND (mime_type LIKE 'image/%' OR mime_type LIKE 'video/%')"
  + " UNION ALL SELECT created_at FROM clips WHERE status IN ('draft','approved')"
  + " UNION ALL SELECT pp.created_at FROM pack_photos pp JOIN photo_packs p ON p.id = pp.pack_id WHERE pp.upload_status = 'uploaded' AND p.made_by = 'studio')";

/** A D1 time as ms. `datetime('now')` has no zone: it is UTC. null when there is none. Pure. */
export function d1Time(value) {
  if (!value) return null;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${String(value).replace(" ", "T")}Z`);
  return Number.isFinite(t) ? t : null;
}

/**
 * `newest`: the newest real-work photo or clip time (ms) across every source that was read, or null
 * when the sources hold none. `lastAsked`: when Valerie was last asked (ms) or null. Pure.
 */
export function photoAskDue({ newest, lastAsked, now }) {
  const days = newest === null || newest === undefined ? null : Math.floor((now - newest) / DAY);
  if (days !== null && days < NOTHING_NEW_DAYS) return { ask: false, days, why: `newest real-work photo is ${days} days old` };
  if (lastAsked !== null && lastAsked !== undefined && now - lastAsked < ASK_EVERY_DAYS * DAY) {
    return { ask: false, days, why: `asked ${Math.floor((now - lastAsked) / DAY)} days ago; at most once a month` };
  }
  return { ask: true, days, why: days === null ? "no real-work photos on file" : `nothing new in ${days} days` };
}

/** Plain-English gap phrasing so the email never exposes a raw day counter. Pure. */
function humanGap(days) {
  if (days === null || days === undefined) return null;
  if (days >= 50) return "a couple of months";
  return "about a month";
}

function targetDateLabel(now) {
  const d = new Date((now ?? Date.now()) + 7 * DAY);
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });
}

/** Monthly email to Valerie asking for her latest camera-roll photos. Never names a customer. Pure. */
export function photoAskEmail({ days, now } = {}) {
  const span = humanGap(days);
  const byWhen = targetDateLabel(now);
  const opener = span === null
    ? `We're lining up next month's Porch & Party posts and would love 5 to 10 shots from recent setups (full porch, details, or before-and-after) by ${byWhen}.`
    : `It's been ${span} since your last batch of job photos. We're lining up next month's Porch & Party posts and would love 5 to 10 shots from recent setups (full porch, details, or before-and-after) by ${byWhen}.`;
  const privacy = "Quick note before you upload: please crop out any faces or house numbers.";
  const uploadNote = `Upload straight to P&P Studio:\n${STUDIO_URL}\n(Or just reply to this email if that's easier.)`;
  const noJobs = "No jobs lately? No problem. We'll post styled ideas clearly marked as inspiration, never as your work.";
  const signoff = "Thanks so much,\nNoelle, for the Porch & Party social team";
  const ai = aiLineFor("Porch & Party", "Noelle");
  const text = `Hi Valerie,\n\n${opener}\n\n${privacy}\n\n${uploadNote}\n\n${noJobs}\n\n${signoff}\n\n${ai}`;
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 16px;background:#faf7f2;font-family:Georgia,'Times New Roman',serif;color:#2c1810;line-height:1.6;font-size:15px;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">5 to 10 recent setup photos by ${byWhen}, upload or just reply.&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #ece4d8;border-radius:12px;overflow:hidden;">
    <div style="background:#2c1810;color:#faf7f2;padding:18px 24px;">
      <div style="font-size:18px;font-weight:700;letter-spacing:0.06em;">PORCH &amp; PARTY</div>
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;color:#e7d8c3;margin-top:2px;">Memphis &middot; Seasonal Porches &amp; Parties</div>
    </div>
    <div style="padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
      <p style="margin:0 0 14px;">Hi Valerie,</p>
      <p style="margin:0 0 16px;">${opener.replace(/&/g, "&amp;")}</p>
      <p style="margin:0 0 18px;font-size:14px;color:#5c4033;">${privacy}</p>
      <p style="margin:0 0 14px;">
        <a href="${STUDIO_URL}" style="display:inline-block;background:#b45309;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 24px;border-radius:8px;">Upload photos</a>
      </p>
      <p style="margin:0 0 18px;font-size:13px;color:#6b5b4f;">Prefer email? Just reply here and attach them.</p>
      <p style="margin:0 0 20px;color:#44403c;">${noJobs}</p>
      <p style="margin:0;padding-top:14px;border-top:1px solid #ece4d8;color:#57534e;font-size:13px;">
        Thanks so much,<br>
        <strong style="color:#2c1810;">Noelle, for the Porch &amp; Party social team</strong>
      </p>
    </div>
  </div>
</body>
</html>`;
  return {
    to: PHOTO_ASK_TO,
    subject: "Got any recent Porch & Party photos on your camera roll?",
    why: "Monthly check-in for any new Porch & Party photos from your camera roll.",
    text,
    // What is sent: the owner layout, so line 1 is the greeting and the ask (a request for photos never
    // says there is nothing to decide), and the sender's name signs it once, with the AI line under it.
    owner: { layout: "note", why: `Hi Valerie, could you send 5 to 10 recent setup photos by ${byWhen}?`, act: "How to send them is below." },
    layout: {
      happened: `${span === null ? "" : `It's been ${span} since your last batch of job photos. `}We're lining up next month's Porch & Party posts. Thank you!`,
      decideTitle: "Your photos",
      decide: [{ title: "Upload them, or just reply with them attached.", body: `Full porch, details, or before-and-after. Upload straight to P&P Studio: ${STUDIO_URL}` }],
      details: [privacy, noJobs],
      aiLine: ai,
    },
    // The AI line is the last line, under the signature (owner, 1 Jan 2027).
    html: htmlWithAiLine(html, ai),
  };
}
