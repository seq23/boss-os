import { ACCOUNTS_PLAN, type AccountsPlan } from "@shared/boss/growth/accountsPlan.mjs";

/**
 * HER ACCOUNTS (her yes 5 Dec 2026), on Noelle's page (Team → Noelle): which accounts stay active, who keeps
 * each up, what goes quiet, what is not on social and the persona's rules. It renders accountsPlan.json and
 * nothing else; `npm run accounts:check` holds that file to the brain line. On a phone each row is a card.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-05" → "5 Dec 2026" (no Date: a date-only string parses as UTC). */
export const dayWords = (d: string) => { const [y, m = 1, day] = d.split("-").map(Number); return `${day} ${MONTHS[m - 1]} ${y}`; };

export function HerAccounts({ plan = ACCOUNTS_PLAN }: { plan?: AccountsPlan }) {
  return (
    <section id="her-accounts" className="panel" data-testid="her-accounts" aria-label="Her accounts">
      <p className="row-title" style={{ marginTop: 0 }}>Her accounts</p>
      <p className="row-sub">Fewer accounts to keep up. Your yes, {dayWords(plan.decided)}: “{plan.words}”.</p>
      <table className="brain-table phone-cards" data-testid="her-accounts-table">
        <thead><tr><th>Account</th><th>Where</th><th>What it posts</th><th>Who keeps it up</th></tr></thead>
        <tbody>
          {plan.active.map((r, i) => (
            <tr key={i} data-testid="account-row">
              <td data-label="Account"><b>{r.account}</b></td>
              <td data-label="Where">{r.where}</td>
              <td data-label="What it posts">{r.posts}</td>
              <td data-label="Who keeps it up">{r.keeps}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="row-sub" data-testid="her-accounts-quiet"><b>Going quiet:</b> {plan.quiet.text}</p>
      <p className="row-sub" data-testid="her-accounts-not"><b>Not on social:</b> {plan.notOnSocial.text}</p>
      <p className="row-sub" data-testid="her-accounts-rules"><b>Persona rules:</b> {plan.rules.text}</p>
      <a className="row-sub" data-testid="her-accounts-full" href={plan.fullPlan} target="_blank" rel="noopener noreferrer">The full plan, on Noelle's page ›</a>
    </section>
  );
}
