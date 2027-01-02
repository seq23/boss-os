/**
 * THE VOICE DOOR (agents/simoneVoice.ts). POST / takes the Siri key and nothing else: `text` adds an ask,
 * `answer` reads out the answer to one (agents/simoneVoice.ts); every other path here
 * takes her signed-in session (index.ts lets only that one POST past the gate). Every answer to POST carries `say`, the
 * sentence the shortcut speaks, so "Saved" is never the phone's own guess.
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Env, Vars } from "../env";
import { AppError, ok } from "../lib/http";
import {
  VOICE_MAX_CHARS, answerAloud, lateAnswer, makeVoiceKey, recentVoiceAsks, turnOffVoiceKey, voiceAskId, voiceKeyOk, voiceKeyStatus, voiceReceipt,
} from "../agents/simoneVoice";
import { listVoiceNoted, settleVoiceNote } from "../agents/simoneAsks";
import { fileVoiceAsk } from "../agents/simone";

export const simoneVoice = new Hono<{ Bindings: Env; Variables: Vars }>();
export const SIMONE_VOICE_PATH = "/api/simone/voice";

/** One request waits this long for an answer; the shortcut asks a few times. */
const ANSWER_WAIT_MS = 24_000;

const TOO_LONG = "Not saved. That was too long. Say it in a few sentences, or type it in Tell Simone.";
const NOT_REACHED = "Not saved. Boss OS could not save that. Try again, or type it in Tell Simone.";
const REFUSED = {
  conflict: ["Not saved. That did not match the ask already on file. Say it again.", 409],
  capped: [`Not saved. Too many asks by voice this hour. Type it in Tell Simone, or try later.`, 429],
  unsaved: [NOT_REACHED, 503],
} as const;

simoneVoice.post("/", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ ok: false, say: TOO_LONG }, 413) }), async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    if (!await voiceKeyOk(c.env.DB, c.req.header("authorization"))) {
      return c.json({ ok: false, say: "Not saved. This Siri key does not work. Make a new one in Boss OS Settings." }, 401);
    }
    const body = await c.req.json<{ text?: unknown; id?: unknown; answer?: unknown }>().catch(() => null);
    if (typeof body?.answer === "string") {
      // The ask is already saved by now, so a failure here never says "Not saved".
      const answer = await (body.answer === "late" ? lateAnswer(c.env.DB) : answerAloud(c.env.DB, body.answer.slice(0, 100), ANSWER_WAIT_MS))
        .catch(() => body.answer === "late" ? null : "I could not read the answer just now. It will be in Tell Simone.");
      // No `say` at all when there is nothing to read: that is what the shortcut checks for.
      return c.json(answer ? { ok: true, say: answer } : { ok: true });
    }
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) return c.json({ ok: false, say: "Not saved. I did not hear anything." }, 400);
    if (text.length > VOICE_MAX_CHARS) return c.json({ ok: false, say: TOO_LONG }, 413);
    const id = typeof body?.id === "string" && body.id.length <= 100 ? body.id : undefined;
    const filed = await fileVoiceAsk(c.env, { body: text, id });
    if (filed !== "saved" && filed !== "already") {
      const [say, status] = REFUSED[filed];
      return c.json({ ok: false, say }, status);
    }
    const ask = await voiceAskId(c.env.DB, text).catch(() => null);
    return c.json({ ok: true, say: await voiceReceipt(c.env, text, filed === "already"), ...(ask ? { id: ask } : {}) }, filed === "saved" ? 201 : 200);
  } catch (error) {
    console.error("simone voice", error instanceof Error ? error.message : String(error));
    return c.json({ ok: false, say: NOT_REACHED }, 503);
  }
});

simoneVoice.get("/key", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, await voiceKeyStatus(c.env.DB));
});

simoneVoice.post("/key", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, { key: await makeVoiceKey(c.env.DB) }, 201);
});

simoneVoice.delete("/key", async (c) => {
  c.header("Cache-Control", "no-store");
  await turnOffVoiceKey(c.env.DB);
  return ok(c, await voiceKeyStatus(c.env.DB));
});

simoneVoice.get("/asks", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, { asks: await recentVoiceAsks(c.env.DB), noted: await listVoiceNoted(c.env.DB) });
});

for (const action of ["confirm", "close"] as const) {
  simoneVoice.post(`/asks/:id/${action}`, async (c) => {
    c.header("Cache-Control", "no-store");
    const settled = await settleVoiceNote(c.env.DB, { id: c.req.param("id"), action });
    if (!settled.ok) throw new AppError(404, settled.code, "That note is not there any more.");
    return ok(c, { state: settled.state, changed: settled.changed });
  });
}
