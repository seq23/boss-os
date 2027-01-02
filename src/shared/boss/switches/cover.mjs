/**
 * WHAT EACH SWITCH COVERS, IN ONE PLACE (23 Dec 2026). Her words: "why does a pause have to be fucking built.
 * it should flip a switch".
 *
 * Two commands use this list: "Noelle off" and "stop everything". Every row of the Schedule list is named here
 * in exactly one class, so a new job that nobody placed fails tests/switchCover.test.ts.
 *
 *   marketing  stopped by "Noelle off" and by "stop everything"
 *   stays      on by her rulings while Noelle is off; "stop everything" stops it
 *   search     SEO, AEO, GEO and the authority network: stays with Noelle off; whether "stop everything"
 *              stops it too is a setting (SEARCH_SETTING), because she has not ruled on it
 *   customer   receipts and mail a customer is waiting for: neither command covers it
 *   westpeek   West Peek OS has its own switch: named under "stop everything", never claimed as stopped
 *   quiet      sends and posts nothing to anyone outside: neither command covers it
 */

export const CLASSES = Object.freeze(["marketing", "stays", "search", "customer", "westpeek", "quiet"]);

/** The settings row that answers "does stop everything also stop search?". Only the value "no" means it does. */
export const SEARCH_SETTING = "stop_everything_keeps_search";
export const keepsSearch = (value) => value !== "no";

/** Which classes a command has to read back as off. */
export function classesFor(command, keepSearch = true) {
  if (command === "noelle") return ["marketing"];
  if (command === "everything") return ["marketing", "stays", "westpeek", ...(keepSearch ? [] : ["search"])];
  throw new Error(`unknown_stop_command: ${command}`);
}

/** Buffer queues and pin feeds, by the business key their account or feed is filed under. */
export const FEED_CLASS = Object.freeze({
  "porch-and-party": "stays",
  approvalprep: "marketing",
  spry: "marketing",
  "peace-be-still": "marketing",
  "Creator studios": "marketing",
  "dream-wedding": "marketing",
  "a-player-mode": "marketing",
});
/** A queue or feed of a business not filed here is treated as hers to stop, so it is never silently skipped. */
export const feedClass = (business) => FEED_CLASS[business] ?? "marketing";

/**
 * Senders nothing here can read or flip. They are always "could not check", so a stop that covers them never
 * says "Stopped" for them.
 */
export const BY_HAND = Object.freeze([
  { id: "manual:pumpgtm", name: "PumpGTM (We Keep You Spry email)", cls: "marketing", why: "Pause it inside PumpGTM. Boss OS cannot read it." },
]);

const ids = (s) => s.trim().split(/\s+/);

