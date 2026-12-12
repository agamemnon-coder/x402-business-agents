// Purser OS Workstation's settings and its egress rules: which of Purser's own programs may reach which host, and why.
//
// What the rules are for, honestly: the desktop is a daily-driver, so its browser and apps reach the internet; that is
// the point of it. These rules hold Purser's OWN programs (purser-desk, the release centre, the knowledge base's sync,
// the vault's relay, the image updater) to the hosts their job needs, so a bug or an injected instruction cannot turn
// them into a way out. purser-desk's and purser-gated's calls go through purser-fetch (the Purser OS fetch proxy, reused: CONNECT
// to exactly the allowed host:port pairs, public addresses only); the system services are held by nftables per user
// (workstation.nft). The vault has no network device at all; N2's link leaves through the broker's relay to N1's one
// address. Everything off by default but Purser Cloud and the image updates.
import { z } from "zod";

const Host = z.string().regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
const IPv4 = z.string().regex(/^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/);
export const ROLES = ["operator", "approver", "auditor"] as const;
export type Role = (typeof ROLES)[number];

export const Settings = z.strictObject({
  cloud_host: Host.nullable(),
  /** The owner's own Purser Cloud origin for single sign-on in the browser (the passkey, never a password here). */
  role: z.enum(ROLES),
  claude: z.strictObject({ enabled: z.boolean(), model: z.string().regex(/^[a-z0-9][a-z0-9.:_-]{2,80}$/).nullable() }),
  github: z.strictObject({ enabled: z.boolean(), repo: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/) }),
  linkedin: z.strictObject({ enabled: z.boolean() }),
  /** The owner's servers at Contabo (src/vps.ts): off until the owner turns it on; a settings file without it reads as off. */
  contabo: z.strictObject({ enabled: z.boolean() }).default({ enabled: false }),
  /** Cloudflare, where Purser Cloud runs (src/stack/cloudflare.ts): read-only, off until turned on; the account's id. */
  cloudflare: z.strictObject({ enabled: z.boolean(), account: z.string().regex(/^[0-9a-f]{32}$/).nullable() }).default({ enabled: false, account: null }),
  /** The VPN app's "what does the internet see" (one GET to www.cloudflare.com/cdn-cgi/trace): off until turned on there. */
  vpn: z.strictObject({ ip_check: z.boolean() }).default({ ip_check: false }),
  kb: z.strictObject({ sync_remote: z.string().regex(/^https:\/\/(github\.com|gitlab\.com|codeberg\.org)\/[A-Za-z0-9._/-]{3,200}\.git$/).nullable() }),
  n1: z.strictObject({ host: IPv4.nullable(), port: z.number().int().min(1).max(65535) }),
  companion: z.strictObject({ enabled: z.boolean() }),
});
export type Settings = z.infer<typeof Settings>;

export const defaults = (): Settings => ({
  cloud_host: null, role: "operator",
  claude: { enabled: false, model: null },
  github: { enabled: false, repo: "agamemnon-coder/x402-business-agents" },
  linkedin: { enabled: false },
  contabo: { enabled: false },
  cloudflare: { enabled: false, account: null },
  vpn: { ip_check: false },
  kb: { sync_remote: null },
  n1: { host: null, port: 7443 },
  companion: { enabled: true },
});

/** Who leaves, how. "fetch" = through purser-egress --fetch (127.0.0.1:8452); "nft" = a per-user nftables rule. */
export interface EgressRule { who: string; via: "fetch" | "nft" | "vsock-relay" | "uptime-proxy"; host: string; port: number; why: string; on: boolean }

/** The image's registry (bootc pulls the signed image from GitHub's container registry). */
export const IMAGE_REGISTRY = ["ghcr.io", "pkg-containers.githubusercontent.com"] as const;

export function egressRules(s: Settings): EgressRule[] {
  const r: EgressRule[] = [
    { who: "purser-desk", via: "fetch", host: s.cloud_host ?? "(not set)", port: 443, why: "Purser Cloud: live status, approvals waiting, posting a vault-signed approval", on: s.cloud_host !== null },
    { who: "purser-desk", via: "fetch", host: "api.anthropic.com", port: 443, why: "Claude: Ask Purser, Defense, the agents hub, the knowledge base (POST /v1/messages, GET /v1/models)", on: s.claude.enabled },
    { who: "purser-desk", via: "fetch", host: "api.github.com", port: 443, why: "The repository, CI and releases; a release only by workflow dispatch, after PIN and key", on: s.github.enabled },
    { who: "purser-desk", via: "fetch", host: "auth.contabo.com", port: 443, why: "Signing in to Contabo with the sealed API credentials (Purser VPS)", on: s.contabo.enabled },
    { who: "purser-desk", via: "fetch", host: "api.contabo.com", port: 443, why: "The owner's servers at Contabo: list, snapshots; power and snapshots only after PIN and key", on: s.contabo.enabled },
    { who: "purser-desk", via: "fetch", host: "api.cloudflare.com", port: 443, why: "Cloudflare, read only: the Workers and their deployments, the D1 databases' size (Purser Stack)", on: s.cloudflare.enabled },
    { who: "purser-desk", via: "fetch", host: "www.cloudflare.com", port: 443, why: "The VPN app's 'what does the internet see': one GET of /cdn-cgi/trace, on a click, once turned on there", on: s.vpn.ip_check },
    { who: "purser-desk", via: "fetch", host: "api.linkedin.com", port: 443, why: "Publishing a post the owner confirmed with PIN and key (w_member_social only)", on: s.linkedin.enabled },
    { who: "purser-kb-sync", via: "fetch", host: s.kb.sync_remote ? new URL(s.kb.sync_remote).hostname : "(not set)", port: 443, why: "The knowledge base's optional sync to a private Git repository", on: s.kb.sync_remote !== null },
    ...IMAGE_REGISTRY.map((h): EgressRule => ({ who: "bootc (root, bootc-fetch-apply-updates)", via: "nft", host: h, port: 443, why: "The signed Workstation image (cosign signature checked by containers-policy before it is staged)", on: true })),
    { who: "purser-vault (N2's link relay)", via: "vsock-relay", host: s.n1.host ?? "(not set)", port: s.n1.port, why: "Notary N2 inside the vault dials out to N1; TLS 1.3 + X25519MLKEM768 end to end, the relay sees ciphertext", on: s.n1.host !== null },
  ];
  return r;
}

