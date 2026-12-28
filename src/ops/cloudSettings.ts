// What the repository says about Cloudflare beyond the wrangler configs (P10-005): the addresses given to a Worker in the
// dashboard, and the settings of the zone purseragent.com (docs/security/domain.md, "Cloudflare settings").
// npm run cloud:drift holds the live account to it. Change a setting here in the pull request that names why.

export interface ZoneExpectation {
  name: string;
  /** Not a secret: the id cloud/wrangler.jsonc names too (MAIL_ZONE_ID). */
  id: string;
  /** Each setting's id at Cloudflare and the values that are right. */
  settings: Record<string, readonly string[]>;
  dnssec: "active";
  /** Worker routes of the zone. None: every address is a custom domain, and a route would go before it. */
  routes: readonly string[];
  /** What stands in front of the Workers: read by its effect, not letter for letter, so a tidied rule is no difference. */
  edge: EdgeExpectation;
}

export interface EdgeExpectation {
  /** Custom firewall rules that block, each by what its expression must name. Any other rule that is on is a difference. */
  blocks: readonly { what: string; names: readonly string[] }[];
  /** Limits: at most `requests` in `seconds` per address, then blocked. */
  limits: readonly { what: string; names: readonly string[]; requests: number; seconds: number }[];
  /** Redirect rules. Any other one that is on could send a page's visitors elsewhere, and is a difference. */
  redirects: readonly { what: string; names: readonly string[]; to: string; status: number }[];
  /** Addresses behind Cloudflare Access: there, with a policy, and open to nobody without a name. */
  access: readonly string[];
}

/** Custom domains a Worker holds that its wrangler config does not name: `must` be there, and `may` be there. */
export const EXTRA_DOMAINS: Readonly<Record<string, { must: readonly string[]; may: readonly string[] }>> = {
  // www answers with a redirect rule; whether the Worker is bound to it too makes no difference to what is served.
  kit11: { must: ["purseragent.com", "mta-sts.purseragent.com"], may: ["www.purseragent.com"] },
};

export const ZONE: ZoneExpectation = {
  name: "purseragent.com",
  id: "d0236fa7e8a6918d1ea0d2a88d02304a",
  settings: {
    always_use_https: ["on"],
    min_tls_version: ["1.2", "1.3"],
    // "zrt" is on, with 0-RTT.
    tls_1_3: ["on", "zrt"],
    ssl: ["strict"],
    email_obfuscation: ["off"],
  },
  dnssec: "active",
  routes: [],
  edge: {
    blocks: [{ what: "the scanners' addresses", names: ["/wp-", "/.env", "/.git/", ".php", "phpmyadmin", "/cgi-bin/"] }],
    limits: [{ what: "the pilot form", names: ["/api/pilot-request"], requests: 10, seconds: 10 }],
    redirects: [{ what: "www to the domain", names: ["www.purseragent.com"], to: "https://purseragent.com", status: 301 }],
    access: ["purseragent.com/inbox", "purseragent.com/tools/admin-key"],
  },
};
