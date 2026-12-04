// The Roughtime servers Purser asks, their long-term keys pinned here (secure time, 4 Dec). RFC 10049 8.1: a client
// needs "a list of servers, a minimum of three of which are operational and not run by the same parties". These four
// are the IETF-Roughtime servers in Cloudflare's published ecosystem list (cloudflare/roughtime, ecosystem.json, read
// 4 Dec 2026), each run by a different party. A key changes only by a commit here, reviewed like any money-path change;
// nothing at run time (no server list fetched, no environment variable) adds or replaces one.
//
// Ports and protocols are the list's: UDP. RFC 10049 5 says servers SHOULD also answer over TCP on the same port; the
// list does not say which do, so a TCP address here is tried only when UDP is impossible (Cloudflare Workers have no
// UDP: docs/security/payment-controls.md, "Where the time is measured").

import type { RoughtimeServer } from "./roughtime.js";

export const PINNED_ROUGHTIME_SERVERS: readonly RoughtimeServer[] = Object.freeze([
  { name: "Cloudflare-Roughtime-2", operator: "Cloudflare", publicKey: "0GD7c3yP8xEc4Zl2zeuN2SlLvDVVocjsPSL8/Rl/7zg=", addresses: [{ protocol: "udp", address: "roughtime.cloudflare.com:2003" }, { protocol: "tcp", address: "roughtime.cloudflare.com:2003" }] },
  { name: "int08h-Roughtime", operator: "int08h", publicKey: "AW5uAoTSTDfG5NfY1bTh08GUnOqlRb+HVhbJ3ODJvsE=", addresses: [{ protocol: "udp", address: "roughtime.int08h.com:2002" }, { protocol: "tcp", address: "roughtime.int08h.com:2002" }] },
  { name: "roughtime.se", operator: "Netnod", publicKey: "S3AzfZJ5CjSdkJ21ZJGbxqdYP/SoE8fXKY0+aicsehI=", addresses: [{ protocol: "udp", address: "roughtime.se:2002" }, { protocol: "tcp", address: "roughtime.se:2002" }] },
  { name: "time.txryan.com", operator: "txryan", publicKey: "iBVjxg/1j7y1+kQUTBYdTabxCppesU/07D4PMDJk2WA=", addresses: [{ protocol: "udp", address: "time.txryan.com:2002" }, { protocol: "tcp", address: "time.txryan.com:2002" }] },
] satisfies RoughtimeServer[]);
