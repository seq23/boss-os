import { CLAUDE_API_POOL, claudeApiCents } from "../../../shared/models/chains.mjs";
import { ledgerMonth } from "../../../shared/models/ledger.mjs";
import { claudeApiGate, recordClaudeApiSpend } from "./modelLedger.ts";
import { ProviderCallError, statusIsRetryable, type ProviderAdapter } from "./types";

/** The pool key this Worker's ANTHROPIC_API_KEY is (chains.json claudeApiPool.keys.seq.secret). */
const WORKER_KEY = "seq";

/** An answer cut at the limit or refused: asked again it is the same and is billed again, so a caller never retries it. */
export const CLAUDE_API_CUT = "CLAUDE_API_CUT";

/**
 * Anthropic's billing refusal (a 400 invalid_request_error whose message is about the credit balance), read from the
 * error object the API documents; anything else is an ordinary error. Exported for its test.
 */
export function creditOut(status: number, body: string): boolean {
  if (status !== 400) return false;
  try {
    const e = (JSON.parse(body) as { error?: { type?: string; message?: string } })?.error;
    return e?.type === "invalid_request_error" && /credit balance/i.test(String(e?.message ?? ""));
  } catch { return false; }
}

/** Room for the model's own thinking on top of the answer the caller asked for. Only tokens used are billed. */
const THINKING_ALLOWANCE = 4096;

/**
 * The caller's shape in the form Claude's JSON outputs accept: every object closed, and no number or list limits (a 400
 * there). The limits still hold: each reader checks its own values. Property names are never touched. Pure.
 */
export function claudeSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(claudeSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "uniqueItems"].includes(k)) continue;
    if (k === "minItems" && Number(v) > 1) { out[k] = 1; continue; }
    if (k === "enum" || k === "const" || k === "required" || k === "default") { out[k] = v; continue; }
    out[k] = k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([name, shape]) => [name, claudeSchema(shape)])) : claudeSchema(v);
  }
  if (out.properties) out.additionalProperties = false;
  return out;
}

/**
 * Anthropic, called directly.
 *
 * ─── Why direct rather than through OpenRouter ─────────────────────────────
 *
 * OpenRouter is already wired and is the better trade for utility work: one key, trivial model
 * switching, and free variants that make routine calls genuinely $0. It is the WRONG trade for the
 * one route this adapter exists to serve. Coaching is the conversation carrying her interior life,
 * and `coaching/run.ts` is built around minimising who sees those words — an intermediary is
 * precisely the thing that design is spending effort to avoid. So: OpenRouter for cheap work,
 * direct for the one route where the party list matters.
 *
 * ─── One host, one path ────────────────────────────────────────────────────
 *
 * The base URL is a constant in `backends.ts` and never read from a request body, which is what
 * keeps the egress allowlist honest. Same rule as every other adapter here.
 *
 * ─── The shape difference that matters ─────────────────────────────────────
 *
 * Anthropic's Messages API takes the system prompt as a TOP-LEVEL FIELD rather than as the first
 * message. Passing it as a `system`-role message would not error — it would be rejected as an
 * invalid role, or worse, silently treated as user text — so the split happens here rather than
 * being left to whoever calls this next.
 */
