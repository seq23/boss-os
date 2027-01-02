import { Hono } from "hono";
import { JSONParser } from "@streamparser/json";
import type { Env, Vars } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { audit, auditStatement } from "../lib/audit";
import { logEvent } from "../lib/log";
import { ok, badRequest, notFound, conflict, AppError } from "../lib/http";
import { CHURN_TABLES, SNAPSHOT_KEEP, SNAPSHOT_MIN_BYTES } from "../cron/cadence";
import { dropBridgeCards, unapproveAll } from "../agentBridge/core";
import { offAfterRestore } from "../growth/tiktokLoader";

export const vault = new Hono<{ Bindings: Env; Variables: Vars }>();

/**
 * A restore never deletes or replaces rows in these, it only adds the ones they lack: two have a trigger that
 * refuses it, and tiktok_loads is the once-only ledger, where an older copy would forget a video was already loaded.
 * The TikTok watch's two tables are the same: an older copy would forget a warning, or that a miss was already told.
 */
export const APPEND_ONLY_TABLES: ReadonlySet<string> = new Set(["agent_actions", "agent_bridge_audit", "tiktok_loads", "tiktok_warnings", "tiktok_watch"]);

/**
 * Snapshot coverage.
 *
 * Order matters on restore: parents before children, so foreign keys resolve.
 * A table missing from this list is a table that does not survive a rebuild, so
 * every table added by a migration belongs here.
 */
