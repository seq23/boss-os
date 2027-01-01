import { useEffect, useState } from "react";
import { api } from "../api";
import { usd } from "../../../shared/boss/types";
import { leverView } from "../../../shared/boss/spendLeverView.mjs";
import { Empty, Loading } from "../components/Shell";
import { ErrorNotice } from "../components/Notice";
import { asList } from "../components/panels";
import { VoiceKey } from "../components/VoiceKey";
import { BridgePasskeys } from "../components/BridgePasskeys";

type Panel = "overview" | "cost" | "audit" | "health" | "diagnostics" | "governance";

export function Settings({ onLock }: { onLock: () => void }) {
  const [panel, setPanel] = useState<Panel>("overview");
  const [status, setStatus] = useState<any>(null);
  const [modes, setModes] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);

  function load() {
    Promise.all([api.status(), api.costModes()])
      .then(([s, m]) => { setStatus(s); setModes(m); })
      .catch(setError);
  }
  useEffect(load, []);

  async function setMode(mode: string) {
    setError(null);
    try { await api.setSetting("cost_mode", mode); load(); }
    catch (e) { setError(e); }
  }

  if (!status && !error) return <Loading />;

  return (
    <>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />

      <div className="seg">
        {(["overview", "cost", "audit", "health", "diagnostics", "governance"] as Panel[]).map((p) => (
          <button key={p} className="seg-btn" aria-pressed={panel === p} onClick={() => setPanel(p)}>
            {p}
          </button>
        ))}
      </div>

      {panel === "overview" && (
        <>
          <VoiceKey />
          <BridgePasskeys />
          <OpenAiFirst onError={setError} />
          <p className="eyebrow">Cost mode</p>
          {modes.map((m) => (
            <button key={m.id} className="row row-tap" onClick={() => setMode(m.id)}>
              <div className="row-main">
                <div className="row-title">
                  {m.label}
                  {status?.cost_mode === m.id && <span className="pill">current</span>}
                </div>
                <div className="row-sub">{m.note}</div>
              </div>
            </button>
          ))}

          <SpendLever budgets={asList(status?.budgets)} />

          <JobModels onError={setError} />

          <p className="eyebrow">Budgets</p>
          {asList(status?.budgets).map((b: any) => (
            <div className="row" key={b.id}>
              <div className="row-main">
                <div className="row-title">{b.lane} · {b.period}</div>
                <div className="row-sub">{b.hard_stop ? "stops work at the limit" : "warns only"}</div>
              </div>
              <div className="row-val">{usd(b.spent_micros)} / {usd(b.limit_micros)}</div>
            </div>
          ))}

          <p className="eyebrow">System</p>
          <div className="row">
            <div className="row-main">
              <div className="row-title">Boss OS {status?.version}</div>
              <div className="row-sub">{status?.phase}</div>
            </div>
          </div>
          {status?.last_cron && (
            <div className="row">
              <div className="row-main">
                <div className="row-title">Last nightly run</div>
                <div className="row-sub">{new Date(status.last_cron.started_at).toLocaleString()}</div>
              </div>
              <div className="row-val">{status.last_cron.status}</div>
            </div>
          )}
          {status?.last_snapshot && (
            <div className="row">
              <div className="row-main">
                <div className="row-title">Last snapshot</div>
                <div className="row-sub">{new Date(status.last_snapshot.ts).toLocaleString()}</div>
              </div>
              <div className="row-val">{status.last_snapshot.status}</div>
            </div>
          )}

          <button className="btn btn-reject" style={{ width: "100%", marginTop: 18 }} onClick={onLock}>
            Lock
          </button>
        </>
      )}

      {panel === "cost" && <CostPanel />}
      {panel === "audit" && <AuditPanel />}
      {panel === "health" && <HealthPanel />}
      {panel === "diagnostics" && <DiagnosticsPanel />}
      {panel === "governance" && <Governance />}
    </>
  );
}

/* ─── The spend lever ─────────────────────────────────────────────────────── */

const POSITIONS: { id: string; label: string; note: string }[] = [
  { id: "FREE_ONLY", label: "Free only", note: "$0. Only routes that cost nothing may run." },
  { id: "MODERATE", label: "Moderate", note: "Up to a figure you set, per backend, per month." },
  { id: "OPEN", label: "Open", note: "No dollar ceiling. Spend still accrues and is still shown." },
];

