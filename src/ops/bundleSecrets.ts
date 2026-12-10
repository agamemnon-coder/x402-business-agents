// What a built bundle must never carry (master checklist P04-019, P04-018): a key, token or private key that reached
// the code a browser or a Worker runs, through a `define`, a `vars` entry, an inlined file or a constant. gitleaks
// scans the source and its history (.github/workflows/ci.yml); this scans what the build produces, the step after,
// where an environment value can be pasted in. Pure: a list of patterns and a scan, no file or network access.

export interface SecretHit {
  /** Which pattern matched. */
  kind: string;
  /** Where in the text, and a redacted excerpt: never the matched value itself. */
  at: number;
  excerpt: string;
}

/** The shapes of real credentials, as their issuers document them. Each is specific enough not to match code. */
export const SECRET_PATTERNS: readonly { kind: string; re: RegExp }[] = [
  { kind: "private key (PEM)", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g },
  { kind: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "OpenAI-style secret key", re: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/g },
  { kind: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}/g },
  { kind: "AWS access key id", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
  { kind: "Stripe live key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "Cloudflare API token assignment", re: /\bCLOUDFLARE_API_TOKEN\s*[:=]\s*["'][A-Za-z0-9_-]{30,}["']/g },
  { kind: "bearer token literal", re: /["']Bearer [A-Za-z0-9._~+/-]{40,}=*["']/g },
];

/** Every credential-shaped string in `text`, redacted. Empty when the text is clean. */
export function scanForSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const { kind, re } of SECRET_PATTERNS) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      const at = m.index ?? 0;
      hits.push({ kind, at, excerpt: `${text.slice(Math.max(0, at - 24), at).replace(/\s+/g, " ")}[REDACTED ${m[0].length} chars]` });
    }
  }
  return hits;
}

/** Names a Worker's plain `vars` must not use: a value under such a name belongs in `wrangler secret put`. */
export const SECRET_LIKE_NAME = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|PRIVATE|CREDENTIALS?)(?:_|$)/i;