const SNAPSHOT_TABLES = [
  // Alert cards (migration 0453): what is open, whose it is and what was closed why. Losing them would re-open nothing and drop the work.
  "alert_cards",
  // Agent lane readings and turn status lines (migration 0454): which sign-in answered where, and the last line of each run.
  "agent_lane_state", "agent_turn_status",
  // On and off (migration 0432): the last read of where each job runs. A cache the next read rebuilds.
  "switch_reads",
  "switch_wants",
  // Camille's contracts and grants digest (migration 0413): bidder profiles, notices, bid cards, the outbox,
  // run and feed-call records. Losing them to a rebuild would resend or forget a lane's answers.
  "gov_entities", "gov_items", "gov_cards", "gov_outbox", "gov_runs", "gov_feed_calls",
  // The employee work queue. On Cloudflare Queues this lived outside the database and outside the
  // snapshot; as a table it is state like any other, and work accepted but not yet run must
  // survive a rebuild rather than be silently dropped by the restore that was meant to save it.
  "boss_task_queue",
  /*
   * HER LIVE BOOK AND THE MAIL THAT CARRIES IT.
   *
   * `capital_book` and `capital_book_line` are LOCAL_ONLY, which governs whether a CLOUD runtime may
   * put them in a snapshot — not whether they belong in one. Losing her book to a rebuild would be
   * losing the only record of what she had out to sell and at what floor, and the versions are the
   * history behind every call she made. `boss_inbound_mail` comes with them because the book's rows
   * point at it: a restore that brought the book back without the arrival it came from would restore
   * a book with a dangling reference and no provenance.
   */
  "boss_inbound_mail",
  /*
   * THE FIRM'S STANDING NOTICES. Every employee reads these at the top of every run, so a restore
   * that brought the employees back without them would rebuild a firm whose staff had been told
   * nothing — and it would look completely normal, because a prompt with no notice block in it
   * reads exactly like a prompt that never had one.
   */
  "boss_notices",
  "capital_book",
  "capital_book_line",
  // boss fix D (23 Oct 2026): the deal grid, her Rainmaker and do-not-suggest lists, the holders found.
  // LOCAL_ONLY in data_policy (0293), so a cloud snapshot excludes them; the private vault keeps them.
  "capital_deal_rows", // fix D
  "capital_party_lists", // fix D
  "capital_holders", // fix D
  // 0374: a grid push on its way in, swapped in whole by its last part (LOCAL_ONLY like the grid).
  "capital_deal_rows_staging",
  /*
   * THE POINTERS TO WORK MONIQUE EMAILED HER FROM THE LEDGER. A count, a kind and a clock — the
   * whole table is incapable of holding anything else — and losing it to a rebuild would silently
   * re-show a morning's crossings she has already worked, because `seen_at` is the only thing that
   * stops a pointer reappearing.
   */
  "brokerage_pointers",
  /*
   * DANIELLE'S DAILY PASS OVER THE GRID, AND WHICH SINGLE THING WAS PUT IN FRONT OF HER.
   *
   * `human_touch_days` is the one that must not be lost: the day is its PRIMARY KEY and that key IS
   * the one-a-day cap. A restore that dropped it would let the day be claimed a second time, which
   * is the exact failure the table exists to make impossible. The observations come with it because
   * the row it points at has to still be there, and the examinations because an observation with no
   * run behind it cannot say when anything last looked.
   */
  "grid_examinations",
  "grid_observations",
  "human_touch_days",
  // The airlock's classification registry. A restore that brought the records back without the
  // policy that governs them would rebuild the system with its residency rules erased - every
  // entity unclassified, which the guard refuses, so the restored system would be inert rather
  // than leaky. Either way the vault must carry the rules alongside what they protect.
  "data_policy", "record_policy", "policy_change_log",
  // The sync substrate. record_version is the load-bearing one: restore the records without the
  // versions they were at and every subsequent mutation from every device conflicts at once, so a
  // vault that saved the data would have destroyed the ability to sync it.
  "sync_device", "record_version", "sync_ledger", "sync_cursor", "sync_conflict",
  "lanes", "settings",
  "providers", "models", "routes", "budgets",
  "workload_profiles", "model_benchmarks",
  "agent_need_assessments", "agent_proposals",
  "employees", "task_templates",
  "approvals", "approval_events",
  "tasks", "task_events", "permission_envelopes", "evidence_packets",
  "employee_reviews",
  // `spend_bypass` sits beside the ledger it explains. A bypass is a decision the OWNER made —
  // this amount, for this reason, until this time — and the ledger rows it authorised carry its id.
  // Losing it in a rebuild would leave `usage_ledger.bypass_id` pointing at nothing, so a month
  // that read as "the budget plus three decisions" would silently become an unexplained overrun.
  "usage_ledger", "routing_decisions", "spend_bypass",
  /*
   * WHAT THE MODELS HAVE ACTUALLY DONE (0253). It is evidence, it is append-only, and it takes
   * months of real work to accumulate — losing it in a rebuild would reset every model to UNKNOWN
   * and put the router back to ordering candidates on price alone.
   */
  "model_job_outcome",
  "memory_items", "promotion_rules", "promotion_events",
  "vault_entries",
  "days", "day_flow_blocks", "open_loops", "gate_entries",
  "organizations", "people", "relationships",
  "meetings", "meeting_briefs", "meeting_captures", "follow_ups",
  "entities", "portfolio_vehicles", "wealth_tracks", "theses",
  "deals", "lps", "opportunities",
  "decisions", "predictions", "red_team_reviews", "calibrations", "capital_allocations",
  "knowledge_surfaces", "knowledge_items", "manual_versions",
  "knowledge_retirements", "knowledge_exports",
  "mastery_lenses", "pov_cards", "prompt_packets", "prompt_scores",
  "prompt_library", "prompt_traces",
  "capabilities", "active_defaults", "bench_candidates", "discovery_inbox",
  "after_action_reviews", "capability_patches",
  "decision_rights", "emotional_states", "compliance_flags", "failure_playbooks",
  "maintenance_items", "ip_assets", "brand_profiles", "learning_entries",
  "runtime_jobs", "document_artifacts", "seo_audits", "geo_probes",
  "bridge_handoffs",
  // Where work may run, and what each run did. The registry is load-bearing on restore: bring the
  // records back without it and the system rebuilds with no idea which backends were permitted,
  // which the guard refuses - inert rather than leaky, but still not restored.
  "execution_backends", "backend_runs",
  // Recurring work and what it produced. A restore that brought the reports back without the duty
  // that generates them would leave a system that has yesterday's intelligence and no way to get
  // tomorrow's - and one that restored the duty without its next_due_at would fire it immediately.
  "standing_duties", "executive_reports", "weekly_briefings",
  // 0204 — what Monique found in the mailbox. Irreplaceable in a way almost nothing else here is:
  // a finding is the product of reading months of mail on her Mac, and a restore that lost them
  // would need another full sweep to get them back. The `status` column is the valuable half —
  // which findings she has already acted on or dismissed — and nothing outside this table records
  // that. The rows themselves hold code names and composed prose, never a subject or an address.
  "mailbox_findings",
  // 0227 — Danielle's weekly Ahrefs findings. The rows are cheap to re-derive from next Thursday's
  // crawl; the `status` column is not. Which findings she has already acted on or dismissed exists
  // nowhere else, and a restore that lost it would re-raise every one of them on the next pass —
  // which is how a useful list becomes one she stops opening. The rows hold public domains,
  // repository names and counts Ahrefs already emailed her, and never an address.
  "site_audit_findings",
  // 0185 — the brokerage sourcing list. A restore that lost it would put her back to an empty
  // funnel with no record of which firms had already been reviewed or rejected, so the next sweep
  // would hand her names she has already decided against. The review status is the valuable part.
  "sourcing_candidates",
  // 0221 — the outreach letters and her verdict on each. NOT RE-DERIVABLE: a redraft is composed
  // from the note she wrote on the previous attempt, so losing the attempts loses the only record
  // of what was already tried and why it was sent back. Restoring the candidate without the letters
  // would hand her a firm marked "reviewed" with nothing behind it, which is the dead end this
  // table exists to remove.
  "buyer_outreach_drafts",
  // 0259 — one act of hers with one reason, applied to many dockets. NOT RE-DERIVABLE: the shared
  // reason is copied onto each approval, but WHICH thirteen were one act, and how many of them
  // failed, exists only here. Restoring the approvals without it leaves thirteen identical notes
  // with nothing saying they were one decision.
  "approval_batches",
  // 0260 — where each approved letter's Gmail draft went: the draft id in her mailbox, or the
  // named stop. The draft itself lives in Gmail and survives anything here; this row is the only
  // link from a letter on the desk to it, and without it the desk would offer to create a second.
  "gmail_drafts",
  // 0261 — the rewrite she is owed for each letter she sent back with a note: which letter, which
  // note, where it is (queued/running/ready/failed) and who wrote it. NOT RE-DERIVABLE: a ready
  // row is the only link from her note to the attempt that answered it.
  "outreach_rewrites",
  // 0264 — "find firms that did X and draft the ask": the instruction, its counts, and every firm
  // named with the sentence and URL that named it. The letters live in buyer_outreach_drafts; the
  // evidence for why each firm got one lives only here.
  "ask_scans",
  "ask_scan_findings",
  // 0296 — the morning email as it went (every decision with its context) and the current buy↔sell
  // matches. The morning is not re-derivable once the section files on her Mac are cleared.
  "morning_digests",
  // 0330 — the morning email's sections before it goes (the Mac→cloud move): what each job wrote for
  // the next morning. Lose them in a rebuild and that morning's email is missing its sections.
  "morning_sections",
  // 0331 — Open Loops: everything she approved that is not finished. Typed by hand and by agents;
  // not re-derivable from anywhere else.
  "owner_open_loops",
  // Decided for you (28 Nov 2026): every consequential decision made for her and her keep/change/undo answer;
  // never deleted, so a rebuild that dropped them would lose her record of what was decided and what she said.
  "decision",
  // 0350 — Kendra's alarms: which ran-but-produced-nothing, stuck-task and failed-owner-email alarms
  // are open, since when, and the repair each opened. Lose them and every alarm reopens as new.
  "system_alarms",
  // 0359: Simone's Go? cards (headers only; cleared when a card closes).
  "owner_invitations",
  // 0334 — the Hicks quarterly update: each quarter's draft and her decision, the carried-over lines,
  // and every subject already sent (never reused). Not re-derivable once a quarter has passed.
  "client_update_drafts",
  "client_update_carryover",
  "client_update_subjects",
  "capital_matches",
  "capital_matches_staging", // 0374: a matches push on its way in
  "capital_match_taps",
  "capital_dismissed",
  // Danielle's repo changes (0265): her instruction, the plan, her reply, the PR and the proof.
  "repo_changes",
  /*
   * 0273 — an ops run that could NOT do what she asked, and the email about it.
   *
   * IN THE SNAPSHOT BECAUSE `sent_at` IS THE ONLY RECORD THAT SHE WAS TOLD. Lose these rows in a
   * rebuild and either she is told a second time about something she already handled, or — worse —
   * a notice that had not gone yet is silently dropped and she is never told at all. The task row
   * cannot stand in for it: `tasks` says the run failed, never that anybody heard about it.
   */
  "boss_task_notices",
  "boss_signin_guard", // 0430: sign-in counts (LOCAL_ONLY, so a cloud snapshot leaves them out)
  // The duty lane (0267): her phrase, the draft as she saw it, every refusal, how she approved it.
  "duty_drafts",
  // 0268 — Monique's comment digests and, on each row, HER instruction (who / when / via) and the
  // result. The instruction rows are the audit trail for every comment hidden or answered as the
  // channel; a rebuild without them could not say why a comment was hidden.
  "comment_watch_digests", "comment_watch_items",
  // 0279 — the service rules (docs/SERVICE_RULES.md): her standing constraints and registered repos
  // are hers and not re-derivable; the waits (keys, DNS, Drive) are what resume work when they clear,
  // and a rebuild without them would leave that work waiting forever. A hand-off row is ciphertext
  // only, expires in seven days, and is deleted the moment her Mac vaults it.
  "boss_operator_constraint", "boss_repo_registry", "boss_secret_wait", "boss_dns_wait", "boss_drive_watch", "boss_secret_handoff",
  // 0288 — Camille's research pages and the one list of delivered work: a page is a document she asked
  // for and is not re-derivable without re-running the research; the list is Zora's filing.
  "research_pages", "delivered_work",
  // 0290 — the job codes that left her email, keyed by the Message-ID her reply quotes. Lose them and
  // a reply to an email sent before the restore no longer finds its job.
  "boss_mail_refs",
  "boss_commands",
  "boss_sent_mail", "boss_mail_senders",
  // 0431 — the sender and subject behind a name ref in a stored message. Lose them and an Updates post
  // or a notice written before the restore shows the ref with no name behind it.
  "boss_mail_names",
  "warm_references",
  "waiting_on",
  "preseed_watch",
  // 0294 (boss fix L) — the LP tracker, prospects and their touches, the approved prospect email,
  // her name rules, the 8Raise ledger and the catch-up record. Parents before children: prospects
  // before prospect_touches. None of it re-derives: decisions she tapped, touches already sent.
  "quiet_people",
  // 0337 — which models each job may use, as she set them on Settings. Not re-derivable once changed.
  "model_job_policies",
  // 0340 — Brave Search's searches used per day. Kept so a rebuild cannot hand back a spent day's cap.
  "free_search_quota_days",
  // 0351 — per-person reminder streaks and RR-list repliers (6 Nov 2026).
  "person_reminders",
  "rainmaker_addresses",
  "lp_reply_drafts", // fix L
  "prospects", // fix L
  "prospect_touches", // fix L
  "prospect_templates", // fix L
  "prospect_name_rules", // fix L
  "prospect_template_rules", // her standing rules for the prospect email (25 Oct 2026)
  "eightraise_ledger", // fix L
  "catchup_suggestions", // fix L
  // 0263 — the latest health reading per grid property per reader: a status code and latency, a
  // workflow conclusion, a week of Search Console clicks, a deployment's age. RE-DERIVABLE only
  // going forward: the readers run again, but the history — when a site first went 5xx, which
  // week the impressions fell — exists only here, and a restore without it loses the trend the
  // card is there to show.
  "property_health_readings",
  // 0323 — the brains: one document per business and every past version. NOT RE-DERIVABLE: she wrote
  // them. Parents before children: brains before brain_revisions.
  "brains",
  "brain_revisions",
  // 0324 — Time-2-Read groups: which tiers are on (her setting) and every group found, with the page its
  // address came from, NeverBounce's word and its own trial code. NOT RE-DERIVABLE: the research is
  // not repeatable and a code is a live row in time-2-read's table. Parents first: tiers before groups.
  "t2r_group_tiers",
  "t2r_groups",
  "outreach_campaigns",
  "outreach_partner_orgs",
  // 0189 — things to raise with a standing counterpart. Losing these in a restore loses the half
  // that was never derivable: items said in passing that exist nowhere else, including the access
  // grant that unblocks reading LP replies. Everything else in the packet recomputes from records;
  // this does not.
  "meeting_agenda_items",
  // 0210 — the packets as she read them. NOT RE-DERIVABLE, and that is the whole reason they are
  // stored rather than recomputed: each one was assembled on her Mac from the outreach sheets, which
  // the Worker cannot see, so a rebuild would produce a thinner document than the one she took into
  // the meeting. What she read on the 9th has to still say the same thing on the 16th.
  "meeting_packets",
  // 0213 — the diary. NOT RE-DERIVABLE AND NOT BACKED BY ANYTHING: her forward schedule is not in
  // Google — three connected feeds hold 5,362 events between them and one dated today or later —
  // so what she typed exists here and nowhere else. Losing it loses her calendar.
  "diary_entries",
  // 0212 — what came back from LP outreach, by category. The counts are cheap to lose and the
  // HISTORY is not: "how many opt-outs since the raise started" is a question only a series can
  // answer, and the mail it was derived from is deleted from nowhere but also readable only from
  // her Mac. Holds no name and no address by construction.
  "lp_reply_digests",
  // 0193 — Monique's backlink prospects. The review status is the valuable part: a restore that lost
  // it would hand her back pages she had already rejected, which is how a working list becomes one
  // she stops trusting.
  "link_prospects",
  // 0194 — Kendra's tool suggestions. The status is the value: a restore that lost it would re-suggest
  // things she has already rejected, and paying for a tool twice is the failure this list prevents.
  "tool_suggestions",
  // 0365 — what every floor check measured, and the monthly reads. The drift line compares this week
  // with the best earlier week: a restore that lost the history would call a slide "no earlier week".
  "delivery_measures",
  "quality_reads",
  // 0370 — Boss OS's own clock: which slot of which GitHub job was started. A restore that lost it
  // would start every job of the last half hour a second time.
  "cloud_job_dispatches",
  // 0416 — which runner (the cloud or the Mac backup) took which due period of a duty. A restore that lost it
  // would let the other runner take a period that is still being worked.
  "duty_claims",
  // 0372 — the growth scoreboard's daily readings: the Director's evidence.
  "growth_readings",
  "growth_decisions",
  // 0377 — the AI answers loop: each week's answers, its read, and every miss's lane and fix count.
  // A restore that lost ai_misses would restart every miss at its first lane and fix it twice.
  "ai_answer_obs",
  "ai_answer_reads",
  "ai_misses",
  "ai_wrong_facts", // 0398: open wrong-fact fixes; a restore that lost them would forget a fix in flight
  // 0378 — Noelle's runs: a restore that lost them would let a slot already done run and post again.
  "noelle_runs",
  // 0379 — Noelle's measurement ledger: a restore that lost it would lose every lever's 30/60-day read.
  "noelle_actions",
  // 0426 — the action log of Simone and Noelle: what each tool call was, whether it was refused, and what it cost.
  "agent_actions",
  // 0395 — Noelle's bet log: a restore that lost it would lose every bet's verdict and lesson.
  "growth_bets",
  // 0387 — Noelle's reply drafts: a restore that lost them would forget which threads already have a draft
  // (one per thread, ever) and what is booked for Sunday's sitting.
  "reply_drafts",
  // 0401 — Simone's follow-through ledger: open asks and dated one-off reminders for the owner.
  "simone_asks",
  // 0443 — the stopped jobs Simone is working, and how each ended.
  "simone_matters",
  // 0444 — the follow-ups Simone booked: what runs when, and what the owner paused.
  "simone_schedule",
  // 0402 — Noelle's weekly plan items: owner stop/resume states and redirect notes (8-week retention).
  "noelle_plan_items",
  // 0202 — the register of owned work. THE MOST IMPORTANT ADDITION TO THIS LIST IN A WHILE: these
  // rows are the commitments she has personally handed people, and a restore that lost them would
  // silently drop every one of them — which is the precise thing the mechanism exists to make
  // impossible. `blocked_since` is not re-derivable either; losing it resets a two-week escalation
  // to a first-day one.
  "owned_deliverables",
  // 0216 — which alerts she has put aside, why, and until when. Losing these in a restore would
  // resurrect everything she deliberately snoozed, all at once, with no reasons attached — and the
  // reason is the whole value: it is what lets next week's alert say "you put this aside on the 9th
  // because X" instead of arriving as though it were new.
  "alert_dismissals",
  // 0201 — the publishing block Simone owns. The title states are the part no re-run reproduces:
  // "which of these seven are still stuck" is a fact about Amazon's records, and a restore that
  // lost it would send her back to checking ten books by hand. The determinations are the case's
  // whole history — how long support has been silent and how many nudges have gone unanswered —
  // and the chase ladder is unusable without them.
  "kdp_titles", "kdp_case_checks",
  // 0215 — everything Amazon sent and what Simone decided about it. The `update` rows are the
  // valuable half: "notate them" was her word, and the point of a notation is reading it back in
  // three months. The promo rows are cheap to lose and kept because a count is how she would ever
  // check the triage is working. `work_assignments` is here for the same reason `owned_deliverables`
  // is: a restore that lost them would silently drop work one employee handed another.
  "kdp_mail_log", "work_assignments",
  // 0228 — what was actually tried on each blocked title, and when each launchd job on her Mac last
  // did a duty's work.
  //
  // `kdp_publish_attempts` holds the one thing that is NOT re-derivable: AMAZON'S OWN WORDS for why
  // a title refused. The bookshelf shows the current state and says nothing about the four attempts
  // before it, and a paraphrase is how a server-side flag spent a week being described as an
  // account-information problem.
  //
  // `duty_runs` is the link between launchd and D1 — the thing whose absence let seven duties run
  // for days against a NULL last_run_at and produced a wrong report to her face. A restore that
  // lost it would recreate that exact confusion: every local job reading as never having run.
  "kdp_publish_attempts", "duty_runs", "duty_versions",
  // 0207 — the credential liveness register. It holds no credential and no secret, which is exactly
  // why it belongs in a backup: what is not re-derivable is the FIX STEPS on each row, written once
  // and read at the worst possible moment. A restore that lost them would leave an alert saying a
  // login is dead and unable to say what to do about it. `last_live_at` is the other irreplaceable
  // part — "this worked as recently as Tuesday" is what separates a password change from a
  // configuration that was never right.
  "credential_probes",
  // 0405 — the AI keys map's private half: each key's last 4 and what the quarterly check saw. Re-derivable only by
  // the next quarter's check, so a restore without it would leave the map blank for up to three months.
  "ai_key_checks",
  // 0408 — each seat's scored test sets (agents measured). Re-derivable only by re-running the scorer on her Mac.
  "agent_test_scores",
  // 0412 — her rewrite reasons: her own words correcting each agent, read by its next prompt. Not re-derivable: a
  // restore without them would have every agent repeat what she already corrected.
  "owner_rewrite_reasons",
  // 0208 — work put to her for a verdict, and the verdict. NOT RE-DERIVABLE IN EITHER DIRECTION:
  // nothing can reconstruct which covers were shown or what she said about them, and `resumed_at` is
  // the record that her yes actually restarted the work rather than only being filed. The asset rows
  // are pointers into R2 and are useless without their table — losing them would leave the bucket
  // holding seven images nothing can name.
  "judgement_calls", "judgement_assets",
  // 0200 — Imani's week of practice. It is not re-derivable: the run that produced it read the
  // literature and this week's sky, and next Sunday's run answers a different week. A restore that
  // lost these would lose every ritual and technique the practice has ever been given.
  "practice_week",
  // 0198 — the contributed half of the return-on-effort ledger. Everything else in that ledger
  // recomputes from D1 on read; these rows cannot. They come from her LP tracker and Search Console
  // via a job on her Mac, so a restore that lost them would lose every month of history that the
  // cloud has no way to re-derive, and the ledger's whole value is the comparison across months.
  "line_returns",
  // 0199 — the LP × buyer overlaps. Same reason: derived on her Mac from a sheet the Worker cannot
  // read, and carrying her review status, which is the part no re-run reproduces.
  "counterparty_crossmatches",
  // Consent, not content. The coaching conversation itself has no table here and must never get
  // one — its residency is LOCAL_ONLY and this design honours that by not having a row to classify.
  "coaching_consent",
  // 0178 — her Run of Show and the movement novelty history. A restore that lost the movement log
  // would silently reset the rotation, and the day after a restore would repeat the day before it.
  "run_of_show",
  "movement_log",
  // The new Today (31 Oct 2026): her saved gates, a day's ticks, that she engaged (never what she said),
  // and which practice emails went.
  "gate_templates", "gate_days", "today_ticks", "practice_engagement", "practice_nudges",
  // Today v4 (0321): dismissed morning items, the day's side business, the food rows' history (no
  // repeat inside 60 days survives a restore), and the local places a $0 lane wrote.
  "decide_dismissed", "morning_drop_taps", "side_business_days", "food_orders", "food_places",
  "trading_engines", "kill_switch_probes", "deployment_stages", "strategy_desks",
  "promotion_scorecards", "scale_rungs", "trading_sequence", "trading_nevers",
  "sovereignty_packages", "sovereignty_drills",
  "manifestations", "manifestation_evidence", "rituals", "ritual_runs",
  "dream_entries", "contributions", "ancestor_entries", "ancestral_hour_reminders",
  "astro_calendar", "astro_days",
  "trading_accounts", "trading_strategies", "trading_signals", "trading_orders",
  "trading_positions", "trading_fills", "trading_authority", "trading_incidents",
  "audit_log", "system_events", "cron_runs", "dead_letters",
  // Monique's outreach (0280). Suppression above all must survive a restore: a restored database
  // that forgot an unsubscribe would write to someone who asked us to stop.
  "outreach_settings", "outreach_domain_state", "outreach_slices", "outreach_candidates",
  "outreach_prospects", "outreach_suppression", "outreach_sends", "outreach_replies", "outreach_bounce_fixes", // boss fix E (0292)
  // 0424 — replies the model called uncertain: told once, so a rebuild must not forget them and tell her again.
  "outreach_unclear_replies",
  "referral_partners", "referral_conversions", "referral_payouts",
  // Camille's office Christmas outreach (0318): which companies were written to, and when, must
  // survive a restore, or a rebuilt database would write to them a second time.
  "pnp_outreach_prospects",
  // The model ledger (0389): the month's Claude API spend must survive a restore, or a rebuilt database
  // would forget the monthly cap was already reached and spend it a second time.
  "claude_api_ledger", "model_calls", "cloudflare_ai_usage", "cloudflare_month",
  // What each service costs is typed in by hand, so a rebuilt database could not read it back from anywhere.
  "service_costs",
  // The Agent Bridge (0448). Accepted work, its audit and the once-only keys must survive a rebuild.
  "agent_bridge_agents", "agent_bridge_settings", "agent_bridge_tokens", "agent_bridge_tasks", "agent_bridge_messages",
  "agent_bridge_idempotency", "agent_bridge_audit", "agent_bridge_usage", "agent_bridge_alerts", "agent_bridge_cards", "agent_bridge_history",
  "agent_bridge_runs",
  // Her passkeys and the open challenges (0451): snapshotted, never restored (NEVER_RESTORED).
  "agent_bridge_passkeys", "agent_bridge_taps",
  // The TikTok loader's ledger (0462): forgotten, it would let the same video be posted twice.
  "tiktok_loads",
  // What the TikTok watch judged and the platform warnings it holds (0463).
  "tiktok_watch", "tiktok_warnings",
] as const;

