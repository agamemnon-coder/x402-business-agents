// npm run cloud -- push | mail | channel-key
//   push: send what this ledger records to Purser Cloud (idempotent; only what the cloud does not hold yet), with the
//   authority map (src/policy/authorityMap.ts) the console shows under each agent and the compliance evidence in short
//   (src/compliance/evidence.ts complianceSnapshot, the last 30 days) the Company page shows, and the money loop in short
//   (src/treasury/cloudSnapshot.ts: cash, the forecast, FX and the receivables) its Cash & FX and Receivables pages show.
//   mail: file the e-mail the cloud received for this company through the payables inbox.
// Configuration from the environment only: PURSER_CLOUD_URL and PURSER_CLOUD_KEY (a key with the sync scope; never in
// git or a log). Passkeys are not pushed: people enrol in the cloud with an enrolment an owner starts.
// PURSER_CLOUD_CHANNEL_SEED (64 hex, a secret like the key): the runner's hybrid key, which signs every sync request
// (src/crypto/pqChannelAuth.ts; cloud/src/syncChannel.ts). channel-key prints its public half, as the JSON body to pin
// with POST /v1/keys/{id}/pq-channel; never the seed.

import { isolatePdfs } from "../ap/pdfReaderChoice.js";
import { ClaudeReader } from "../claude/reader.js";
import { pullMail, pushToCloud } from "../cloudsync/client.js";
import { signerFromSeed } from "../crypto/pqChannelAuth.js";
import { openDb } from "../db/open.js";
import { complianceSnapshot } from "../compliance/evidence.js";
import { authorityMap } from "../policy/authorityMap.js";
import { moneyLoopSnapshot } from "../treasury/cloudSnapshot.js";

const url = process.env.PURSER_CLOUD_URL;
const key = process.env.PURSER_CLOUD_KEY;
if (!url || !key) {
  console.error("set PURSER_CLOUD_URL and PURSER_CLOUD_KEY (a key with the sync scope) in the environment");
  process.exit(1);
}
const seed = process.env.PURSER_CLOUD_CHANNEL_SEED;
if (seed !== undefined && !/^[0-9a-f]{64}$/.test(seed)) {
  console.error("PURSER_CLOUD_CHANNEL_SEED is 32 bytes of lowercase hex");
  process.exit(1);
}
const channel = seed ? signerFromSeed(new Uint8Array(Buffer.from(seed, "hex"))) : undefined;
if (process.argv[2] === "channel-key") {
  if (!channel) { console.error("set PURSER_CLOUD_CHANNEL_SEED first (openssl rand -hex 32, kept like the API key)"); process.exit(1); }
  console.log(JSON.stringify({ ed25519: channel.ed25519, ml_dsa_65: channel.ml_dsa_65 }));
  process.exit(0);
}
const db = openDb();
const target = { url, key, ...(channel ? { channel } : {}) };

const cmd = process.argv[2];
if (cmd === "push") {
  for (const r of await pushToCloud(db, target, new Date(), authorityMap, complianceSnapshot, (d, n) => moneyLoopSnapshot(d, n))) console.log(JSON.stringify(r));
} else if (cmd === "mail") {
  const dir = process.env.KIT11_AP_DIR ?? "data/ap";
  isolatePdfs();
  for (const r of await pullMail(db, { dir, reader: new ClaudeReader(db) }, target)) console.log(`${r.id}: ${r.status}${r.note ? ` (${r.note})` : ""}`);
} else {
  console.error("usage: npm run cloud -- push | mail | channel-key");
  process.exit(1);
}