/**
 * ONE GRADUATED CONTROL OVER MONEY — and it is NOT the cost mode above it.
 *
 * The six cost modes decide which model tiers are good enough. This decides how much money may be
 * spent. Merging them would make both unusable: "use a better model" and "spend more" are separate
 * decisions, and a single list that did both would force one every time she meant the other. They
 * are deliberately different controls, in different shapes, with a rule between them.
 *
 * THE FIGURE IS ALWAYS ON SCREEN, AT EVERY POSITION. Under FREE_ONLY and MODERATE it is spend
 * against a limit. Under OPEN there is no limit to show it against — so the accruing number is
 * shown alone, because a figure with no ceiling is still the figure standing between her and a
 * surprise. `src/worker/boss/router/spend.ts` keeps `spent_micros` accruing at every position for
 * exactly this reason.
 *
 * OPEN LOOKS DIFFERENT, AND IS NOT SCOLDED. She chose it. Being warned about her own decision every
 * time she opens Settings is worse than useless — it trains her to skip the panel. So: no red, no
 * modal, no alert copy. One quiet difference, in `--rose`, which already carries "this is
 * consequential" elsewhere in this app, so a glance is enough to see that nothing is bounding spend.
 */
function SpendLever({ budgets }: { budgets: any[] }) {
  const [lever, setLever] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    api.spendLever()
      .then((d) => live && (setLever(d), setError(null)))
      .catch((e) => live && setError(e));
    return () => { live = false; };
  }, [nonce]);

  /*
   * THE FALLBACK SPEND FIGURE, so the panel is never silent about money.
   *
   * The lever's own endpoint is the authority. If it cannot be read, the ops month budget is
   * already in hand from `/system/status` and carries the same accruing `spent_micros` — so the
   * panel says the lever could not be read AND still shows what has been spent, rather than going
   * blank on the one number that matters most when something is wrong.
   */
  const opsMonth = budgets.find((b: any) => b.lane === "ops" && b.period === "month") ?? budgets[0] ?? null;

  /*
   * ── THE LEVER IS NESTED, AND READING IT FLAT TOLD HER THE OPPOSITE OF THE TRUTH ──
   *
   * `GET /system/spend-lever` answers `{ lever, positions, lane_budgets, backend_spend }`, and this
   * panel stored the whole ENVELOPE in `lever` and then read `lever.position` — one level too
   * shallow, on every single line. `spendLeverState` also spells its figures camelCase
   * (`allowanceMicros`, `moderateMicros`), which the snake_case reads missed a second time.
   *
   * WHAT SHE SAW ON 18 SEPTEMBER 2026. `settings.spend_lever` is MODERATE with
   * `spend_lever_moderate_micros` = 25000000 — $25.00 of paid work per backend per month. This
   * screen said FREE ONLY — $0. Every read fell through to a fallback derived from
   * `budgets.hard_stop`, and `setSpendLever` writes `hard_stop = 1` for BOTH free-only and
   * moderate, so the guess could only ever say OPEN or FREE_ONLY and could never say MODERATE.
   * A two-state guess at a three-state lever, defaulting to the reassuring end.
   *
   * THREE MORE THINGS FOLLOWED FROM IT, all invisible: the moderate-figure input renders only at
   * `position === "MODERATE"`, so the lever's own number could not be edited from the product at
   * all; the spend line showed the ops-month LANE budget ($52.50) as though it were the lever's
   * allowance ($25.00); and `remedy` — the sentence that says in words what the lever is doing —
   * was undefined and never rendered.
   *
   * AND THE FALLBACK NO LONGER INVENTS A POSITION. Guessing "free only" when the lever cannot be
   * read is the worst available default: it is the answer that makes her stop looking, on the one
   * screen whose entire job is telling her whether money may be spent. Unknown is rendered as
   * unknown. The spend figure still falls back to the ops month, because a number with a stated
   * scope beats a blank.
   */
  const { position, known, open, spent, allowance, moderate, pct, remedy } = leverView(lever, opsMonth);

  async function move(next: { position?: string; moderate_micros?: number }) {
    setSaving(true);
    setError(null);
    try {
      await api.setSpendLever(next);
      setDraft(null);
      setNonce((n) => n + 1);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <p className="eyebrow">Spend lever</p>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />
      <p className="row-sub">
        How much money the router may spend. Separate from cost mode above, which decides how good a
        model may be — not how much it may cost.
      </p>

      {lever === null && !error ? (
        <Loading />
      ) : (
        <>
          <div className="lever">
            {POSITIONS.map((p) => (
              <button
                key={p.id}
                className={p.id === "OPEN" ? "lever-btn lever-open" : "lever-btn"}
                aria-pressed={position === p.id}
                disabled={saving}
                onClick={() => move({ position: p.id })}
              >
                <span className="lever-l">{p.label}</span>
                <span className="lever-note">{p.note}</span>
              </button>
            ))}
          </div>

          {position === "MODERATE" && (
            <label className="field">
              <span>Moderate's figure, in dollars — change it whenever</span>
              <input
                inputMode="decimal"
                value={draft ?? (moderate / 1_000_000).toFixed(2)}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
          )}
          {position === "MODERATE" && draft !== null && (
            <button
              className="btn btn-approve btn-wide"
              disabled={saving || !Number.isFinite(Number(draft)) || Number(draft) < 0}
              onClick={() => move({ position: "MODERATE", moderate_micros: Math.round(Number(draft) * 1_000_000) })}
            >
              {saving ? "Setting…" : `Set the ceiling to $${(Number(draft) || 0).toFixed(2)}`}
            </button>
          )}

          {/*
            * THE NUMBER, AT EVERY POSITION. Two shapes, because there are two truths: a figure
            * against a ceiling, and a figure with none.
            */}
          <div className={open ? "spendfig spendfig-open" : "spendfig"}>
            <div className="spendfig-n">{usd(spent)}</div>
            <div className="spendfig-l">
              {!known
                ? "spent in the ops month · the lever's own ceiling could not be read"
                : open
                  ? "spent this window · nothing is bounding it"
                  : `spent on the dearest backend, of ${usd(allowance)} allowed per backend this month`}
            </div>
            {known && !open && (
              <div className="meter"><span style={{ width: `${pct}%` }} /></div>
            )}
          </div>

          {/*
            * AN UNREADABLE LEVER SAYS SO, AND NAMES NO POSITION.
            *
            * This used to infer a position from `budgets.hard_stop` and show it as though it were
            * the lever. It could only ever produce OPEN or FREE_ONLY — `setSpendLever` writes
            * hard_stop = 1 for MODERATE as well — so the inference rendered MODERATE as "Free only"
            * and told her no money could be spent while $25 a backend was authorised. The guess is
            * gone; not knowing is now a stated state, and it is stated whether or not the fetch
            * threw, because the shape being wrong never threw at all.
            */}
          {!known && (
            <p className="row-sub">
              The spend lever could not be read, so no position is shown above and none should be
              trusted. The figure is the ops month's spend. Moving the lever will not take effect
              until the endpoint answers.
            </p>
          )}
          {known && remedy && <p className="row-sub">{remedy}</p>}
        </>
      )}
    </>
  );
}