/** A restore never deletes or writes these: an old copy could bring back a passkey she retired, or a spent tap. */
const NEVER_RESTORED: ReadonlySet<string> = new Set(["agent_bridge_passkeys", "agent_bridge_taps"]);

const SNAPSHOT_VERSION = 2;

/**
 * Ceiling on a single restore transaction. Generous for a single-user system;
 * the point is to refuse loudly rather than silently split a restore into
 * pieces that could leave the database half-loaded.
 */
const MAX_RESTORE_STATEMENTS = 20_000;

/** The largest file a restore reads whole into the Worker (128 MB of memory, and the file is parsed). */
export const MAX_RESTORE_BYTES = 24_000_000;

/**
 * The document vault — and it is empty by design rather than by accident, which it now says.
 *
 * FOUND BY THE REACHABILITY SCAN, WHICH IS WHY THERE IS NOW A WRITER. `vault_entries` was read here
 * and written by nothing, anywhere, so this returned `[]` from the day the table was created — the
 * same shape as the Executive Intelligence Report: a reader with no writer renders an empty state
 * for ever, and an empty state is indistinguishable from "nothing here yet".
 *
 * `POST /vault/entries` below is the fix, and the response still carries a reason while the vault is
 * empty, because the difference between "nothing stored" and "nothing can be stored" is the whole
 * point and it costs one field to say.
 */
vault.get("/entries", async (c) => {
  const rows = await c.env.DB
    .prepare(
      `SELECT id, lane, key, kind, bytes, sha256, note, created_at FROM vault_entries
        ORDER BY created_at DESC LIMIT 100`,
    )
    .all();
  const entries = rows.results ?? [];
  return ok(c, {
    entries,
    total: entries.length,
    ...(entries.length === 0
      ? {
          reason:
            "No canon documents are stored yet. Run `npm run canon:sync` to put the documents in " +
            "docs/boss/ here with a sha256 each — which is what makes \"does the system still match " +
            "what I agreed to\" a diff rather than a memory exercise.",
        }
      : {}),
  });
});

/**
 * Store a canon document, hashed.
 *
 * WHY THIS EXISTS NOW. The reachability scan found `vault_entries` read by an endpoint and written
 * by nothing, so the document vault had returned `[]` since the day it was created. The honest
 * short-term fix was to say so in the response. This is the actual fix.
 *
 * WHAT IT IS FOR, and it is not filing. The contract this entire system implements — her A-Player
 * Mode document, the coaching manual, the sovereignty addendum — governs what every gate, floor and
 * verdict in here does. A sha256 of each is what makes "the system still matches what I agreed to"
 * a question anybody can answer in one command instead of by reading nineteen files.
 *
 * IDEMPOTENT ON CONTENT. Re-storing an unchanged document returns the existing row rather than
 * writing a second copy, so this can run on every deploy. A CHANGED document stores a new row and
 * keeps the old one: the point of a hash chain is that it shows the moment something changed, and
 * overwriting would destroy exactly the evidence worth having.
 */
