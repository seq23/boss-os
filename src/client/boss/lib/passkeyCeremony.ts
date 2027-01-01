/**
 * The two passkey prompts, and nothing else. https://simplewebauthn.dev/docs/packages/browser
 * The library does the WebAuthn work; the Worker checks what comes back.
 */
import {
  bufferToBase64URLString, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/browser";

export type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON };

/** Her tap, as the header value the Worker reads. */
export async function signTap(optionsJSON: PublicKeyCredentialRequestOptionsJSON): Promise<string> {
  const response = await startAuthentication({ optionsJSON });
  return bufferToBase64URLString(new TextEncoder().encode(JSON.stringify(response)).buffer);
}

export const makePasskey = (optionsJSON: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON> =>
  startRegistration({ optionsJSON });

/** A prompt that did not finish, in words she can act on. Nothing has been sent when this happens. */
export function promptFailed(error: unknown): { message: string; hint: string } {
  const name = error instanceof Error ? error.name : "";
  if (name === "InvalidStateError") return { message: "This device already has your passkey", hint: "Nothing was changed. You can use it as it is." };
  if (name === "NotAllowedError" || name === "AbortError") return { message: "The passkey check was cancelled or timed out", hint: "Nothing was changed. Tap again to try." };
  return { message: "This browser could not use a passkey", hint: "Nothing was changed. Open Boss OS in Safari or Chrome on your phone and try again." };
}