/**
 * THE AUDIT TRAIL AND THE SPEND LEDGER, both of which had endpoints and no screen.
 *
 * `/system/audit`, `/system/usage` and `/system/settings` all worked and were reachable only with
 * curl. The audit log is the answer to "what actually happened", and BOSS_OS_DEPLOY.md's own
 * reference table points at it as the place every state change is recorded - so leaving it
 * unreadable from inside the product made the system's own documentation impossible to follow
 * without a terminal.
 *
 * READ-ONLY, ALL THREE. `audit_log` is append-only by design; a screen that offered to edit it
 * would be offering to break the one property that makes it worth having.
 */
function AuditPanel() {
  const [audit, setAudit] = useState<any[] | null>(null);
  const [usage, setUsage] = useState<any[]>([]);
  const [settings, setSettings] = useState<any[]>([]);
  const [recon, setRecon] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([api.audit(), api.usage(), api.settings(), api.spendReconciliation()])
      .then(([a, u, st, r]) => { setAudit(a); setUsage(u); setSettings(st); setRecon(r); })
      // The reconciliation must not be able to take the audit trail down with it: if it throws,
      // the rest of the panel still renders and the error is named.
      .catch((e) => { setError(e); setAudit([]); setRecon({ parts: [], unobservable: [] }); });
  }, []);

  return (
    <>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />

      {/*
        * EVERY LEDGER THAT HOLDS MONEY, ADDED UP ONCE.
        *
        * Three of them record spend here and nothing used to add them together, so the answer to
        * "what did I spend" depended on which screen you opened. Each part shows its own basis,
        * because a total whose parts are estimates should not be read as a measurement — and the
        * one cost that genuinely cannot be seen from inside a Worker says so rather than appearing
        * as a confident zero.
        */}
      <p className="eyebrow">Everything spent</p>
      {recon === null ? (
        <Loading />
      ) : (
        <>
          <div className="row">
            <div className="row-main">
              <div className="row-title">Total across every ledger</div>
              <div className="row-sub">
                {recon.fully_measured ? "Every part measured" : "Includes estimated figures"}
              </div>
            </div>
            <div className="row-val">${((recon.total_micros ?? 0) / 1_000_000).toFixed(4)}</div>
          </div>
          {(recon.parts ?? []).map((p: any) => (
            <div className="row" key={p.source}>
              <div className="row-main">
                <div className="row-title">{p.source}</div>
                <div className="row-sub">{p.basis} · {p.rows} row{p.rows === 1 ? "" : "s"} · {p.note}</div>
              </div>
              <div className="row-val">${((p.cost_micros ?? 0) / 1_000_000).toFixed(4)}</div>
            </div>
          ))}
          {(recon.unobservable ?? []).map((p: any) => (
            <div className="row" key={p.source}>
              <div className="row-main">
                <div className="row-title">{p.source}</div>
                <div className="row-sub">{p.note}</div>
              </div>
              <div className="row-val">not measured</div>
            </div>
          ))}
        </>
      )}

      <p className="eyebrow">Spend by model</p>
      {usage.length === 0 ? (
        <Empty title="Nothing has been spent" hint="Every model call writes a row here with what it cost." />
      ) : (
        usage.slice(0, 20).map((u: any, i: number) => (
          <div className="row" key={u.id ?? i}>
            <div className="row-main">
              <div className="row-title">{u.model_id ?? u.model ?? "—"}</div>
              <div className="row-sub">{[u.lane, u.kind].filter(Boolean).join(" · ") || "—"}</div>
            </div>
            <div className="row-val">
              {u.cost_micros === undefined ? "—" : `$${(Number(u.cost_micros) / 1_000_000).toFixed(4)}`}
            </div>
          </div>
        ))
      )}

      <p className="eyebrow">Settings on record</p>
      {settings.length === 0 ? (
        <Empty title="No settings recorded" hint="Settings written by the system appear here with their current value." />
      ) : (
        settings.map((st: any, i: number) => (
          <div className="row" key={st.key ?? i}>
            <div className="row-main"><div className="row-title">{st.key}</div></div>
            <div className="row-val">{String(st.value ?? "—")}</div>
          </div>
        ))
      )}

      <p className="eyebrow">Audit trail</p>
      {audit === null ? (
        <Loading />
      ) : audit.length === 0 ? (
        <Empty title="Nothing recorded yet" hint="Every state change lands here. It is append-only: a mistake is corrected with a new row, never by editing one." />
      ) : (
        audit.slice(0, 50).map((a: any, i: number) => (
          <div className="row" key={a.id ?? i}>
            <div className="row-main">
              <div className="row-title">{[a.entity_type, a.action].filter(Boolean).join(" ") || "—"}</div>
              <div className="row-sub">
                {[a.actor, a.entity_id].filter(Boolean).join(" · ")}
              </div>
            </div>
            <div className="row-val">{a.ts ? new Date(a.ts).toLocaleString() : "—"}</div>
          </div>
        ))
      )}
    </>
  );
}

