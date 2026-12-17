## Boss OS add-on: new-job

These are the Boss OS specifics for this method: where enforcement lives here, and the incidents behind it.

- The working rules (her rulings) live in ONE place: boss-os `src/shared/boss/rules.json`, shown on the Working rules page.
- In Boss OS, the OS's open-items list is Open Loops, and the OS's monitoring agent is the systems agent.
- Checklist for any new or changed scheduled job, duty, sender, agent loop or pipeline (launchd, Worker cron, Boss OS duty, GitHub Action, outreach sender), including a change to an existing job's days or times such as the nightly whats-broken jobs, which replaced the retired CI sweep (her Mac and repo jobs, not cloud scheduled tasks).
- Enforcement lives in code (Boss OS output floors + the systems agent alarms, first-run Open Loops row); this is the checklist so a job is born right. WHY: 2–5 Nov 2026 party-rental corporate outreach ran green 4 days and sent 0; 2–6 Nov the sponsorship agent's emails to her failed 236 times silently; 6 Nov a research task sat "running" 2½ h on a spent seat.
- **Every send to her or an outsider has a failure path she or the systems agent sees** (not just a log line).
- **First-run row**: Open Loops "Check <job> produced <metric> by <created + 2 days>", owner the systems agent.
