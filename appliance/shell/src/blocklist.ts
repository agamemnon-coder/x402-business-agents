// The secure browser's malware and phishing blocklist (purser-web-proxy, egress.ts web mode). One domain per line,
// "#" comments, the "domains" format of Phishing Army's community feed (https://phishing.army, aggregating PhishTank,
// OpenPhish, CERT.PL and others). The list is fetched by the image build (fetch-inputs.sh), checked for its format and
// size, and its SHA-256 written into the image (/usr/lib/purser/web-blocklist/SOURCE, under the release's signatures):
// each signed release carries one pinned snapshot, and
// the device never downloads a list by itself (a new list arrives only inside a signed update).
//
// Fail closed: no list, or one that does not parse, blocks every host (the browser shows the proxy's refusal).
import { readFileSync } from "node:fs";
import { HOSTNAME } from "./settings.js";

export const BLOCKLIST = "/usr/lib/purser/web-blocklist/domains.txt";
export const MIN_ENTRIES = 1000;

export interface Blocklist { entries: number; ok: boolean; reason: string; blocked: (host: string) => boolean }

/** Parse the list: a blocked domain blocks its subdomains too; anything that is not a host name is skipped. */
export function parseBlocklist(text: string, min = MIN_ENTRIES): Blocklist {
  const set = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim().toLowerCase();
    if (!line || line.startsWith("#")) continue;
    const d = line.replace(/^(0\.0\.0\.0|127\.0\.0\.1)\s+/, "");
    if (HOSTNAME.test(d)) set.add(d);
  }
  if (set.size < min) return { entries: set.size, ok: false, reason: `the list has ${set.size} entries, under ${min}: every host is blocked`, blocked: () => true };
  const blocked = (host: string) => {
    // The host and each parent with at least two labels: a.b.evil.example, b.evil.example, evil.example.
    for (let d = host.toLowerCase().replace(/\.$/, ""); d.includes("."); d = d.slice(d.indexOf(".") + 1)) if (set.has(d)) return true;
    return false;
  };
  return { entries: set.size, ok: true, reason: "", blocked };
}

export function loadBlocklist(path = BLOCKLIST): Blocklist {
  try { return parseBlocklist(readFileSync(path, "utf8")); } catch { return { entries: 0, ok: false, reason: "no blocklist in the image: every host is blocked", blocked: () => true }; }
}