function CostPanel() {
  const [cost, setCost] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { api.cost(30).then(setCost).catch(setError); }, []);

  if (error) return <ErrorNotice error={error} />;
  if (!cost) return <Loading />;

  const section = (title: string, rows: any[], label: (r: any) => string) => (
    <>
      <p className="eyebrow">{title}</p>
      {rows.length === 0 ? (
        <div className="row"><div className="row-sub">Nothing recorded in this window.</div></div>
      ) : rows.map((r, i) => (
        <div className="row" key={i}>
          <div className="row-main"><div className="row-title">{label(r)}</div></div>
          <div className="row-val">{usd(r.cost ?? 0)}</div>
        </div>
      ))}
    </>
  );

  return (
    <>
      <p className="row-sub">Last {cost.window_days} days.</p>
      {section("By lane", cost.by_lane, (r) => r.lane)}
      {section("By employee", cost.by_employee, (r) => r.name ?? r.employee_id)}
      {section("By model", cost.by_model, (r) => r.display_name ?? r.model_id ?? "unknown")}
      {section("By kind of work", cost.by_intake_kind, (r) => String(r.intake_kind).replace(/_/g, " "))}

      <p className="eyebrow">Decisions that did not route</p>
      {cost.non_routed_decisions.length === 0 ? (
        <div className="row"><div className="row-sub">Every routing decision found a model.</div></div>
      ) : cost.non_routed_decisions.map((d: any) => (
        <div className="row" key={d.outcome}>
          <div className="row-main"><div className="row-title">{d.outcome.replace(/_/g, " ")}</div></div>
          <div className="row-val">{d.n}</div>
        </div>
      ))}
    </>
  );
}