vault.post("/entries", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const key = b?.key ? String(b.key).trim() : "";
  const content = typeof b?.content === "string" ? b.content : "";
  if (!key || !content) throw badRequest("A vault entry needs { key, content }", "kind defaults to canon_doc.");

  // `sha256Hex` already exists in lib/id and is what the rest of this file hashes with. Two hashing
  // implementations in one module is how two "same" documents end up with different digests.
  const bytes = new TextEncoder().encode(content);
  const sha256 = await sha256Hex(content);

  const existing = await c.env.DB
    .prepare(`SELECT id, sha256, created_at FROM vault_entries WHERE lane = ? AND key = ? ORDER BY created_at DESC LIMIT 1`)
    .bind("ops", key)
    .first<{ id: string; sha256: string; created_at: number }>();

  if (existing?.sha256 === sha256) {
    return ok(c, { id: existing.id, key, sha256, bytes: bytes.length, stored: false, reason: "Unchanged since it was last stored." });
  }

  const id = newId("vlt");
  const r2Key = `canon/${key}/${sha256}`;
  if (!c.env.VAULT) {
    /*
     * NO BUCKET IS A REFUSAL, NOT A HALF-STORE. Writing the row without the object would leave a
     * hash pointing at nothing — a record that says a document is preserved when it is not, which is
     * worse than an empty vault.
     */
    throw conflict("No R2 bucket is bound, so nothing can be preserved", "Bind VAULT before storing documents.");
  }
  await c.env.VAULT.put(r2Key, bytes);

  await c.env.DB
    .prepare(
      `INSERT INTO vault_entries (id, lane, key, kind, r2_key, sha256, bytes, note, created_at)
       VALUES (?, 'ops', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, key, b?.kind ? String(b.kind) : "canon_doc", r2Key, sha256, bytes.length,
          existing ? `Replaces ${existing.sha256.slice(0, 12)} stored ${new Date(existing.created_at).toISOString().slice(0, 10)}` : null,
          Date.now())
    .run();

  await audit(c.env.DB, {
    actor: "system", lane: "ops", entityType: "vault_entry", entityId: id,
    action: existing ? "canon_changed" : "canon_stored",
    detail: { key, sha256, bytes: bytes.length, previous: existing?.sha256 ?? null },
  });

  return ok(c, { id, key, sha256, bytes: bytes.length, stored: true, changed: Boolean(existing) }, 201);
});

vault.get("/snapshots", async (c) => {
  const rows = await c.env.DB.prepare(`SELECT * FROM vault_snapshots ORDER BY ts DESC LIMIT 50`).all();
  return ok(c, rows.results ?? []);
});

vault.get("/restores", async (c) => {
  const rows = await c.env.DB.prepare(`SELECT * FROM vault_restores ORDER BY ts DESC LIMIT 50`).all();
  return ok(c, rows.results ?? []);
});

/**
 * Which tables this runtime is allowed to snapshot.
 *
 * THE LEAK THIS CLOSES. `takeSnapshot` wrote every table in SNAPSHOT_TABLES to R2, and R2 is a
 * CLOUD bucket. All eighteen sovereign tables were in that list, so the continuity vault - running
 * on a cron, nightly, with nobody watching - copied every dream, decision, prediction, emotional
 * state, meeting capture and promoted memory into cloud storage. §3.3 says LOCAL_ONLY must "never
 * enter cloud snapshots". It was entering them on a schedule. Found by the Batch 9 hostile suite,
 * which planted a sentinel in three sovereign tables and read the snapshot back out of R2.
 *
 * The exclusion is DERIVED from data_policy, not a second hand-written list. Two lists that must
 * agree and have no link is how the first one gets updated alone.
 *
 * The private runtime sets BOSS_DOMAIN=private and snapshots everything, because that vault is on
 * the machine the data already lives on. Absent or unrecognised means cloud, so a misconfigured
 * runtime excludes rather than exports.
 */
async function snapshotTablesFor(env: Env): Promise<{ tables: string[]; excluded: string[] }> {
  if (env.BOSS_DOMAIN === "private") return { tables: [...SNAPSHOT_TABLES], excluded: [] };
  const rows = await env.DB
    .prepare(`SELECT entity FROM data_policy WHERE residency = 'LOCAL_ONLY'`)
    .all<{ entity: string }>();
  const sovereign = new Set((rows.results ?? []).map((r) => r.entity));
  return {
    tables: SNAPSHOT_TABLES.filter((t) => !sovereign.has(t)),
    excluded: SNAPSHOT_TABLES.filter((t) => sovereign.has(t)),
  };
}

/**
 * Full JSON export to R2 of every table this runtime may snapshot. This is the thing that makes
 * the system rebuildable: if the Worker vanishes, the vault still has the state.
 *
 * A CLOUD SNAPSHOT IS PARTIAL BY DESIGN, and says so in its own manifest. A restore that did not
 * know which tables were never in the file would look complete and be missing the whole private
 * half - so the excluded list travels inside the snapshot rather than in someone's memory.
 */
export interface SnapshotWritten {
  id: string;
  r2Key: string;
  bytes: number;
  sha256: string;
  counts: Record<string, number>;
}

export interface SnapshotSkipped {
  id: string;
  skipped: true;
  reason: "unchanged";
  matches: string;
  sha256: string;
}

/*
 * OVERLOADED SO THE DEFAULT CALLER KEEPS ITS OLD SHAPE. `skipIfUnchanged` is the only way to get
 * back something that might not have written an object, and a caller that does not ask for it
 * cannot be handed one - which is what keeps the drill, the manual button and the restore path
 * free of narrowing they have no reason to do.
 */
export async function takeSnapshot(env: Env, label: string): Promise<SnapshotWritten>;
export async function takeSnapshot(env: Env, label: string, opts: { now?: number; partBytes?: number }): Promise<SnapshotWritten>;
export async function takeSnapshot(
  env: Env,
  label: string,
  opts: { skipIfUnchanged: true; now?: number; partBytes?: number },
): Promise<SnapshotWritten | SnapshotSkipped>;
export async function takeSnapshot(
  env: Env,
  label: string,
  opts: { skipIfUnchanged?: boolean; now?: number; partBytes?: number } = {},
): Promise<SnapshotWritten | SnapshotSkipped> {
  const id = newId("snp");
  /*
   * THE RUN'S CLOCK, NOT THE WALL CLOCK, WHEN THE CALLER HAS ONE.
   *
   * `runScheduled(env, now)` takes an injected clock and decides the cadence against it — and this
   * function stamped `ts = Date.now()` regardless, so the row it wrote disagreed with the run that
   * wrote it. In production the two are the same instant and nothing shows. In any test that moves
   * the clock they are years apart, and the NEXT decision reads a `ts` from the future and answers
   * "not due" for ever: a simulated fortnight of daily runs took one snapshot and thirteen refusals,
   * and both the old suite and the new one read that as the cadence working.
   *
   * A cadence whose end-to-end behaviour cannot be exercised is a cadence nobody can prove, so the
   * clock is threaded through rather than re-read here. Absent, it is `Date.now()` as before.
   */
  const ts = opts.now ?? Date.now();
  await env.DB
    .prepare(`INSERT INTO vault_snapshots (id, ts, label, status) VALUES (?,?,?,'pending')`)
    .bind(id, ts, label)
    .run();

  let out: SnapshotStream | null = null;
  try {
    const { tables: allowed, excluded } = await snapshotTablesFor(env);
    const r2Key = `snapshots/${new Date(ts).toISOString()}-${id}.json`;

    /*
     * STREAMED, NEVER HELD WHOLE (4 Dec 2026). Every nightly copy from 6 Nov failed: `brain_revisions`
     * had grown to 69 MB, and this function read each table with one `SELECT *` and built the whole
     * export in memory. 6-17 Nov the Worker died holding it (rows left `pending`, the catch never
     * ran); from 18 Nov D1 refused the read outright ("D1 query result exceeded the maximum response
     * size limit of 50 MB"). Now each table is read in pages sized from its largest row, each page
     * is written out as it is read, and the bytes go to R2 in fixed parts. The file is byte for byte
     * the JSON the old code wrote, so every reader of a snapshot is unchanged.
     */
    const stream = new SnapshotStream(env.VAULT, r2Key, id, opts.partBytes ?? SNAPSHOT_PART_BYTES);
    out = stream;
    const substance = sha256Stream();
    const substanceWriter = substance.getWriter();
    const enc = new TextEncoder();
    const both = async (s: string, inSubstance: boolean) => {
      const b = enc.encode(s);
      await stream.write(b);
      if (inSubstance) await substanceWriter.write(b);
    };

    const header = JSON.stringify({
      snapshot_version: SNAPSHOT_VERSION,
      version: env.BOSS_OS_VERSION,
      ts,
      domain: env.BOSS_DOMAIN === "private" ? "private" : "cloud",
      // Named, so a restore knows what was never here rather than inferring completeness.
      excluded_local_only: excluded,
    });
    await stream.write(enc.encode(`${header.slice(0, -1)},"tables":{`));
    await substanceWriter.write(enc.encode("{"));

    const shapes = await tableShapes(env.DB, allowed);
    const counts: Record<string, number> = {};
    let firstTable = true;
    let firstSubstance = true;
    for (const table of allowed) {
      const inSubstance = !CHURN_TABLES.has(table);
      await stream.write(enc.encode(`${firstTable ? "" : ","}${JSON.stringify(table)}:[`));
      if (inSubstance) await substanceWriter.write(enc.encode(`${firstSubstance ? "" : ","}${JSON.stringify(table)}:[`));
      firstTable = false;
      if (inSubstance) firstSubstance = false;
      let n = 0;
      for await (const page of readTablePages(env.DB, table, shapes.get(table))) {
        let chunk = "";
        for (const r of page) chunk += `${n++ === 0 ? "" : ","}${JSON.stringify(r)}`;
        await both(chunk, inSubstance);
      }
      await both("]", inSubstance);
      counts[table] = n;
    }
    await stream.write(enc.encode("}}"));
    await substanceWriter.write(enc.encode("}"));
    await substanceWriter.close();
    const substanceSha = hex(await substance.digest);

    /*
     * HAS ANYTHING ACTUALLY CHANGED?
     *
     * Hashed over the tables MINUS the diagnostic spine, and minus the timestamp. Include either
     * and the answer is yes forever - `cron_runs` gains a row for the very run asking the
     * question, which is how a snapshot every fifteen minutes justified itself for a day. See
     * cron/cadence.ts CHURN_TABLES for why `audit_log` is deliberately not in that exemption.
     *
     * Compared against the last COMPLETE snapshot's substance, so a run that skipped and a run
     * that failed cannot be mistaken for a baseline. The bytes hashed are the same JSON the old
     * in-memory `JSON.stringify(substance)` produced, so yesterday's hash still compares.
     */
    if (opts.skipIfUnchanged) {
      const previous = await env.DB
        .prepare(
          `SELECT id, substance_sha FROM vault_snapshots
            WHERE status = 'complete' AND substance_sha IS NOT NULL
            ORDER BY ts DESC LIMIT 1`,
        )
        .first<{ id: string; substance_sha: string }>();

      if (previous?.substance_sha === substanceSha) {
        await stream.abort();
        await env.DB
          .prepare(`UPDATE vault_snapshots SET status = 'skipped', substance_sha = ? WHERE id = ?`)
          .bind(substanceSha, id)
          .run();
        await logEvent(env.DB, {
          level: "info", scope: "vault", event: "snapshot_skipped_unchanged", entityId: id,
          detail: { matches: previous.id, substance_sha: substanceSha },
        });
        return { id, skipped: true, reason: "unchanged", matches: previous.id, sha256: substanceSha } satisfies SnapshotSkipped;
      }
    }

    const { bytes, sha } = await stream.finish();
    out = null;

    /*
     * RULE 0: A COPY IS COMPLETE ONLY WHEN THE BUCKET HOLDS IT, AT ITS FULL SIZE. Read back from R2,
     * not from what this function believes it sent: a 0-byte or short object is a failure, named.
     */
    const stored = await env.VAULT.head(r2Key);
    if (!stored || stored.size !== bytes || bytes < SNAPSHOT_MIN_BYTES) {
      await env.VAULT.delete(r2Key).catch(() => undefined); // ours, just written, and not a copy
      throw new Error(`NAMED STOP [SNAPSHOT_SHORT] the vault holds ${stored ? stored.size : "no"} bytes for ${r2Key}; ${bytes} were written (the floor is ${SNAPSHOT_MIN_BYTES})`);
    }

    await env.DB
      .prepare(
        `UPDATE vault_snapshots SET r2_key = ?, bytes = ?, sha256 = ?, table_counts = ?, substance_sha = ?, status = 'complete' WHERE id = ?`,
      )
      .bind(r2Key, bytes, sha, JSON.stringify(counts), substanceSha, id)
      .run();

    await logEvent(env.DB, {
      level: "info", scope: "vault", event: "snapshot_complete", entityId: id,
      detail: { bytes, tables: allowed.length },
    });

    return { id, r2Key, bytes, sha256: sha, counts };
  } catch (err) {
    await out?.abort();
    await env.DB
      .prepare(`UPDATE vault_snapshots SET status = 'failed' WHERE id = ?`).bind(id).run();
    await logEvent(env.DB, {
      level: "error", scope: "vault", event: "snapshot_failed", entityId: id,
      detail: { message: err instanceof Error ? err.message : String(err) },
    });
    throw err;
  }
}

/** R2 multipart: every part but the last must be the same size, and at least 5 MiB. */
export const SNAPSHOT_PART_BYTES = 8 * 1024 * 1024;
/** The most one D1 read is planned to return. D1 refuses anything over 50 MB; a Worker has 128 MB. */
export const SNAPSHOT_PAGE_BYTES = 4 * 1024 * 1024;
const SNAPSHOT_PAGE_MAX_ROWS = 2000;

/** `crypto.DigestStream` is Workers-only: a SHA-256 fed in pieces, so the file is never whole in memory. */
const sha256Stream = () => new (crypto as unknown as { DigestStream: typeof DigestStream }).DigestStream("SHA-256");
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

interface TableShape { rowid: boolean; maxRowBytes: number }

/**
 * Each table's largest row, in bytes of stored text, and whether it has a rowid to page on.
 * Batched: one query for every column, then ~25 tables per query, so the whole plan costs about a
 * dozen D1 reads however many tables there are (a Worker invocation may make 1,000).
 */
async function tableShapes(db: D1Database, tables: string[]): Promise<Map<string, TableShape>> {
  const { results: cols } = await db
    .prepare(
      `SELECT m.name AS t, p.name AS c, m.sql AS ddl
         FROM sqlite_master m, pragma_table_info(m.name) p
        WHERE m.type = 'table' AND m.name IN (SELECT value FROM json_each(?))`,
    )
    // Only the tables being copied: D1 refuses to describe its own internal tables (`_cf_KV`).
    .bind(JSON.stringify(tables))
    .all<{ t: string; c: string; ddl: string | null }>();
  const byTable = new Map<string, { cols: string[]; rowid: boolean }>();
  for (const r of cols ?? []) {
    const e = byTable.get(r.t) ?? { cols: [], rowid: !/WITHOUT\s+ROWID/i.test(r.ddl ?? "") };
    e.cols.push(r.c);
    byTable.set(r.t, e);
  }
  const shapes = new Map<string, TableShape>();
  const known = tables.filter((t) => byTable.has(t));
  for (let i = 0; i < known.length; i += 25) {
    const batch = known.slice(i, i + 25);
    const terms = batch.map((t, j) => {
      // One flat call, never a chain of "+": SQLite refuses an expression more than 100 deep, and a
      // wide table is wider than that. Its length is close to the row's length in the file.
      const size = `length(json_array(${byTable.get(t)!.cols.map((c) => `CAST(${ident(c)} AS TEXT)`).join(",")}))`;
      return `(SELECT COALESCE(MAX(${size}),0) FROM ${ident(t)}) AS m${j}`;
    });
    const row = await db.prepare(`SELECT ${terms.join(", ")}`).first<Record<string, number>>();
    batch.forEach((t, j) => shapes.set(t, { rowid: byTable.get(t)!.rowid, maxRowBytes: Number(row?.[`m${j}`] ?? 0) }));
  }
  return shapes;
}

/** Rows per read for a table whose largest row is `maxRowBytes`: JSON can double text, so half the budget. */
export function snapshotPageRows(maxRowBytes: number, pageBytes = SNAPSHOT_PAGE_BYTES): number {
  return Math.max(1, Math.min(SNAPSHOT_PAGE_MAX_ROWS, Math.floor(pageBytes / (2 * maxRowBytes + 256))));
}

/**
 * One table, page by page, in rowid order (keyset, so a row written mid-copy is never read twice).
 * A table with no shape (not in the schema) is read the old way and fails the same way: a missing
 * table is a broken copy, never a silently empty one.
 */
async function* readTablePages(db: D1Database, table: string, shape: TableShape | undefined): AsyncGenerator<Record<string, unknown>[]> {
  const limit = snapshotPageRows(shape?.maxRowBytes ?? 0);
  if (!shape?.rowid) {
    for (let offset = 0; ; offset += limit) {
      const { results } = await db.prepare(`SELECT * FROM ${ident(table)} LIMIT ? OFFSET ?`).bind(limit, offset).all<Record<string, unknown>>();
      const rows = results ?? [];
      if (rows.length) yield rows;
      if (rows.length < limit) return;
    }
  }
  let after: number | null = null;
  for (;;) {
    const { results }: D1Result<Record<string, unknown>> = await (after === null
      ? db.prepare(`SELECT rowid AS __snapshot_rowid, * FROM ${ident(table)} ORDER BY rowid LIMIT ?`).bind(limit)
      : db.prepare(`SELECT rowid AS __snapshot_rowid, * FROM ${ident(table)} WHERE rowid > ? ORDER BY rowid LIMIT ?`).bind(after, limit)
    ).all<Record<string, unknown>>();
    const rows: Record<string, unknown>[] = results ?? [];
    if (!rows.length) return;
    after = Number(rows[rows.length - 1]!.__snapshot_rowid);
    for (const r of rows) delete r.__snapshot_rowid;
    yield rows;
    if (rows.length < limit) return;
  }
}

/**
 * The snapshot file on its way to R2: bytes in, fixed-size multipart parts out, hashed as they pass.
 * A file smaller than one part goes up with one `put` (no multipart upload is ever opened for it).
 */
class SnapshotStream {
  private buf: Uint8Array;
  private fill = 0;
  private total = 0;
  private parts: R2UploadedPart[] = [];
  private upload: R2MultipartUpload | null = null;
  private hash = sha256Stream();
  private hashWriter = this.hash.getWriter();

  constructor(private bucket: R2Bucket, private key: string, private snapshotId: string, private partBytes: number) {
    this.buf = new Uint8Array(partBytes);
  }

  async write(bytes: Uint8Array): Promise<void> {
    await this.hashWriter.write(bytes);
    let off = 0;
    while (off < bytes.length) {
      const n = Math.min(this.partBytes - this.fill, bytes.length - off);
      this.buf.set(bytes.subarray(off, off + n), this.fill);
      this.fill += n;
      off += n;
      this.total += n;
      if (this.fill === this.partBytes) await this.flushPart();
    }
  }

  private async flushPart(): Promise<void> {
    this.upload ??= await this.bucket.createMultipartUpload(this.key, {
      httpMetadata: { contentType: "application/json" },
      customMetadata: { snapshotId: this.snapshotId },
    });
    this.parts.push(await this.upload.uploadPart(this.parts.length + 1, this.buf.slice(0, this.fill)));
    this.fill = 0;
  }

  async finish(): Promise<{ bytes: number; sha: string }> {
    await this.hashWriter.close();
    const sha = hex(await this.hash.digest);
    if (!this.upload) {
      await this.bucket.put(this.key, this.buf.slice(0, this.fill), {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { sha256: sha, snapshotId: this.snapshotId },
      });
    } else {
      if (this.fill) await this.flushPart();
      await this.upload.complete(this.parts);
    }
    return { bytes: this.total, sha };
  }

  /** Nothing is kept: an open multipart upload is aborted so no half file is left in the bucket. */
  async abort(): Promise<void> {
    await this.hashWriter.close().catch(() => undefined);
    if (this.upload) await this.upload.abort().catch(() => undefined);
    this.upload = null;
  }
}

/**
 * Retention. Keeps the newest `SNAPSHOT_KEEP` complete snapshots and deletes the rest from R2.
 *
 * WHY THIS EXISTS AT ALL. Nothing ever deleted a snapshot - not in R2, not in `vault_snapshots`.
 * Paired with a maintenance run that fired 96 times a day, production reached 62 snapshots and
 * 30.4 MB inside fifteen hours, each one larger than the last. The cadence fix stops the flood;
 * this stops the puddle from being permanent.
 *
 * THE ROW SURVIVES ITS OBJECT. A pruned snapshot keeps its id, timestamp, hash and table counts
 * and loses only the bytes, so the vault's history stays readable and a restore attempt against a
 * pruned snapshot fails with "pruned" rather than a missing-key error that reads like corruption.
 *
 * NEVER PRUNES THE NEWEST, whatever the arithmetic says. A retention bug that empties the vault
 * is strictly worse than one that keeps too much, so the floor is defended explicitly rather than
 * left to follow from the ordering.
 */
/**
 * The rows a prune with this `keep` would remove, and the floor it would honour.
 *
 * SHARED WITH `pruneSnapshots` RATHER THAN RE-DERIVED, and that is the point of extracting it. The
 * Vault screen now shows the reader what a prune will do before doing it, and a preview computed by
 * a second query with its own ORDER BY and its own OFFSET arithmetic is a preview that is free to
 * disagree with the deletion it describes. A destructive confirmation that describes different rows
 * from the ones it removes is worse than no confirmation at all — it manufactures consent for
 * something else. One selection, two callers.
 */
async function staleSnapshots(env: Env, keep: number) {
  const floor = Math.max(1, keep);
  const stale = await env.DB
    .prepare(
      `SELECT id, ts, label, bytes, sha256, r2_key FROM vault_snapshots
        WHERE status = 'complete' AND r2_key IS NOT NULL
        ORDER BY ts DESC
        LIMIT -1 OFFSET ?`,
    )
    .bind(floor)
    .all<{ id: string; ts: number; label: string; bytes: number; sha256: string | null; r2_key: string }>();
  return { floor, rows: stale.results ?? [] };
}

/**
 * What a prune WOULD do. Reads only.
 *
 * WHY THE SCREEN NEEDS THIS AT ALL. `pruneSnapshots` existed and nothing in the UI called it, so
 * the owner's "be able to clear old ones for space" had no control — and the obvious control, a
 * button beside the restore buttons, is the wrong answer. Deleting backups is destructive and
 * irreversible, so the screen must be able to say how many, which ones, how many bytes come back,
 * and what survives, BEFORE anything is deleted.
 */
export async function prunePreview(env: Env, keep = SNAPSHOT_KEEP) {
  const { floor, rows } = await staleSnapshots(env, keep);

  const complete = await env.DB
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes, MAX(ts) AS newest, MIN(ts) AS oldest
         FROM vault_snapshots WHERE status = 'complete' AND r2_key IS NOT NULL`,
    )
    .first<{ n: number; bytes: number; newest: number | null; oldest: number | null }>();

  const removing = rows.length;
  const bytes = rows.reduce((sum, r) => sum + (r.bytes ?? 0), 0);
  const keptRows = (complete?.n ?? 0) - removing;

  return {
    keep: floor,
    removing,
    bytes_reclaimed: bytes,
    keeping: keptRows,
    /*
     * NAMED, NOT JUST COUNTED. "56 snapshots will be removed" is a number; "the oldest 56, back to
     * 6 Sep, and your newest copy from tonight is kept" is a sentence someone can actually check
     * before agreeing to it.
     */
    oldest_removed_ts: removing ? rows[rows.length - 1]!.ts : null,
    newest_removed_ts: removing ? rows[0]!.ts : null,
    newest_kept_ts: complete?.newest ?? null,
    oldest_kept_ts: removing ? rows[0]!.ts + 1 : complete?.oldest ?? null,
    total_complete: complete?.n ?? 0,
    total_bytes: complete?.bytes ?? 0,
    ids: rows.map((r) => r.id),
  };
}

export async function pruneSnapshots(env: Env, keep = SNAPSHOT_KEEP) {
  const { floor, rows: stale } = await staleSnapshots(env, keep);
  // A prune that stopped between its delete and its record left rows `pruning`: finished here.
  const unfinished = await env.DB
    .prepare(`SELECT id, ts, label, bytes, sha256, r2_key FROM vault_snapshots WHERE status = 'pruning' AND r2_key IS NOT NULL`)
    .all<{ id: string; ts: number; label: string; bytes: number; sha256: string | null; r2_key: string }>();
  const rows = [...stale, ...(unfinished.results ?? [])];
  let deleted = 0;
  // Counted from the rows actually removed, so "bytes reclaimed" is a measurement and never an
  // estimate carried over from the preview — a failed delete reclaims nothing and must say so.
  let reclaimed = 0;
  const failures: { id: string; error: string }[] = [];

  for (const rowToPrune of rows) {
    /*
     * THE RECORD MOVES BEFORE THE FILE GOES. Deleting the object first meant a database failure in
     * between left a `complete` row whose file was gone, offered as a restore that 404s. Now the row
     * is marked `pruning` (key kept) first: a failure before the delete leaves it `complete` with its
     * file, and a failure after leaves it `pruning`, which no restore offers and the next prune
     * finishes (staleSnapshots picks it up again; deleting a missing object is a no-op).
     */
    let marked = false;
    let gone = false;
    try {
      await env.DB
        .prepare(`UPDATE vault_snapshots SET status = 'pruning' WHERE id = ? AND status IN ('complete','pruning')`)
        .bind(rowToPrune.id)
        .run();
      marked = true;
      await env.VAULT.delete(rowToPrune.r2_key);
      gone = true;
      await env.DB
        .prepare(
          `UPDATE vault_snapshots SET status = 'pruned', pruned_at = ?, r2_key = NULL, bytes = 0 WHERE id = ?`,
        )
        .bind(Date.now(), rowToPrune.id)
        .run();
      deleted += 1;
      reclaimed += rowToPrune.bytes ?? 0;
    } catch (err) {
      failures.push({ id: rowToPrune.id, error: err instanceof Error ? err.message : String(err) });
      // The bucket refused the delete: the file is still there, so the snapshot is still whole. Once
      // the file is gone the row stays `pruning`, never `complete` again.
      if (marked && !gone) {
        await env.DB.prepare(`UPDATE vault_snapshots SET status = 'complete' WHERE id = ? AND status = 'pruning' AND r2_key IS NOT NULL`)
          .bind(rowToPrune.id).run().catch(() => {});
      }
    }
  }

  if (deleted || failures.length) {
    await logEvent(env.DB, {
      level: failures.length ? "warn" : "info", scope: "vault", event: "snapshots_pruned",
      detail: { kept: floor, deleted, failures },
    });
  }
  return { kept: floor, deleted, bytes_reclaimed: reclaimed, failures };
}

/** What a prune would do, so the screen can say it before she agrees to it. Reads only. */
vault.get("/prune-preview", async (c) => {
  const asked = Number(c.req.query("keep"));
  return ok(c, await prunePreview(c.env, Number.isFinite(asked) ? asked : SNAPSHOT_KEEP));
});

vault.post("/prune", async (c) => {
  const body = await c.req.json<{ keep?: number }>().catch(() => ({ keep: undefined }));
  const result = await pruneSnapshots(c.env, body.keep ?? SNAPSHOT_KEEP);
  await audit(c.env.DB, {
    actor: "boss", lane: "ops", entityType: "snapshot", entityId: "retention",
    action: "pruned", detail: result,
  });
  return ok(c, result);
});

vault.post("/snapshots", async (c) => {
  const body = await c.req.json<{ label?: string }>().catch(() => ({ label: undefined }));
  const result = await takeSnapshot(c.env, body.label ?? "manual");
  await audit(c.env.DB, { actor: "boss", lane: "ops", entityType: "snapshot", entityId: result.id, action: "created" });
  return ok(c, result, 201);
});

vault.get("/snapshots/:id/download", async (c) => {
  const row = await c.env.DB
    .prepare(`SELECT r2_key FROM vault_snapshots WHERE id = ? AND status = 'complete'`)
    .bind(c.req.param("id")).first<{ r2_key: string }>();
  if (!row?.r2_key) throw notFound("No completed snapshot with that id");
  const obj = await c.env.VAULT.get(row.r2_key);
  if (!obj) throw notFound("The snapshot record exists but its file is missing from the vault bucket");
  return new Response(obj.body, {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="${row.r2_key.split("/").pop()}"`,
    },
  });
});

/**
 * Re-reads the object from R2 and re-hashes it. A snapshot nobody verified is a hope.
 *
 * STREAMED, NEVER HELD WHOLE (4 Dec 2026). The nightly copy is written in parts because the
 * database outgrew one read (#685); this route then read the same ~140 MB file back with
 * `obj.text()` and `JSON.parse`, which a 128 MB Worker cannot hold. It now hashes and scans the
 * file as it streams (`scanSnapshotStream`) and checks every table's rows against the counts
 * recorded when the copy was taken.
 */
vault.get("/snapshots/:id/verify", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB
    .prepare(`SELECT id, r2_key, sha256, bytes, table_counts FROM vault_snapshots WHERE id = ?`)
    .bind(id).first<{ id: string; r2_key: string | null; sha256: string | null; bytes: number; table_counts: string | null }>();
  if (!row) throw notFound("No snapshot with that id");
  if (!row.r2_key) throw conflict("That snapshot never finished writing");

  const obj = await c.env.VAULT.get(row.r2_key);
  if (!obj) {
    return ok(c, { id, ok: false, reason: "The snapshot file is missing from the vault bucket" });
  }
  const scan = await scanSnapshotStream(obj.body);
  const countProblems = scan.ok ? recordedCountProblems(row.table_counts, scan.tables) : [];
  const parseOk = scan.ok && countProblems.length === 0;

  return ok(c, {
    id,
    ok: scan.sha256 === row.sha256 && parseOk,
    declared_sha256: row.sha256,
    computed_sha256: scan.sha256,
    sha_match: scan.sha256 === row.sha256,
    // `checked: "structure"`: the scan proves the snapshot's shape (balanced, matching brackets, every
    // table a list of objects, the counts recorded), not every value inside a row (engfix #715).
    parse: parseOk
      ? { ok: true, checked: "structure", tables: Object.keys(scan.tables).length, rows: scan.totalRows }
      : { ok: false, checked: "structure", reason: scan.reason ?? countProblems.slice(0, 3).join("; ") },
    bytes: scan.bytes,
  });
});

/** Tables whose rows in the file differ from the counts recorded when the copy was written. */
function recordedCountProblems(recordedJson: string | null, found: Record<string, number>): string[] {
  if (!recordedJson) return [];
  let recorded: Record<string, number>;
  try { recorded = JSON.parse(recordedJson); } catch { return ["The counts recorded with this snapshot are unreadable"]; }
  const problems: string[] = [];
  for (const [t, n] of Object.entries(recorded)) {
    if (!(t in found)) problems.push(`Table ${t} was recorded but is not in the file`);
    else if (found[t] !== Number(n)) problems.push(`Table ${t} holds ${found[t]} rows; ${n} were recorded`);
  }
  return problems;
}

export interface SnapshotScan {
  ok: boolean;
  reason?: string;
  sha256: string;
  bytes: number;
  ts: number | null;
  /** Rows per table, in file order. */
  tables: Record<string, number>;
  totalRows: number;
  excludedLocalOnly: string[];
}

/**
 * Hashes a snapshot file and reads its shape in one pass, holding one row at a time: the
 * top-level `ts`, `excluded_local_only`, and each table under `tables` with its row count. The
 * same answers `parseSnapshot` gives, in bounded memory, for a file of any size.
 *
 * The JSON is read by a maintained streaming parser (@streamparser/json, MIT), never by hand
 * (engfix #715). It hands over each row under `tables.<name>` as it closes; the row is counted
 * and dropped from its table at once, so the parser never holds more than one row plus the small
 * top level, which it hands over whole at the end. Anything the parser refuses (unbalanced or
 * mismatched brackets, an unterminated string, text after the end) is a failed scan with its
 * reason; so is a table that is not a list or a row that is not an object.
 */
export async function scanSnapshotStream(body: ReadableStream<Uint8Array>): Promise<SnapshotScan> {
  const digest = sha256Stream();
  const digestWriter = digest.getWriter();
  const rowCounts = new Map<string, number>();
  let totalRows = 0;
  let root: unknown;
  let bytes = 0;
  let reason: string | undefined;
  const fail = (why: string) => { reason ??= why; };

  // `$` is the whole document, handed over once at its end; `$.tables.*.*` is each row.
  const parser = new JSONParser({ paths: ["$", "$.tables.*.*"], keepStack: true });
  parser.onValue = ({ value, parent, stack }) => {
    if (stack.length === 0) { root = value; return; }
    const table = String(stack[2]?.key);
    if (!Array.isArray(parent)) { fail(`Table ${table} is not an array of rows`); return; }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      fail(`Table ${table} holds a row that is not an object`);
      return;
    }
    // Drop the row the parser just added (always the table's last item): one row held at a time.
    // A table still holding anything after that means rows are piling up: stop, named, before
    // the Worker runs out of memory on the real ~134 MB copy.
    parent.length -= 1;
    if (parent.length !== 0) { fail(`Table ${table}: the reader kept earlier rows in memory, so the read was stopped`); return; }
    rowCounts.set(table, (rowCounts.get(table) ?? 0) + 1);
    totalRows++;
  };
  parser.onError = (err) => fail(`The file is not valid JSON: ${err.message}`);

  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    await digestWriter.write(value);
    bytes += value.length;
    if (reason) continue; // keep hashing; the shape is already judged
    parser.write(value); // after the end the parser allows whitespace and refuses anything else
  }
  await digestWriter.close();
  const sha256 = hex(await digest.digest);
  if (!reason && !parser.isEnded) parser.end(); // an unfinished document fails here, through onError
  if (!reason && !parser.isEnded) fail("The file is not valid JSON: it ends early");

  const doc = root as Record<string, unknown> | undefined;
  if (!reason && (typeof doc !== "object" || doc === null || Array.isArray(doc))) fail("The file is a list or a bare value, so it is not a Boss OS snapshot");
  const tablesObj = doc?.tables;
  if (!reason && (typeof tablesObj !== "object" || tablesObj === null || Array.isArray(tablesObj))) {
    fail("The file has no `tables` object, so it is not a Boss OS snapshot");
  }
  const tables: Record<string, number> = {};
  if (!reason) {
    // Rows were dropped as they were counted, so each table here is an empty list, in file order.
    for (const [t, v] of Object.entries(tablesObj as Record<string, unknown>)) {
      if (!Array.isArray(v)) { fail(`Table ${t} is not an array of rows`); break; }
      tables[t] = rowCounts.get(t) ?? 0;
    }
  }
  const excluded = Array.isArray(doc?.excluded_local_only) ? doc.excluded_local_only.map(String) : [];
  const ts = typeof doc?.ts === "number" && Number.isFinite(doc.ts) ? doc.ts : null;
  return reason
    ? { ok: false, reason, sha256, bytes, ts: null, tables: {}, totalRows: 0, excludedLocalOnly: [] }
    : { ok: true, sha256, bytes, ts, tables, totalRows, excludedLocalOnly: excluded };
}

interface ParsedSnapshot {
  ok: boolean;
  reason?: string;
  ts?: number;
  tables: Record<string, any[]>;
  totalRows: number;
  /** Tables the writing runtime deliberately left out. Absent on snapshots taken before §3.3. */
  excludedLocalOnly?: string[];
}

function parseSnapshot(text: string): ParsedSnapshot {
  let doc: any;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The file is not valid JSON", tables: {}, totalRows: 0 };
  }
  if (!doc || typeof doc !== "object" || !doc.tables || typeof doc.tables !== "object") {
    return { ok: false, reason: "The file has no `tables` object, so it is not a Boss OS snapshot", tables: {}, totalRows: 0 };
  }
  let totalRows = 0;
  for (const [name, rows] of Object.entries(doc.tables)) {
    if (!Array.isArray(rows)) {
      return { ok: false, reason: `Table ${name} is not an array of rows`, tables: {}, totalRows: 0 };
    }
    totalRows += rows.length;
  }
  return {
    ok: true,
    ts: doc.ts,
    tables: doc.tables as Record<string, any[]>,
    totalRows,
    excludedLocalOnly: Array.isArray(doc.excluded_local_only) ? doc.excluded_local_only : [],
  };
}

/** Columns that actually exist, so a snapshot from an older schema still loads. */
async function tableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return new Set((info.results ?? []).map((r) => r.name));
}

/**
 * Restore.
 *
 * Three modes, deliberately separate:
 *   verify  — hash, parse, and count. Writes nothing. Always safe.
 *   merge   — insert rows that are not already present. Existing rows win.
 *   replace — wipe the covered tables and load the snapshot verbatim.
 *
 * `replace` destroys current state, so it demands an explicit confirmation
 * string. Everything is recorded in `vault_restores` either way.
 */
vault.post("/restore", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  if (!body) throw badRequest("Restore needs a body", "Send { snapshot_id | payload, mode }.");

  const mode = body.mode ?? "verify";
  if (!["verify", "merge", "replace"].includes(mode)) {
    throw badRequest("Mode must be verify, merge, or replace");
  }
  if (mode === "replace" && body.confirm !== "REPLACE") {
    throw conflict(
      "Replace wipes current state before loading",
      'Send { "confirm": "REPLACE" } once you have a fresh snapshot of what you are about to overwrite.',
    );
  }

  let text: string;
  let source: string;
  let declaredSha: string | null = null;

  if (body.snapshot_id) {
    const row = await c.env.DB
      .prepare(`SELECT r2_key, sha256 FROM vault_snapshots WHERE id = ? AND status = 'complete'`)
      .bind(body.snapshot_id).first<{ r2_key: string; sha256: string | null }>();
    if (!row?.r2_key) throw notFound("No completed snapshot with that id");
    /*
     * ASKED BEFORE IT IS READ. A restore runs in one transaction and must hold the whole file to
     * build it; the nightly copy is now far bigger than a Worker can hold (~140 MB, 4 Dec 2026), and
     * reading it would kill the Worker mid-request with nothing said. Over the ceiling it is refused
     * by name. No restore of a copy that size into production exists yet (docs/RECOVERY.md section 4).
     */
    const head = await c.env.VAULT.head(row.r2_key);
    if (!head) throw notFound("The snapshot record exists but its file is missing from the vault bucket");
    if (head.size > MAX_RESTORE_BYTES) {
      throw new AppError(
        413,
        `This snapshot is ${(head.size / 1e6).toFixed(1)} MB, over the ${MAX_RESTORE_BYTES / 1e6} MB a restore inside Boss OS can hold`,
        "Nothing was written. There is no restore of a nightly copy this size into production yet: vault-drill.mjs only proves it loads into a scratch database. The fallback is D1 Time Travel (wrangler d1 time-travel), untested (docs/RECOVERY.md, section 6, Not yet proven).",
      );
    }
    const obj = await c.env.VAULT.get(row.r2_key);
    if (!obj) throw notFound("The snapshot record exists but its file is missing from the vault bucket");
    text = await obj.text();
    source = row.r2_key;
    declaredSha = row.sha256;
  } else if (typeof body.payload === "string") {
    text = body.payload;
    source = "upload";
    declaredSha = body.sha256 ?? null;
  } else {
    throw badRequest("Restore needs a source", "Send either snapshot_id or payload as a JSON string.");
  }

  const restoreId = newId("rst");
  const computed = await sha256Hex(text);
  const parsed = parseSnapshot(text);

  const fail = async (reason: string): Promise<never> => {
    await c.env.DB
      .prepare(
        `INSERT INTO vault_restores (id, ts, source, mode, declared_sha, computed_sha, status, error)
         VALUES (?,?,?,?,?,?,'failed',?)`,
      )
      .bind(restoreId, Date.now(), source, mode, declaredSha, computed, reason)
      .run();
    await logEvent(c.env.DB, {
      level: "error", scope: "vault", event: "restore_failed", entityId: restoreId, detail: { reason, mode },
    });
    throw new AppError(422, reason, "Nothing was written. Fix the source file and try again.");
  };

  if (declaredSha && declaredSha !== computed) {
    await fail(`Integrity check failed: the file hashes to ${computed.slice(0, 12)}… but ${declaredSha.slice(0, 12)}… was expected`);
  }
  if (!parsed.ok) await fail(parsed.reason ?? "The snapshot could not be parsed");
  // A replace that carries no rows at all could only wipe the tables it names. No real snapshot
  // is empty (the lanes alone are seeded), so this is a truncated or hand-made file, never a backup.
  if (mode === "replace" && parsed.totalRows === 0) {
    await fail("This snapshot holds no rows, so a replace would only wipe the tables it names");
  }

  const counts: Record<string, number> = {};
  for (const [name, rows] of Object.entries(parsed.tables)) counts[name] = rows.length;

  if (mode === "verify") {
    await c.env.DB
      .prepare(
        `INSERT INTO vault_restores (id, ts, source, mode, declared_sha, computed_sha, snapshot_ts, table_counts, status)
         VALUES (?,?,?,?,?,?,?,?,'verified')`,
      )
      .bind(restoreId, Date.now(), source, mode, declaredSha, computed, parsed.ts ?? null, JSON.stringify(counts))
      .run();
    return ok(c, {
      id: restoreId, status: "verified", sha256: computed, snapshot_ts: parsed.ts ?? null,
      tables: counts, total_rows: parsed.totalRows,
      note: "Nothing was written. This confirms the snapshot is intact and loadable.",
    });
  }

  // ─── Write path ────────────────────────────────────────────────────────────
  //
  // One batch, one transaction, foreign keys deferred to the commit.
  //
  // The schema contains a genuine cycle — an employee points at the proposal
  // that created it, and that proposal points back at the employee — so no
  // insert order can satisfy foreign keys row by row. Deferring the check to
  // commit is the only correct answer, and it has the bonus that a restore
  // either lands completely or not at all. A half-applied restore would be
  // worse than no restore.
  await dropBridgeCards(c.env.DB, parsed.tables);
  const applied: Record<string, number> = {};
  const statements: D1PreparedStatement[] = [c.env.DB.prepare(`PRAGMA defer_foreign_keys = ON`)];

  if (mode === "replace") {
    for (const table of [...SNAPSHOT_TABLES].reverse()) {
      if (!(table in parsed.tables)) continue;
      // An append-only table refuses DELETE (its trigger), so a replace never wipes it: its rows come back by INSERT OR IGNORE.
      if (APPEND_ONLY_TABLES.has(table) || NEVER_RESTORED.has(table)) continue;
      // TikTok's switches, yeses and browsing marks are hers: a restore leaves today's rows and brings none back.
      statements.push(c.env.DB.prepare(table === "settings" ? `DELETE FROM settings WHERE substr(key, 1, 7) != 'tiktok_'` : `DELETE FROM ${table}`));
    }
  }

  for (const table of SNAPSHOT_TABLES) {
    const rows = parsed.tables[table];
    if (NEVER_RESTORED.has(table) || !Array.isArray(rows) || !rows.length) continue;
    const verb = mode === "replace" && !APPEND_ONLY_TABLES.has(table) ? "INSERT OR REPLACE" : "INSERT OR IGNORE";

    const known = await tableColumns(c.env.DB, table);
    let written = 0;
    for (const r of rows) {
      if (!r || typeof r !== "object") continue;
      if (table === "settings" && String((r as { key?: unknown }).key).startsWith("tiktok_")) continue;
      // Only columns this schema still has, so a snapshot from an older
      // migration still loads instead of failing on a dropped column.
      const cols = Object.keys(r).filter((k) => known.has(k));
      if (!cols.length) continue;
      statements.push(
        c.env.DB
          .prepare(`${verb} INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
          .bind(...cols.map((k) => (r as any)[k])),
      );
      written++;
    }
    applied[table] = written;
  }

  /*
   * A REPLACE IS JUDGED ON THE ROWS IT WILL WRITE, never the rows the file carries. A row is written
   * only if it has a column this schema knows, so `{"memory_items":[{"bogus":1}]}` parses as one row
   * and writes none, and its DELETE would wipe every memory item (review of #518, F1). Refused, before
   * anything is deleted: a table that would be wiped while its rows in the file fit nothing, or a
   * replace that writes nothing at all.
   */
  if (mode === "replace") {
    const wipedEmpty = SNAPSHOT_TABLES.filter(
      (t) => !NEVER_RESTORED.has(t) && Array.isArray(parsed.tables[t]) && parsed.tables[t]!.length > 0 && !applied[t],
    );
    if (wipedEmpty.length) {
      await fail(`No row of ${wipedEmpty.join(", ")} fits this schema, so a replace would only wipe ${wipedEmpty.length === 1 ? "it" : "them"}`);
    }
    if (Object.values(applied).every((n) => !n)) {
      await fail("This snapshot holds no row this schema can write, so a replace would only wipe the tables it names");
    }
  }

  // A restore never brings a revoked Agent Bridge token back to life or turns a bridge switch on.
  if (applied.agent_bridge_tokens) statements.push(c.env.DB.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE revoked_at IS NULL").bind(Date.now()));
  if (applied.agent_bridge_settings) statements.push(c.env.DB.prepare("DELETE FROM agent_bridge_settings"));
  if (applied.agent_bridge_agents) statements.push(c.env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0, training_off_at = NULL"));
  // No business's TikTok is left on by a restore: off until her own sign-in turns it on.
  statements.push(offAfterRestore(c.env.DB, Date.now()));
  // Nor does an old yes come back.
  if (applied.agent_bridge_tasks) statements.push(unapproveAll(c.env.DB));

  // The restore's record and its audit row are the LAST statements of the same transaction: a
  // restore never lands unrecorded, and a record never claims a restore that rolled back. Last,
  // because audit_log is itself a snapshot table and a replace wipes it first.
  statements.push(
    c.env.DB
      .prepare(
        `INSERT INTO vault_restores (id, ts, source, mode, declared_sha, computed_sha, snapshot_ts, table_counts, applied, status)
         VALUES (?,?,?,?,?,?,?,?,?,'applied')`,
      )
      .bind(
        restoreId, Date.now(), source, mode, declaredSha, computed, parsed.ts ?? null,
        JSON.stringify(counts), JSON.stringify(applied),
      ),
    auditStatement(c.env.DB, {
      actor: "boss", lane: "ops", entityType: "restore", entityId: restoreId,
      action: `restore_${mode}`, detail: { source, rows: applied },
    }),
  );

  if (statements.length > MAX_RESTORE_STATEMENTS) {
    await fail(
      `This snapshot needs ${statements.length} statements, over the ${MAX_RESTORE_STATEMENTS} a single ` +
      `transaction can carry. Restoring it in pieces would risk leaving the database half-loaded, so nothing was written.`,
    );
  }

  try {
    await c.env.DB.batch(statements);
  } catch (err) {
    await fail(`The restore transaction was rolled back: ${err instanceof Error ? err.message : String(err)}`);
  }

  await logEvent(c.env.DB, {
    level: "warn", scope: "vault", event: "restore_applied", entityId: restoreId,
    detail: { mode, source, tables: Object.keys(applied).length },
  });

  return ok(c, { id: restoreId, status: "applied", mode, sha256: computed, applied }, 201);
});

/**
 * Restore drill.
 *
 * Takes a fresh snapshot, reads it back out of R2, re-hashes it, and confirms it
 * parses and covers every table. Proves the continuity path end to end without
 * touching live state.
 */
vault.post("/drill", async (c) => {
  const started = Date.now();
  const snapshot = await takeSnapshot(c.env, "drill");

  const obj = await c.env.VAULT.get(snapshot.r2Key);
  if (!obj) throw new AppError(500, "The drill snapshot was written but could not be read back", "Check the R2 binding and bucket name.");

  // Streamed: the copy is too big to hold whole in a Worker (see the verify route).
  const parsed = await scanSnapshotStream(obj.body);
  const computed = parsed.sha256;
  /*
   * A DELIBERATE EXCLUSION IS NOT A MISSING TABLE.
   *
   * On a cloud runtime the sovereign tables are never written to the vault, by design (§3.3). A
   * drill that counted them as missing would fail every night and be switched off within a week -
   * and then the drill that catches a REAL missing table would be off too. The snapshot carries
   * its own list of what it left out, so the drill reads it rather than assuming.
   */
  const excluded = new Set<string>((parsed.excludedLocalOnly ?? []) as string[]);
  const missing = SNAPSHOT_TABLES.filter((t) => !excluded.has(t) && !(t in (parsed.tables ?? {})));
  // Every table holds the rows the writer counted as it wrote them: a part lost or cut short shows here.
  const miscounted = Object.entries(snapshot.counts).filter(([t, n]) => t in parsed.tables && parsed.tables[t] !== n).map(([t]) => t);

  const passed = computed === snapshot.sha256 && parsed.ok && missing.length === 0 && miscounted.length === 0;
  const restoreId = newId("rst");

  await c.env.DB
    .prepare(
      `INSERT INTO vault_restores (id, ts, source, mode, declared_sha, computed_sha, snapshot_ts, table_counts, status, error)
       VALUES (?,?,?,'verify',?,?,?,?,?,?)`,
    )
    .bind(
      restoreId, Date.now(), snapshot.r2Key, snapshot.sha256, computed, parsed.ts ?? null,
      JSON.stringify(snapshot.counts), passed ? "verified" : "failed",
      passed ? null : `sha_match=${computed === snapshot.sha256} parse_ok=${parsed.ok}${parsed.reason ? ` (${parsed.reason})` : ""} missing=${missing.join(",")} miscounted=${miscounted.join(",")}`,
    )
    .run();

  await logEvent(c.env.DB, {
    level: passed ? "info" : "error", scope: "vault", event: "restore_drill",
    durationMs: Date.now() - started, detail: { passed, missing, miscounted },
  });

  return ok(c, {
    passed,
    snapshot_id: snapshot.id,
    restore_id: restoreId,
    sha_match: computed === snapshot.sha256,
    parse_ok: parsed.ok,
    tables_covered: SNAPSHOT_TABLES.length - missing.length - excluded.size,
    tables_expected: SNAPSHOT_TABLES.length - excluded.size,
    missing_tables: missing,
    miscounted_tables: miscounted,
    // Named rather than silent: a partial vault that does not say so is a full vault to whoever
    // reads it next.
    excluded_local_only: [...excluded],
    total_rows: parsed.totalRows,
    bytes: snapshot.bytes,
    took_ms: Date.now() - started,
  });
});

export { SNAPSHOT_TABLES };