export const anthropic: ProviderAdapter = {
  id: "prv_anthropic",
  async complete(req, ctx) {
    if (!ctx.apiKey) {
      /*
       * A NAMED STOP, NOT A FALLBACK. She approved a specific backend; if its key is absent the
       * honest outcome is a refusal she can read and act on. Quietly answering from something else
       * would mean a different party read her words than the one she consented to, which is the
       * same consent defect as a button naming a provider that is not the one serving.
       */
      throw new ProviderCallError("ANTHROPIC_API_KEY is not in this Worker's environment", null, false);
    }

    /*
     * THE CAP (her words 4 Dec 2026: "claude api fallback is last resort but cap it"). No ledger, a model with no
     * price, a ledger that cannot be read, or the month at its cap: refused before any request.
     */
    const ledger = ctx.claudeApiLedger;
    if (!ledger) throw new ProviderCallError("NAMED STOP [CLAUDE_API_LEDGER_UNREAD] this call path writes no Claude API ledger, so it never spends on the API", null, false);
    if (claudeApiCents(req.modelSlug, 0, 0) === null) throw new ProviderCallError(`NAMED STOP [CLAUDE_API_UNPRICED] ${req.modelSlug} has no price in chains.json, so its spend could not be counted`, null, false);
    // The Worker holds only her own key (ANTHROPIC_API_KEY), so it asks the pool as Boss OS: the West Peek key is
    // never chosen for it, and a gate that named any other key is refused rather than spent on the wrong ledger.
    const gate = await claudeApiGate(ledger.db, Date.now(), "boss-os");
    if (!gate.allow) throw new ProviderCallError(gate.line, null, false);
    if (gate.key !== WORKER_KEY) throw new ProviderCallError(`NAMED STOP [${CLAUDE_API_POOL.unreachable}] the pool chose ${String(gate.key)}, which this Worker does not hold`, null, false);

    const system = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const messages = req.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));

    const res = await fetch(`${ctx.baseUrl}/messages`, {
      method: "POST",
      // The call is abandoned when the router's deadline fires; see deadlines.ts.
      signal: req.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": ctx.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: req.modelSlug,
        // These models think before they answer, and thinking counts against max_tokens, so it gets its own room on top.
        max_tokens: req.maxOutputTokens + THINKING_ALLOWANCE,
        ...(system ? { system } : {}),
        messages,
        // Least thinking, and the answer as JSON in the asked shape (types.ts `json`). A forced tool and `temperature` are
        // both a 400 on Claude 5.5 and later, so every shaped read on this lane was refused (found 2 Jan 2027).
        output_config: { effort: "low", ...(req.json ? { format: { type: "json_schema", schema: claudeSchema(req.json.schema) } } : {}) },
      }),
    });

    if (!res.ok) {
      const detail = await res.text();
      // Anthropic's own "credit balance is too low" refusal: this key is out of credit for the month. Written to the
      // ledger (a 0-cent CLAUDE_API_CREDIT_OUT row) so every gate, here and in West Peek OS, moves off it at once.
      if (creditOut(res.status, detail)) {
        await recordClaudeApiSpend(ledger.db, [{
          id: `credit-out:${WORKER_KEY}:${ledgerMonth(Date.now(), WORKER_KEY)}`, at: Date.now(), source: "worker", caller: ledger.caller,
          model: req.modelSlug, cents: 0, key: WORKER_KEY, stop: CLAUDE_API_POOL.creditStop,
        }]).catch((e) => console.error(`model ledger: the credit-out row was not written (${String((e as Error)?.message ?? e).slice(0, 120)})`));
        throw new ProviderCallError(`NAMED STOP [${CLAUDE_API_POOL.creditStop}] Anthropic says the Claude API key has no credit left this month`, res.status, false);
      }
      throw new ProviderCallError(
        `Anthropic returned ${res.status}: ${detail.slice(0, 300)}`,
        res.status,
        statusIsRetryable(res.status),
      );
    }

    const json = (await res.json()) as any;
    // Spent once the API answered: written before the answer is judged, so an empty reply is still counted.
    const inTokens = Number(json?.usage?.input_tokens ?? 0), outTokens = Number(json?.usage?.output_tokens ?? 0);
    await recordClaudeApiSpend(ledger.db, [{
      id: typeof json?.id === "string" && /^[\w.:-]{8,120}$/.test(json.id) ? json.id : `worker:${crypto.randomUUID()}`,
      at: Date.now(), source: "worker", caller: ledger.caller, kind: ledger.kind ?? null, model: req.modelSlug,
      inTokens, outTokens, cents: claudeApiCents(req.modelSlug, inTokens, outTokens) ?? 0, key: WORKER_KEY,
    }]).catch((e) => console.error(`model ledger: the Claude API spend was not written (${String((e as Error)?.message ?? e).slice(0, 120)})`));
    const text = (json?.content ?? [])
      .filter((b: any) => b?.type === "text")
      .map((b: any) => b.text)
      .join("");
    // A refusal, or an answer cut at the limit, is never read as the asked shape.
    if (req.json && json?.stop_reason && json.stop_reason !== "end_turn") {
      throw new ProviderCallError(`[${CLAUDE_API_CUT}] Anthropic stopped before finishing the answer (${String(json.stop_reason).slice(0, 40)})`, null, false);
    }
    // An empty completion reported as a success hands the caller a blank reply labelled as an
    // answer, which on this route is a coach that said nothing while appearing to have spoken.
    if (!text) {
      throw new ProviderCallError("Anthropic answered with no text content", null, false);
    }
    return { text, inTokens, outTokens };
  },
};

/**
 * Is this key alive? A GET of the model list: free, no tokens, nothing of hers in it. Used by the
 * credential register (today/workerCredentialProbes.ts), which may not name a vendor host itself.
 */
export async function probeAnthropicKey(baseUrl: string, apiKey: string): Promise<number> {
  const res = await fetch(`${baseUrl}/models?limit=1`, { headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" } });
  return res.status;
}