export const JOBS = Object.freeze({
  marketing: ids(`
    302-studios-wrangler-jsonc approvalprep-brand-social-posts
    approvalprep-linkedin-posts approvalprep-pinterest-refill approvalprep-threads-posts
    creator-studios-wrangler-jsonc dream-wedding-builder-brand-social-posts dream-wedding-builder-pinterest-drip
    how-we-know-loop-fri-publish how-we-know-loop-reach how-we-know-loop-repackage how-we-know-loop-shorts-cloud
    how-we-know-loop-upload-cloud howweknow-backfill kdp-publish keepmyproof-syndicate
    mercedes-creator-dashboard-wrangler-jsonc peace-be-still-instagram-posts peace-be-still-threads-posts
    sheila-creator-dashboard-wrangler-jsonc sprylabs-hpc-site-aplayermode-linkedin
    sprylabs-hpc-site-aplayermode-pin-drip t2r-groups
  `),
  // approvalprep-email-nurture: people asked for this series with the free sample, and it kept running through
  // Noelle's stop of 2 Dec 2026, so only "stop everything" stops it.
  stays: ids(`
    approvalprep-email-nurture dailystory-lifecycle-emails lp8-drip pnp-corporate-outreach pnp-fb-groups pnp-marketplace prospects
    yt-comparison-youtube
  `),
  search: ids(`
    approvalprep-content-opportunity-analysis approvalprep-page-refresh-queue approvalprep-search-loop
    authority-backlink-network-authority-post-publish-distributi
    authority-backlink-network-authority-v4-autopilot authority-backlink-network-deploy-publications
    authority-backlink-network-self-heal authority-backlink-network-social-autopost
    authority-backlink-network-uscis-changelog dailystory-guides-deploy dailystory-search-loop
    dream-wedding-builder-full-safe-autonomy dream-wedding-builder-search-loop heygetonmylevel-search-loop
    keepmyproof-facts-refresh keepmyproof-search-loop local-guides-citation-velocity-search-loop
    local-guides-generator-rotating-refresh local-guides-generator-search-loop
    local-guides-generator-senior-tick p-n-p-authority-daily p-n-p-search-loop peace-be-still-search-loop
    search-readiness-repair site-audit-repair sprylabs-hpc-site-search-loop sr-resume wkys-search-loop
    wpp-llm-search-loop
  `),
  customer: ids(`
    302-studios-job-ytupload creator-studios-job-ytupload dream-wedding-builder-wrangler-jsonc
    jordan-drop-wrangler-jsonc p-n-p-workers-pnp-mailer-wrangler-toml peace-be-still-worker-wrangler-jsonc
    westpeek-live-wrangler-jsonc
  `),
  westpeek: ids(`
    wpos-productions-intro-note wpos-productions-press-pitches wpos-tlc-brand-batch wpos-tlc-daily wpos-tlc-drip
  `),
  quiet: ids(`
    302-studios-demo-reset 302-studios-golden-set 302-studios-job-brand-finder 302-studios-job-clip-cut
    302-studios-job-clip-discover 302-studios-job-cut 302-studios-job-extract 302-studios-job-fullvideo
    302-studios-job-help-screenshots 302-studios-job-longedit 302-studios-job-metrics 302-studios-job-niche
    302-studios-job-pastvideos 302-studios-job-photopack 302-studios-job-research 302-studios-job-sponsor
    302-studios-job-voice 302-studios-journeys 302-studios-parity 302-studios-selftest-longvideo
    302-studios-site-wrangler-jsonc agent agent-poll agent-search-guard agent-wake ai-keys-check ai-search-week
    ai-visibility aplayer-mode-services-api-wrangler-jsonc aplayer-mode-supabase-keep-alive
    aplayer-mode-web-plans-daily boss-os-grader seq-bin-own-links seq-bin-security-scan seq-bin-site-sweep keepmyproof-rate-day wkys-journeys
    aplayer-mode-weekly-outcome-report approvalprep-brand-social-metrics approvalprep-citation-os-weekly
    approvalprep-competitor-watch-refresh approvalprep-entity-backlink-watch
    approvalprep-growth-maintenance-analysis approvalprep-intelligence-ingest-free-sources
    approvalprep-notification-dispatch approvalprep-pinterest-metrics approvalprep-post-deploy-live-check
    approvalprep-release approvalprep-spry-weekly-summary archive-audit
    authority-backlink-network-entity-backlink-watch authority-backlink-network-journalist-query-scan
    authority-backlink-network-post-deploy-live-check boss-os-cloud-backup boss-os-cloudflare-spend boss-os-mail-alarm boss-os-wake-tick boss-os-wrangler-toml brains-pull
    brokerage-sourcing business-loop-industry-guides business-loop-kdp business-loop-time-2-read
    business-loop-wkys business-loop-youtube buyer-hunt capital-resume catchups chatgpt-searches claude-scout
    cohesion creator-network-daily-creator-network creator-network-weekly-owner-report
    creator-studios-golden-set creator-studios-job-brand-finder creator-studios-job-clip-cut
    creator-studios-job-clip-discover creator-studios-job-cut creator-studios-job-extract
    creator-studios-job-fullvideo creator-studios-job-help-screenshots creator-studios-job-longedit
    creator-studios-job-metrics creator-studios-job-niche creator-studios-job-pastvideos
    creator-studios-job-photopack creator-studios-job-research creator-studios-job-sponsor
    creator-studios-job-voice creator-studios-parity creator-studios-pnp-ledger
    creator-studios-selftest-longvideo credentials crossmatch dailystory-discount-live-check
    dailystory-entity-backlink-watch dailystory-monitor-runware-generate dailystory-ops-reports
    dailystory-prerender-live-check dailystory-search-console-daily dailystory-supabase-keep-alive deal-grid
    dev-housekeeping disk-sweep disk-sweep-low dream-wedding-builder-brand-social-metrics
    dream-wedding-builder-ci dream-wedding-builder-email-health dream-wedding-builder-entity-backlink-watch
    dream-wedding-builder-search-intelligence dream-wedding-builder-self-heal
    dream-wedding-builder-spry-weekly-summary drive-backup eightraise-budget errand-reminders exec-intel
    exec-weekly filing-research gov-digest grid-watch growth-director growth-director-daily
    growth-director-watch growth-scoreboard heygetonmylevel-entity-backlink-watch
    heygetonmylevel-post-deploy-live-check heygetonmylevel-search-console-daily
    heygetonmylevel-weekly-outcome-report hicks-quarterly-update hours-measure housekeeping
    how-we-know-entity-backlink-watch how-we-know-loop-daily-runway how-we-know-loop-demand
    how-we-know-loop-food-author how-we-know-loop-fri-measure how-we-know-loop-imagery-harvest
    how-we-know-loop-mon-draft how-we-know-loop-money-author how-we-know-loop-monthly-review
    how-we-know-loop-quarterly-taxonomy-refresh how-we-know-loop-sat-score how-we-know-loop-sun-digest
    how-we-know-loop-sun-rank how-we-know-loop-whisper-author how-we-know-search-console-daily
    how-we-know-site-post-deploy-check howweknow-batch howweknow-batch-resume howweknow-food
    howweknow-food-resume howweknow-nightquit hunt-ondemand inbound-supply inbox-tidy interest-nudge invitations
    join-west-peek-main-forms-mailer kdp-surface keepmyproof-entity-backlink-watch keepmyproof-monthly-watch
    keepmyproof-open-loops keepmyproof-search-console-daily landing-times ledger-hunt legal-watch lessons-adopt
    life-review link-prospects local-guides-citation-velocity-daily-citation-intelligence
    local-guides-citation-velocity-entity-backlink-watch local-guides-citation-velocity-post-deploy-live-check
    local-guides-citation-velocity-query-evidence-refresh
    local-guides-citation-velocity-search-intelligence-loop
    local-guides-citation-velocity-search-outcomes-weekly local-guides-generator-edge-cache
    local-guides-generator-entity-backlink-watch local-guides-generator-production-http-evidence
    local-guides-generator-town-page-filter-yearly local-guides-generator-weekly-outcome-report local-jobs
    local-jobs-github lp-daily mac-cleanup mac-snapshot mail-tail mailbox-sweep meet-listener meeting-prep
    network night-shift-report old-copies open-loops-owners outside-locks owner-mail-watch p-n-p-entity-backlink-watch
    p-n-p-inventory-poll p-n-p-live-check p-n-p-monthly-audit p-n-p-self-heal pbs-fill-pace pbs-library-fill pbs-made-for-you
    peace-be-still-entity-backlink-watch peace-be-still-fill-cloud peace-be-still-search-console-daily
    morning-lander people-worth-a-call pnp-inbox-test pnp-photo-ask post-land-check pr-watch practice-week preseed-watch properties
    property-gsc property-uptime prospect-discovery quality-read red-jobs repo-change rest-guard restore-drill
    resume-paused risk-watch run-log runtime-sync schedule-check scooter-sheet scooter-watch scooter-watch-digest scorecard
    scorecard-sweep search-loop-mode-sync search-watch seat-claimer seller-hunt shorts-arm simone-commands
    sites-audit skill-check skills-quarterly slot-catchup spry-weekly sprylabs-hpc-site-apm-store-live
    sprylabs-hpc-site-entity-backlink-watch sprylabs-hpc-site-search-measurements
    sprylabs-hpc-site-weekly-outcome-report succession-book switch-report t2r-numbers token-report tool-scout
    topbarz-backup-songs tz-watch waiting-on weekly-learn west-peek-os-ci-nightly west-peek-os-wrangler-toml
    westpeek-live-browser-e2e whats-broken-list whats-broken-night where-map
    whisperalmanac-site-search-console-daily wkys-alex-live-check wkys-db-backup wkys-directory-monthly-check wkys-directory-refresh
    wkys-entity-backlink-watch wkys-search-console-evidence wkys-signwell-live-check wkys-tool-index-refresh wkys-vendor-prices-check
    wkys-weekly-outcome-report wkys-writer-live-check wkys-zero-claims-monthly wpos-calendar-sync wpos-daily-intelligence
    wpos-deck-reading wpos-diagnostics-sweep wpos-employee-work-sweep wpos-fund-first-close-readiness
    wpos-meet-ingest wpos-meeting-brief wpos-monthly-room-proposal wpos-network-sync wpos-no-action-card-purge
    wpos-productions-customer-ideas wpos-productions-hire-search wpos-productions-monthly wpos-tlc-roundup
    wpos-tlc-topics wpos-tlc-trend-story wpos-wednesday-prep wpos-weekly-mp-review wpos-wren-weekly-learn
    wpp-llm-ci wpp-llm-credential-check wpp-llm-entity-backlink-watch wpp-llm-query-intelligence
    wpp-llm-search-repair-retest wpp-llm-self-heal your-day youtube-comment-watch
  `),
});
