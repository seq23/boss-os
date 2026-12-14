/** Secrets and addresses never reach her email: long tokens and email addresses are masked. Pure. */
export function scrub(text) {
  return String(text ?? "")
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, "[address]")
    .replace(/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr])[-_][A-Za-z0-9_-]{8,}/g, "[secret]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[secret]");
}
