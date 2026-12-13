#!/usr/bin/env node
/**
 * NOELLE'S P&P STUDIO WRITE/MANAGE CLIENT (8 Dec 2026; owner's words: "she needs full ownership
 * of pnp studio read only si stupid here --- she needs to add to it and do all the things so i
 * dont have to").
 *
 * Runs OUTSIDE Noelle's sandbox, started by her broker (scripts/ops/noelle-broker.mjs, verb
 * `pnp-studio`, under `npm run --silent vault:run`), so `NOELLE_STUDIO_TOKEN` never enters her
 * sandbox and is attached only on the broker side.
 *
 *   noelle-tool pnp-studio <GET|POST|PATCH|DELETE> <path> [json-body]
 *
 * Hard boundaries (fail closed):
 *   - Hardcoded base URL: https://pnpstudio.spryexecutiveos.com ONLY (never Sheila, Mercedes, or Hadiyah).
 *   - Methods: GET, POST, PATCH, DELETE only.
 *   - Paths: /api/... only; refuses /api/auth, /api/auth/*, any `..` traversal (raw or encoded),
 *     backslashes, protocol-relative //, or foreign origins.
 *   - Token: NOELLE_STUDIO_TOKEN required and >= 32 characters; never logged or echoed in responses.
 */
import { pathToFileURL } from "node:url";

export const PNP_STUDIO_ORIGIN = "https://pnpstudio.spryexecutiveos.com";
export const PNP_STUDIO_HOST = "pnpstudio.spryexecutiveos.com";
export const PNP_STUDIO_METHODS = Object.freeze(["GET", "POST", "PATCH", "DELETE"]);
export const MIN_TOKEN_LENGTH = 32;
export const RESPONSE_MAX = 60_000;

const stopLine = (code, why) => `NAMED STOP [${code}] ${why}\nOUTPUT 0`;

/** Redact the bearer token if it ever appears in an error or response payload. */
export function redactToken(text, token) {
  const s = String(text ?? "");
  if (!token) return s;
  return s.split(token).join("[REDACTED]");
}

/**
 * Validate { method, path, body } before any request runs.
 * Returns null when valid, or a plain refusal reason string when invalid. Pure.
 */
export function pnpStudioProblem(method, path, body) {
  const m = typeof method === "string" ? method.trim().toUpperCase() : "";
  if (!PNP_STUDIO_METHODS.includes(m)) {
    return `method must be one of ${PNP_STUDIO_METHODS.join(", ")}, not "${String(method ?? "").slice(0, 30)}"`;
  }
  if (typeof path !== "string" || !path.length) return "path is required and must start with /api/";
  if (/[\x00-\x20\x7f\\]/.test(path)) return "path must not contain whitespace, control characters, or backslashes";
  if (path.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return "path must be a relative /api/... path, never a full URL";
  if (!path.startsWith("/api/")) return `path must start with /api/, got "${path.slice(0, 80)}"`;

  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return "path contains invalid percent-encoding";
  }
  // Check both raw and decoded paths for traversal or backslashes.
  if (path.includes("..") || decoded.includes("..") || decoded.includes("\\")) {
    return "path traversal (..) is refused";
  }

  let url;
  try {
    url = new URL(path, PNP_STUDIO_ORIGIN);
  } catch {
    return "path could not be parsed as a valid URL path";
  }
  if (url.origin !== PNP_STUDIO_ORIGIN || url.hostname !== PNP_STUDIO_HOST) {
    return `only ${PNP_STUDIO_ORIGIN} is allowed`;
  }
  if (!url.pathname.startsWith("/api/")) {
    return `resolved path must stay under /api/, got "${url.pathname.slice(0, 80)}"`;
  }
  if (/^\/api\/auth(?:\/|$)/i.test(url.pathname) || /^\/api\/auth(?:\/|$)/i.test(decoded.split(/[?#]/)[0])) {
    return "/api/auth/* is refused";
  }
  if (url.pathname.split("/").some((seg) => seg === "..")) {
    return "path traversal (..) is refused";
  }

  if (body !== undefined) {
    if (m === "GET") return "GET requests must not include a body";
    if (typeof body === "string") {
      try {
        JSON.parse(body);
      } catch {
        return "body must be valid JSON";
      }
    } else if (body === null || typeof body !== "object") {
      return "body must be a JSON string or object";
    }
  }
  return null;
}

/**
 * Execute one P&P Studio API request on behalf of Noelle.
 * Fails closed when NOELLE_STUDIO_TOKEN is missing or < 32 chars.
 */
export async function callPnpStudio({ method, path, body }, { env = process.env, fetchImpl = fetch } = {}) {
  const bad = pnpStudioProblem(method, path, body);
  if (bad) return { code: 2, out: stopLine("PNP_STUDIO_REFUSED", bad) };

  const token = String(env.NOELLE_STUDIO_TOKEN ?? "").trim();
  if (!token || token.length < MIN_TOKEN_LENGTH) {
    return {
      code: 2,
      out: stopLine(
        "PNP_STUDIO_NO_TOKEN",
        `NOELLE_STUDIO_TOKEN is missing or shorter than ${MIN_TOKEN_LENGTH} characters (fail closed; set it in the vault)`,
      ),
    };
  }

  const upperMethod = method.trim().toUpperCase();
  const url = new URL(path, PNP_STUDIO_ORIGIN);
  if (url.origin !== PNP_STUDIO_ORIGIN || url.hostname !== PNP_STUDIO_HOST) {
    return { code: 2, out: stopLine("PNP_STUDIO_REFUSED", `only ${PNP_STUDIO_ORIGIN} is allowed`) };
  }

  const payload = body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body));
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    ...(payload !== undefined ? { "Content-Type": "application/json" } : {}),
  };

  try {
    const res = await fetchImpl(url.href, {
      method: upperMethod,
      redirect: "error",
      headers,
      ...(payload !== undefined ? { body: payload } : {}),
    });
    const raw = await res.text().catch(() => "");
    const safe = redactToken(raw, token).slice(0, RESPONSE_MAX);
    if (!res.ok) {
      return {
        code: 2,
        out: `NAMED STOP [PNP_STUDIO_HTTP_${res.status}] ${upperMethod} ${url.pathname} -> ${res.status}${safe ? `\n${safe}` : ""}\nOUTPUT 0`,
      };
    }
    return {
      code: 0,
      out: `${safe ? `${safe}\n` : ""}OUTPUT 1 pnp-studio ${upperMethod} ${url.pathname} (${res.status})`,
    };
  } catch (e) {
    const msg = redactToken(String(e?.message ?? e).slice(0, 300), token);
    return { code: 3, out: stopLine("PNP_STUDIO_FAILED", msg) };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [method, path, body] = process.argv.slice(2);
  const res = await callPnpStudio({ method, path, ...(body !== undefined ? { body } : {}) });
  if (res.out) process.stdout.write(res.out.endsWith("\n") ? res.out : `${res.out}\n`);
  process.exit(res.code);
}