/** The uptime monitor's egress (src/uptime.ts), always on and fixed: purser-uptime reaches only 127.0.0.1 (its unit's
 *  IPAddressAllow=localhost), and its own proxy, purser-uptime-egress, CONNECTs to exactly these two hosts on 443. */
export const UPTIME_HOSTS = ["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"] as const;
export const UPTIME_EGRESS_PORT = 8453;
export function uptimeEgress(): EgressRule[] {
  return UPTIME_HOSTS.map((h): EgressRule => ({ who: "purser-uptime (via purser-uptime-egress)", via: "uptime-proxy", host: h, port: 443, why: "The owner's own uptime probes: GET /, /security and /health, anonymous, no secret", on: true }));
}
export function renderUptimeEgressConf(): string {
  return `# purser-uptime-egress's allowlist (config.ts UPTIME_HOSTS): fixed in the image, not a setting.\n${UPTIME_HOSTS.map((h) => `ALLOW=${h}:443`).join("\n")}\n`;
}

/** The fetch proxy's allowlist (egress-fetch.conf), exactly the "fetch" rules that are on. */
export function fetchAllow(s: Settings): { host: string; port: number }[] {
  return egressRules(s).filter((r) => r.via === "fetch" && r.on).map((r) => ({ host: r.host, port: r.port }));
}

export function renderFetchConf(s: Settings): string {
  return `# Written by purser-desk from Settings; read by purser-egress --fetch. Do not edit by hand.\n${fetchAllow(s).map((a) => `ALLOW=${a.host}:${a.port}`).join("\n")}\n`;
}

/** May Purser's program `who` reach host:port? The same decision the proxy and the firewall make, for the UI and tests. */
export function egressDecision(s: Settings, who: string, host: string, port: number): { allow: boolean; why: string } {
  if (who === "purser-vault-vm") return { allow: false, why: "the vault has no network device" };
  const rule = egressRules(s).find((r) => r.on && r.host === host && r.port === port && (r.who === who || r.who.startsWith(`${who} `)));
  return rule ? { allow: true, why: rule.why } : { allow: false, why: `no rule lets ${who} reach ${host}:${port}` };
}

/** The per-user nftables rules for the system services (inet purser_ws). Addresses come from purser-egress-sets. */
export function renderNft(s: Settings): string {
  const n1 = s.n1.host ? `    meta skuid "purser-vault" ip daddr ${s.n1.host} tcp dport ${s.n1.port} accept comment "N2's link relay to N1 only"\n` : "";
  return `# Purser OS Workstation: Purser's own services, per user. Written by purser-desk from Settings (config.ts renderNft).
table inet purser_ws {
  chain output {
    type filter hook output priority 0; policy accept;
    # The desktop user's own programs (browser, apps) are not limited here: this is a workstation.
${n1}    meta skuid "purser-vault" counter drop comment "the vault's broker reaches nothing else"
    meta skuid "purser-gate" ip daddr 127.0.0.1 tcp dport 8452 accept comment "purser-gated's outward calls go through the fetch proxy"
    meta skuid "purser-gate" counter drop comment "purser-gated reaches nothing directly"
    ip daddr 127.0.0.1 tcp dport { 8470, 8452 } meta skuid != { "@DESKTOP_USER@", "purser-gate" } counter reject comment "purser-desk and the fetch proxy are the desktop user's"
    # The uptime monitor (src/uptime.ts): purser-uptime reaches loopback only (its unit's IPAddressAllow=localhost);
    # its proxy, purser-uptime-egress, is the only one of the two that leaves: HTTPS, and the local resolver.
    ip daddr 127.0.0.1 tcp dport ${UPTIME_EGRESS_PORT} meta skuid != "purser-uptime" counter reject comment "purser-uptime-egress is purser-uptime's alone"
    meta skuid "purser-uptime" ip daddr != 127.0.0.0/8 counter drop comment "the monitor itself never leaves the machine"
    meta skuid "purser-uptime-egress" ip daddr 127.0.0.53 meta l4proto { udp, tcp } th dport 53 accept comment "the local resolver (systemd-resolved)"
    meta skuid "purser-uptime-egress" ip daddr != 127.0.0.0/8 tcp dport 443 accept comment "HTTPS to Purser's two public hosts (the proxy checks the name)"
    meta skuid "purser-uptime-egress" ip daddr != 127.0.0.0/8 counter drop comment "nothing else"
    meta skuid "purser-uptime-egress" meta nfproto ipv6 counter drop comment "IPv4 only, as the proxy resolves"
  }
}
`;
}
