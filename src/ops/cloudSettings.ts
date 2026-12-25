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
};
