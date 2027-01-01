/**
 * boss-os-grader: the outside grader Worker (agents plan p0-grader). No model, no Google token, no mailbox but its own
 * Email Routing address, and no HTTP surface: nothing an agent can call changes its book.
 */
import { DurableObject } from "cloudflare:workers";
import { receive, tick, type BossDoor, type Door } from "./book";

interface GraderEnv {
  BOOK: DurableObjectNamespace<GraderBook>;
  BOSS: BossDoor;
  WPOS?: Door;
  PHASE_SWITCH: string;
  FORCE_RED?: string;
}

/** The one object that holds the book. */
export class GraderBook extends DurableObject<GraderEnv> {
  private store = {
    get: <T>(key: string) => this.ctx.storage.get<T>(key),
    put: (key: string, value: unknown) => this.ctx.storage.put(key, value),
    delete: (key: string) => this.ctx.storage.delete(key),
  };
  private ticking: Promise<void> | null = null;

  tick(now: number): Promise<void> {
    // Ticks never overlap. A mail writes its own key, so it is not held behind a slow tick.
    this.ticking ??= tick({ store: this.store, boss: this.env.BOSS, wp: this.env.WPOS, phaseSwitch: this.env.PHASE_SWITCH, forceRed: this.env.FORCE_RED }, now)
      .finally(() => { this.ticking = null; });
    return this.ticking;
  }

  receive(mail: { to: string; subject: string }, now: number): Promise<boolean> {
    return receive(this.store, mail, now);
  }
}

const book = (env: GraderEnv) => env.BOOK.get(env.BOOK.idFromName("book"));

export default {
  async email(message: ForwardableEmailMessage, env: GraderEnv): Promise<void> {
    // Only the address and the subject are read. The body is never touched, so there is nothing to keep.
    const accepted = await book(env).receive({ to: message.to, subject: message.headers.get("subject") ?? "" }, Date.now());
    if (!accepted) message.setReject("Not accepted");
  },
  async scheduled(event: ScheduledController, env: GraderEnv): Promise<void> {
    await book(env).tick(event.scheduledTime);
  },
} satisfies ExportedHandler<GraderEnv>;
