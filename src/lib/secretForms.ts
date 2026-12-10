// Credentials by their form (4 Dec 2026, AI-threat hardening, OWASP LLM02): a key that is not this process's own (a
// supplier who pastes one into an e-mail, a key of another environment, a key in the cloud Worker, where the runner's
// environment is not set) is redacted all the same before a model, a log or the audit log sees it. Each form is a
// vendor's published prefix, or a key = value whose name says it is a secret; an IBAN, a hash or an amount is none.
// Pure (no Node module), so the Worker and Purser OS use the same list as the runner (./redact.ts, ./modelMinimise.ts).
export const SECRET_FORMS: readonly [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "[redacted private key]"],
  [/\bsk-ant-[A-Za-z0-9_-]{6,}/g, "[redacted]"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "[redacted]"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[redacted]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[redacted]"],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g, "[redacted]"],
  [/\b((?:x-)?api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key|password|passwd)(["']?\s*[:=]\s*["']?)[^\s"',;}]{8,}/gi, "$1$2[redacted]"],
];

/** The text with every credential of a known form redacted. */
export function withoutSecretForms(text: string): string {
  let out = text;
  for (const [re, to] of SECRET_FORMS) out = out.replace(re, to);
  return out;
}
