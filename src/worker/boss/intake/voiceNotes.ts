/**
 * A VOICE NOTE IS HER WORDS (15 Nov 2026, the West Peek OS #443 rule brought to Boss OS).
 *
 * An email to Boss OS with a recording attached ("New Recording 4.m4a") was read for its typed text
 * only: the recording was skipped without a word, and the job was worked from whatever she typed
 * around it, or from nothing. Each recording is now transcribed on the Worker's own Workers AI
 * binding (Whisper; the audio never leaves Cloudflare, no key, no egress) and its words join her own.
 * One that cannot be heard (no binding, the model refused, too big) is a NAMED STOP said in the reply
 * and on the job: never silence.
 */

export const VOICE_NOTE_STOP = "VOICE_NOTE_NOT_TRANSCRIBED";

export interface VoiceNotes {
  heard: Array<{ filename: string; text: string }>;
  failed: Array<{ filename: string; reason: string }>;
}

/** Her typed words, then each recording's words, labelled. Pure. */
export function withVoiceNotes(written: string, heard: VoiceNotes["heard"]): string {
  if (!heard.length) return written;
  return [written.trim(), ...heard.map((h) => `Voice note (${h.filename}), her words transcribed:\n${h.text}`)].filter(Boolean).join("\n\n");
}

/** Plain-English notice for each recording that could not be heard, one line each. Pure. */
export function unheardLines(failed: VoiceNotes["failed"]): string[] {
  return failed.map((f) => `Your voice note (${f.filename}) couldn't be transcribed (${f.reason}), so its words aren't included yet. Reply with what it said and I'll add it to the same request.`);
}

/**
 * The line her reply carries when Simone heard a voice note through `read_mail_material` (her follow-up list, 15 Dec 2026):
 * the words below were transcribed from audio, so she can tell a mis-hearing from a mis-read. Pure.
 */
export function voiceHeardLine(count: number): string {
  return count === 1 ? "I heard this from your voice note." : `I heard this from your ${count} voice notes.`;
}
