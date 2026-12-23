import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAloud, SILENCE_MS, speechSupport, startListening, VOICE_NOTES } from "../src/client/boss/lib/voice";

/** A window with a recognizer the test drives. `local` gives it on-device listening (`processLocally`). */
function fakeWindow(opts: { local?: boolean; vendor?: string; ua?: string; status?: string; installs?: boolean } = {}) {
  const log: any[] = [];
  class R {
    onresult: any; onerror: any; onend: any; lang = ""; continuous = true; interimResults = false;
    start() { log.push(this); }
    abort() {}
  }
  if (opts.local) {
    Object.defineProperty(R.prototype, "processLocally", { writable: true, value: false });
    Object.assign(R, { available: async () => opts.status ?? "available", install: async () => opts.installs ?? false });
  }
  const win = {
    SpeechRecognition: R, navigator: { vendor: opts.vendor ?? "Google Inc.", userAgent: opts.ua ?? "Chrome" },
    speechSynthesis: { cancel: vi.fn() },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: any) => clearTimeout(t),
  };
  return { win, log };
}
const listen = (win: unknown) => {
  const done = vi.fn();
  const stop = startListening(win, { onHearing: () => {}, onDone: done });
  return { done, stop };
};
const result = (words: string, isFinal = true) => ({ resultIndex: 0, results: [Object.assign([{ transcript: words }], { isFinal })] });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("Speak", () => {
  it("is offered only on the device or through Safari's own dictation", () => {
    expect(speechSupport(fakeWindow({ local: true }).win)).toBe("device");
    expect(speechSupport(fakeWindow({ vendor: "Apple Computer, Inc.", ua: "Safari" }).win)).toBe("safari");
    expect(speechSupport(fakeWindow().win)).toBeNull();
    expect(speechSupport(fakeWindow({ vendor: "Apple Computer, Inc.", ua: "CriOS" }).win)).toBeNull();
    expect(speechSupport({})).toBeNull();
  });

  it("keeps the audio on the device, stops any reading first, and hands back what it heard once", async () => {
    const { win, log } = fakeWindow({ local: true });
    const { done } = listen(win);
    expect(win.speechSynthesis.cancel).toHaveBeenCalled();
    await tick();
    expect(log[0].processLocally).toBe(true);
    log[0].onresult(result("call the printer Friday"));
    log[0].onend();
    log[0].onend();
    expect(done.mock.calls).toEqual([["call the printer Friday", null]]);
  });

  it("says why when the microphone is refused, and when nothing is heard", async () => {
    const refused = fakeWindow({ local: true });
    const a = listen(refused.win);
    await tick();
    refused.log[0].onerror({ error: "not-allowed" });
    expect(a.done.mock.calls).toEqual([["", VOICE_NOTES.refused]]);

    // Safari can go deaf without a word: our own timer ends it.
    const deaf = fakeWindow({ local: true });
    const b = listen(deaf.win);
    await tick(SILENCE_MS - 1);
    expect(b.done).not.toHaveBeenCalled();
    await tick(1);
    expect(b.done.mock.calls).toEqual([["", VOICE_NOTES.silent]]);

    const half = fakeWindow({ local: true });
    const c = listen(half.win);
    await tick();
    half.log[0].onresult(result("call the printer", false));
    await tick(SILENCE_MS);
    expect(c.done.mock.calls).toEqual([["call the printer", null]]);
  });

  it("does not start when on-device listening cannot be set up", async () => {
    const { win, log } = fakeWindow({ local: true, status: "downloadable", installs: false });
    const { done } = listen(win);
    await tick();
    expect(log).toEqual([]);
    expect(done.mock.calls).toEqual([["", VOICE_NOTES.setup]]);
  });
});

describe("Read aloud", () => {
  const reader = (voices: { localService: boolean; lang: string }[]) => {
    const speak = vi.fn();
    class U { voice: unknown; constructor(public text: string) {} }
    return { speak, win: { navigator: { vendor: "Google Inc.", userAgent: "Chrome" }, speechSynthesis: { getVoices: () => voices, speak, cancel: vi.fn() }, SpeechSynthesisUtterance: U } };
  };
  it("uses a voice on the device and reads a link as words", () => {
    const local = { localService: true, lang: "en-US" };
    const { win, speak } = reader([{ localService: false, lang: "en-US" }, local]);
    expect(readAloud(win, "See https://example.com/x now", () => {})).toBeNull();
    expect(speak.mock.calls[0]![0]).toMatchObject({ text: "See a link now", voice: local });
  });
  it("sends her words to no browser maker's voice", () => {
    for (const voices of [[{ localService: false, lang: "en-US" }], []]) {
      const { win, speak } = reader(voices);
      expect(readAloud(win, "private", () => {})).toBeTruthy();
      expect(speak).not.toHaveBeenCalled();
    }
    // Safari is allowed to read before its voice list arrives, never with a voice that is not on the phone.
    const { win, speak } = reader([{ localService: false, lang: "en-US" }]);
    win.navigator = { vendor: "Apple Computer, Inc.", userAgent: "Safari" };
    expect(readAloud(win, "private", () => {})).toBe(VOICE_NOTES.awayVoice);
    expect(speak).not.toHaveBeenCalled();
  });
});
