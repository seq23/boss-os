/**
 * SPEAK AND READ ALOUD in Tell Simone. The browser does both; no audio and no recording reaches Boss OS.
 * Every function takes the window it works on, so a stand-in recognizer can prove heard, refused, unsupported and silent.
 *
 * Speak is offered only where the words stay on the device or go to Apple's own dictation: a browser with
 * `processLocally` (set to true, so it may not send audio away), or Safari. Anywhere else the keyboard's microphone
 * is the answer. Safari can go deaf on a second listen without saying so (WebKit bug 321436), hence our own timer.
 */
export const SILENCE_MS = 8_000;
export const KEYBOARD_HINT = "use the microphone on your keyboard";
export const VOICE_NOTES = {
  refused: `The microphone is not allowed for this page. Allow it in your browser settings, or ${KEYBOARD_HINT}.`,
  silent: `I did not hear anything. Tap Speak to try again, or ${KEYBOARD_HINT}.`,
  failed: `Listening stopped. Tap Speak to try again, or ${KEYBOARD_HINT}.`,
  setup: `This browser could not set up listening on this device. Instead, ${KEYBOARD_HINT}.`,
  notReady: "Reading is not ready yet. Tap Read aloud again.",
  awayVoice: "Read aloud is off here: this browser only reads by sending the words to its maker.",
} as const;

type Win = any;

const recognizer = (win: Win) => win?.SpeechRecognition ?? win?.webkitSpeechRecognition ?? null;
const isSafari = (win: Win) => win?.navigator?.vendor === "Apple Computer, Inc."
  && !/CriOS|FxiOS|EdgiOS/.test(String(win?.navigator?.userAgent ?? ""));

export function speechSupport(win: Win): "device" | "safari" | null {
  const R = recognizer(win);
  if (!R) return null;
  if ("processLocally" in R.prototype) return "device";
  return isSafari(win) ? "safari" : null;
}

/**
 * One listen. `onHearing` shows words as they arrive; `onDone` is called exactly once with what was heard (may be
 * empty) and, when nothing usable came, the sentence to show. Returns the Stop button.
 */
export function startListening(win: Win, on: { onHearing: (words: string) => void; onDone: (words: string, note: string | null) => void }): () => void {
  const mode = speechSupport(win);
  let done = false;
  let rec: any = null;
  let timer: any;
  let final = "";
  let interim = "";
  const heard = () => `${final} ${interim}`.replace(/\s+/g, " ").trim();
  const finish = (note: string | null) => {
    if (done) return;
    done = true;
    win.clearTimeout(timer);
    try { rec?.abort(); } catch { /* already stopped */ }
    const words = heard();
    on.onDone(words, note ?? (words ? null : VOICE_NOTES.silent));
  };
  const waitForWords = () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(() => finish(null), SILENCE_MS);
  };

  async function begin() {
    const R = recognizer(win);
    if (!mode) return finish(VOICE_NOTES.setup);
    // Playing speech can stop the next listen from hearing anything.
    win.speechSynthesis?.cancel();
    if (mode === "device" && R.available) {
      const want = { langs: ["en-US"], processLocally: true };
      if (await R.available(want) !== "available" && !(R.install && await R.install(want))) return finish(VOICE_NOTES.setup);
    }
    if (done) return;
    rec = new R();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    if (mode === "device") rec.processLocally = true;
    rec.onresult = (event: any) => {
      interim = "";
      for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) final = `${final} ${result[0].transcript}`;
        else interim = `${interim} ${result[0].transcript}`;
      }
      waitForWords();
      on.onHearing(heard());
    };
    rec.onerror = (event: any) => finish(
      event.error === "not-allowed" || event.error === "service-not-allowed" ? VOICE_NOTES.refused
        : event.error === "no-speech" || event.error === "aborted" ? null
          : event.error === "language-not-supported" ? VOICE_NOTES.setup : VOICE_NOTES.failed,
    );
    rec.onend = () => finish(null);
    waitForWords();
    rec.start();
  }
  void begin().catch(() => finish(VOICE_NOTES.failed));
  return () => finish(null);
}

export const canReadAloud = (win: Win): boolean => !!win?.speechSynthesis && !!win?.SpeechSynthesisUtterance;

/** Reads with a voice that lives on the device. Returns the sentence to show when it will not read, else null. */
export function readAloud(win: Win, text: string, onDone: () => void): string | null {
  const synth = win.speechSynthesis;
  const voices: any[] = synth.getVoices?.() ?? [];
  const local = voices.find((v) => v.localService && String(v.lang).startsWith("en"));
  // Fail closed: her words never go to a browser maker's server to be read back.
  if (!local && voices.length) return VOICE_NOTES.awayVoice;
  if (!local && !isSafari(win)) return VOICE_NOTES.notReady;
  synth.cancel();
  const utterance = new win.SpeechSynthesisUtterance(text.replace(/https?:\/\/\S+/g, "a link"));
  utterance.lang = "en-US";
  if (local) utterance.voice = local;
  utterance.onend = utterance.onerror = onDone;
  synth.speak(utterance);
  return null;
}

export const stopReading = (win: Win): void => { win?.speechSynthesis?.cancel(); };
