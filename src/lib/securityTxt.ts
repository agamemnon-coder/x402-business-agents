// /.well-known/security.txt (RFC 9116) for both Workers: the relay (worker/src/core.ts) and Purser Cloud
// (cloud/src/app.ts). How to report a vulnerability, as SECURITY.md says: a private GitHub security advisory.
// Expires is required by the RFC and should be less than a year away: renew it before then.

// Canonical (RFC 9116 section 2.5.2, 30 Nov site audit): the addresses this same file is served at, one per Worker.

import { SITE_URL } from "../ui/siteUrl.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
/** Purser Cloud's Worker (cloud/src/hostOrigin.ts RP_HOSTS names the same host). */
const CLOUD_URL = "https://purser-try.max-31b.workers.dev";
/**
 * The role address for security reports and for a breach or an incident (21 Dec 2026, the owner: role addresses on the
 * company's domain, set up as forwards, in place of a personal address). After the GitHub advisory, which stays first.
 */
export const SECURITY_CONTACT = "security@purseragent.com";
export const SECURITY_TXT_EXPIRES = "2027-05-01T00:00:00.000Z";
export const SECURITY_TXT_CANONICAL: readonly string[] = [SITE_URL, CLOUD_URL].map((o) => `${o}/.well-known/security.txt`);

export const SECURITY_TXT = [
  `Contact: ${REPO}/security/advisories/new`,
  `Contact: mailto:${SECURITY_CONTACT}`,
  `Expires: ${SECURITY_TXT_EXPIRES}`,
  ...SECURITY_TXT_CANONICAL.map((u) => `Canonical: ${u}`),
  `Policy: ${REPO}/blob/main/SECURITY.md`,
  // RFC 9116 2.5.1: where reporters are thanked (SECURITY.md's credit list; docs/security/disclosure-policy.md, 4 Dec).
  `Acknowledgments: ${REPO}/blob/main/SECURITY.md#credit`,
  "Preferred-Languages: en, nl",
  "",
].join("\n");