function HealthPanel() {
  const [health, setHealth] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  function run() {
    setBusy(true);
    setError(null);
    api.health().then(setHealth).catch(setError).finally(() => setBusy(false));
  }
  useEffect(run, []);

  return (
    <>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />
      <button className="btn" style={{ width: "100%" }} disabled={busy} onClick={run}>
        {busy ? "Checking…" : "Re-run checks"}
      </button>

      {health && (
        <>
          <div className="notice" style={{ borderColor: health.ok ? "var(--ok)" : "var(--reject)" }}>
            {health.ok
              ? "Every binding responded."
              : `Failing: ${health.failing.join(", ")}.`}
          </div>
          {health.checks.map((c: any) => (
            <div className="row" key={c.name}>
              <div className="row-main">
                <div className="row-title">{c.name.replace(/_/g, " ")}</div>
                <div className="row-sub">{c.detail}</div>
              </div>
              <div className="row-val">{c.ok ? "✓" : "✕"}</div>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function DiagnosticsPanel() {
  const [data, setData] = useState<any>(null);
  const [dead, setDead] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);

  function load() {
    Promise.all([api.diagnostics(), api.deadLetters()])
      .then(([d, dl]) => { setData(d); setDead(dl); })
      .catch(setError);
  }
  useEffect(load, []);

  async function act(id: string, fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); load(); } catch (e) { setError(e); }
  }

  if (error && !data) return <ErrorNotice error={error} />;
  if (!data) return <Loading />;

  return (
    <>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />

      <p className="eyebrow">Gave up after retrying</p>
      {dead.length === 0 ? (
        <div className="row"><div className="row-sub">Nothing in the dead letter queue.</div></div>
      ) : dead.map((d) => (
        <div className="row" key={d.id}>
          <div className="row-main">
            <div className="row-title">{d.task_id ?? d.id}</div>
            <div className="row-sub">{d.attempts} attempts · {d.error}</div>
          </div>
          <div className="row-actions">
            <button className="btn btn-small" onClick={() => act(d.id, () => api.requeueDeadLetter(d.id))}>
              Requeue
            </button>
            <button className="btn btn-small btn-defer" onClick={() => act(d.id, () => api.dismissDeadLetter(d.id))}>
              Dismiss
            </button>
          </div>
        </div>
      ))}

      <p className="eyebrow">Nightly runs</p>
      {(data.cron_runs ?? []).slice(0, 5).map((r: any) => (
        <div className="row" key={r.id}>
          <div className="row-main">
            <div className="row-title">{new Date(r.started_at).toLocaleString()}</div>
            <div className="row-sub">
              {(safeParse(r.steps) ?? []).map((s: any) => `${s.name} ${s.status}`).join(" · ") || "no steps recorded"}
            </div>
          </div>
          <div className="row-val">{r.status}</div>
        </div>
      ))}

      <p className="eyebrow">Recent events</p>
      {(data.events ?? []).slice(0, 40).map((e: any) => (
        <div className="row" key={e.id}>
          <div className="row-main">
            <div className="row-title">{e.scope} · {e.event.replace(/_/g, " ")}</div>
            <div className="row-sub mono">{e.detail ?? ""}</div>
          </div>
          <div className={`row-val level-${e.level}`}>{e.level}</div>
        </div>
      ))}
    </>
  );
}

function safeParse(raw: unknown) {
  if (typeof raw !== "string") return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * Governance — canon v10.10's operating layer.
 *
 * The mode card first, because it is the answer to "what am I allowed to do
 * right now". The state comes next, since it is the thing that changes the
 * answer, and it is recorded here rather than inferred anywhere.
 */
function Governance() {
  const [card, setCard] = useState<any | null>(null);
  const [state, setState] = useState<any | null>(null);
  const [flags, setFlags] = useState<any[]>([]);
  const [playbooks, setPlaybooks] = useState<any | null>(null);
  const [dependency, setDependency] = useState<any | null>(null);
  const [maintenance, setMaintenance] = useState<any | null>(null);
  const [notices, setNotices] = useState<any | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  function load() {
    Promise.all([
      api.modeCard(), api.governanceState(), api.complianceFlags(),
      api.playbooks(), api.antiDependency(), api.maintenance(), api.firmNotices(),
    ])
      .then(([c, s, f, p, d, m, n]) => {
        setCard(c); setState(s); setFlags(f); setPlaybooks(p); setDependency(d); setMaintenance(m); setNotices(n);
      })
      .catch(setError);
  }
  useEffect(load, []);

  async function record(stateName: string, riskClass: string) {
    setBusy(true); setError(null);
    try { await api.recordState({ state: stateName, risk_class: riskClass, hours: 12 }); load(); }
    catch (e) { setError(e); } finally { setBusy(false); }
  }

  if (!card || !state) return <Loading />;

  return (
    <>
      <ErrorNotice error={error} onDismiss={() => setError(null)} />

      <p className="eyebrow">Mode card</p>
      <div className="panel">
        <div className="row-sub">Cost mode: {card.cost_mode}</div>
        <div className="row-sub">
          State: {card.emotional_state.state} · {card.emotional_state.risk_class} risk
        </div>
        <div className="row-sub">
          Trading: {card.trading.kill_switch ? "kill switch engaged" : "clear"} ·
          {card.trading.live_enabled ? " live enabled" : " live denied"}
        </div>
        <p className="row-sub">{card.boundary}</p>
        {card.protected_actions.map((a: any) => (
          <div className="row" key={a.action_class}>
            <div className="row-main"><div className="row-title">{a.label}</div></div>
            <div className="row-val">{a.allowed_now ? "open" : "held"}</div>
          </div>
        ))}
      </div>

      <p className="eyebrow">Where you are</p>
      <div className="panel">
        <p className="row-sub">{state.note}</p>
        <div className="btn-row">
          {["steady", "stretched", "activated", "depleted", "grieving", "elated"].map((s) => (
            <button key={s} className="btn btn-small" disabled={busy}
                    onClick={() => record(s, s === "steady" || s === "elated" ? "low" : s === "stretched" ? "elevated" : "high")}>
              {s}
            </button>
          ))}
        </div>
        {state.current.risk_class === "high" && (
          <button className="btn" style={{ width: "100%" }} disabled={busy}
                  onClick={() => api.clearState().then(load).catch(setError)}>
            Clear the hold
          </button>
        )}
      </div>

      <p className="eyebrow">Flags</p>
      {flags.length === 0 ? (
        <div className="row-sub">Nothing on the board.</div>
      ) : (
        flags.map((f) => (
          <div className="row" key={f.id}>
            <div className="row-main">
              <div className="row-title">{f.summary}</div>
              <div className="row-sub">{f.watch_key.replace(/_/g, " ")} · {new Date(f.ts).toLocaleString()}</div>
            </div>
            <div className={`risk risk-${f.severity === "high" ? "high" : "medium"}`}>{f.severity}</div>
          </div>
        ))
      )}
      <div className="btn-row">
        <button className="btn" onClick={() => api.runSentinel().then(load).catch(setError)}>Run the sentinel</button>
      </div>

      {(playbooks?.applies_now ?? []).length > 0 && (
        <>
          <p className="eyebrow">Playbooks that apply right now</p>
          {playbooks.applies_now.map((p: any) => (
            <details key={p.key}>
              <summary className="docket-more" style={{ cursor: "pointer" }}>{p.title}</summary>
              <div className="docket-full">
                <div className="row-sub">{p.condition_text}</div>
                <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {p.steps.map((s: string, i: number) => <li key={i}>{s}</li>)}
                </ol>
              </div>
            </details>
          ))}
        </>
      )}

      <p className="eyebrow">If this system vanished tonight</p>
      {(dependency?.checks ?? []).map((c: any) => (
        <div className="row" key={c.key}>
          <div className="row-main">
            <div className="row-title">{c.question}</div>
            <div className="row-sub">{c.detail}</div>
          </div>
          <div className="row-val">{c.pass ? "yes" : "no"}</div>
        </div>
      ))}
      {dependency && <p className="row-sub">{dependency.verdict}</p>}

      <p className="eyebrow">Firmwide notices</p>
      <div className="panel">
        <p className="row-sub">
          {notices?.note ??
            "Every employee reads these at the top of every run."}
        </p>
      </div>
      {notices && (notices.notices ?? []).length === 0 ? (
        /*
         * HONESTLY EMPTY. No placeholder notice, no sample text. A seeded filler would read as
         * firm policy to every employee on every run, which is the one thing a noticeboard must
         * never do.
         */
        <div className="row-sub">No notices have been posted. Employees run without any.</div>
      ) : (
        (notices?.notices ?? []).map((n: any, i: number) => (
          <details key={n.id}>
            <summary className="docket-more" style={{ cursor: "pointer" }}>{i + 1}. {n.title}</summary>
            <div className="docket-full">
              <div className="row-sub" style={{ whiteSpace: "pre-wrap" }}>{n.body}</div>
              <div className="row-sub">{n.author} · {new Date(n.created_at).toLocaleDateString()}</div>
            </div>
          </details>
        ))
      )}
      <NoticeComposer onPosted={load} />

      <p className="eyebrow">Maintenance</p>
      {(maintenance?.items ?? []).map((m: any) => (
        <div className="row" key={m.key}>
          <div className="row-main">
            <div className="row-title">{m.title}</div>
            <div className="row-sub">every {m.cadence_days} days · {m.note}</div>
          </div>
          <div className="row-actions">
            <button className="btn btn-small" onClick={() => api.maintenanceDone(m.key).then(load).catch(setError)}>
              {m.overdue ? "Overdue — done" : "Done"}
            </button>
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Posting a notice. Three fields, because a notice is three things: a title, the notice itself,
 * and who is standing behind it. Everything else a noticeboard usually grows — versions,
 * acknowledgements, expiry, categories, who it targets — was deliberately not built.
 *
 * WHAT THIS BUTTON ACTUALLY DOES, which is the reason it is worth having: the text typed here is
 * read by `queue/consumer.ts` `buildPrompt` on the next employee run, cloud or Mac, with no deploy
 * in between.
 */
function NoticeComposer({ onPosted }: { onPosted: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [author, setAuthor] = useState("Sequoia Taylor");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function postIt() {
    setBusy(true); setError(null);
    try {
      await api.postFirmNotice({ title, body, author });
      setTitle(""); setBody("");
      onPosted();
    } catch (e) { setError(e); } finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <ErrorNotice error={error} onDismiss={() => setError(null)} />
      <label className="field"><span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="field"><span>The notice — plain language an employee can act on</span>
        <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <label className="field"><span>Posted by</span>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} /></label>
      <button className="btn" style={{ width: "100%" }}
              disabled={busy || !title.trim() || !body.trim() || !author.trim()}
              onClick={postIt}>
        Post it to the firm
      </button>
    </div>
  );
}

/**
 * "USE OPENAI FIRST FOR EVERYTHING (SAVES CLAUDE USAGE)" (owner, 24 Oct 2026). On: every job that runs
 * on her subscription seats tries OpenAI's seat before Claude's. Off: each job's own order. The daily
 * briefing is OpenAI first either way. The switch is read in one place (duties/seatOrder.ts).
 */
function OpenAiFirst(_props: { onError: (e: unknown) => void }) {
  // Superseded by her call of 3 Nov 2026 (src/shared/boss/aiRoles.mjs): Codex does the work, Claude
  // plans and reviews, so there is no order left to switch.
  return (
    <>
      <p className="eyebrow">Which AI does the work</p>
      <div className="row" data-testid="openai-first">
        <div className="row-main">
          <div className="row-title">Codex does the work; Claude plans and reviews</div>
          <div className="row-sub">Your call, 3 November. When Codex is out of usage the work waits for it to reset; it never moves to Claude.</div>
        </div>
      </div>
    </>
  );
}

/* ─── Models for each job (owner approved, 4 Nov 2026) ─────────────────────── */

const TIER_WORDS: Record<string, string> = { fast: "Fast (any)", general: "Good writer", frontier: "Strongest only" };
const NO_MODEL_WORDS: Record<string, string> = { stop: "Stop and tell me", skip: "Skip it this time" };

/**
 * ONE ROW PER JOB, FOUR PULL-DOWNS: which model (or any), paid models or free only, the weakest kind
 * allowed, and what happens when none fits. The seeded choice reads "(Default)". Plain names only:
 * no model or job ids on screen. Stacked fields, full width, so it reads at 390 px.
 */
function JobModels({ onError }: { onError: (e: unknown) => void }) {
  const [data, setData] = useState<any>(null);
  const load = () => { api.jobPolicies().then(setData).catch(onError); };
  useEffect(load, []);
  if (!data) return null;
  const jobs: any[] = asList(data.jobs);
  const models: any[] = asList(data.models);
  const save = async (job: string, body: unknown) => {
    try { await api.setJobPolicy(job, body); load(); } catch (e) { onError(e); }
  };
  const mark = (on: boolean) => (on ? " (Default)" : "");
  return (
    <>
      <p className="eyebrow">Models for each job</p>
      {jobs.map((j) => {
        const d = j.default ?? {};
        const pick = j.allowed_model_ids.length === 1 ? j.allowed_model_ids[0] : j.allowed_model_ids.length ? "__list" : "__any";
        return (
          <div className="panel" key={j.job_key} data-testid="job-models">
            <div className="row-title">
              {j.label}
              {j.is_default && <span className="pill">Default</span>}
            </div>
            <label className="field"><span>Model</span>
              <select value={pick} onChange={(e) => save(j.job_key, { allowed_model_ids: e.target.value === "__any" ? [] : [e.target.value] })}>
                <option value="__any">Any model that fits{mark((d.allowed_model_ids ?? []).length === 0)}</option>
                {pick === "__list" && <option value="__list">{j.allowed_model_ids.length} chosen models</option>}
                {models.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
              </select>
            </label>
            <label className="field"><span>Paid models</span>
              <select value={String(j.paid_allowed)} onChange={(e) => save(j.job_key, { paid_allowed: Number(e.target.value) })}>
                <option value="1">Allowed{mark(d.paid_allowed === 1)}</option>
                <option value="0">Free only{mark(d.paid_allowed === 0)}</option>
              </select>
            </label>
            <label className="field"><span>Weakest model allowed</span>
              <select value={j.min_capability_tier} onChange={(e) => save(j.job_key, { min_capability_tier: e.target.value })}>
                {["fast", "general", "frontier"].map((t) => <option key={t} value={t}>{TIER_WORDS[t]}{mark(d.min_capability_tier === t)}</option>)}
              </select>
            </label>
            <label className="field"><span>When no model fits</span>
              <select value={j.on_no_model} onChange={(e) => save(j.job_key, { on_no_model: e.target.value })}>
                {["stop", "skip"].map((t) => <option key={t} value={t}>{NO_MODEL_WORDS[t]}{mark(d.on_no_model === t)}</option>)}
              </select>
            </label>
            {!j.is_default && <button className="btn" style={{ width: "100%" }} onClick={() => save(j.job_key, { reset: true })}>Back to default</button>}
          </div>
        );
      })}
    </>
  );
}
