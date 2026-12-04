// Purser's side of the post-quantum approval channel (src/approve/pqchannel/ratchet.ts; docs/security/app-enclave.md):
// it accepts an app's opening only when the opening is signed by an active post-quantum leg (the leg's ML-DSA key,
// pinned at its binding, over the hello challenge), keeps each channel's ratchet state in the ledger, and seals
// approval requests to the app and opens what the app sends back. A message that does not open changes nothing.
// What comes back is handed to the approval path as it is: the channel authenticates who sent it, never whether it
// approves anything (src/passkey/pqLeg.ts checks the signatures over the exact terms).
//
// The channel's state holds secret keys (its root, chain and ratchet keys): it lives in the ledger, protected as the
// ledger is. Purser's channel key comes from a 32-byte seed the owner keeps as a secret (channelServerKey); it is
// passed in, never read from code or logged.

import { audit } from "../../audit/log.js";
import type { DB } from "../../db/open.js";
import { legById } from "../../passkey/pqLeg.js";
import { uvRefusal } from "../../passkey/pqLegGuard.js";
import { verifyStoredSignature } from "../../passkey/storedSignature.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { ApprovalRequest, decodePayload, encodePayload, FromApp, Hello } from "./messages.js";
import { accept, ChannelError, open, seal, stateFromJson, stateToJson, type ChannelState } from "./ratchet.js";

export function ensureChannelTables(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS pq_channels (
  sid TEXT PRIMARY KEY,
  leg_credential_id TEXT NOT NULL,
  state_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  opened_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`);
}

interface Row { sid: string; leg_credential_id: string; state_json: string; status: "OPEN" | "CLOSED" }

/** A channel's row, refused when it is closed or its leg is no longer active. */
function live(db: DB, sid: string): { row: Row; state: ChannelState } {
  ensureChannelTables(db);
  const row = db.prepare("SELECT * FROM pq_channels WHERE sid = ?").get(sid) as Row | undefined;
  if (!row) throw new ChannelError("wrong_session", "no such channel");
  if (row.status !== "OPEN") throw new ChannelError("closed", "this channel is closed");
  const leg = legById(db, row.leg_credential_id);
  if (!leg || leg.status !== "ACTIVE") throw new ChannelError("closed", "the post-quantum key this channel belongs to is no longer active");
  return { row, state: stateFromJson(row.state_json) };
}

function keep(db: DB, sid: string, state: ChannelState, now: Date): void {
  db.prepare("UPDATE pq_channels SET state_json = ?, updated_at = ? WHERE sid = ?").run(stateToJson(state), now.toISOString(), sid);
}

/**
 * Accepts an app's opening message: Purser's channel key opens it, and the hello inside must be signed, over this
 * opening, by the active leg it names (its pinned ML-DSA key, its user verified as for an approval). Returns the
 * channel id and the leg.
 */
export function acceptChannel(db: DB, server: { publicKey: Uint8Array; secretKey: Uint8Array }, wire: string, now = new Date()): { sid: string; leg: string } {
  ensureChannelTables(db);
  const a = accept(server, wire);
  const hello = decodePayload(Hello, a.plaintext);
  if (!hello || hello.leg !== a.state.leg) throw new ChannelError("not_authenticated", "the opening carries no hello for its leg");
  const leg = legById(db, hello.leg);
  if (!leg || leg.status !== "ACTIVE") throw new ChannelError("not_authenticated", "the opening names no active post-quantum key");
  const sig = hello.signature as unknown as AuthenticationResponseJSON;
  const v = verifyStoredSignature(sig, "0".repeat(64), leg, { exact: a.challenge });
  if (!v.ok) throw new ChannelError("not_authenticated", `the post-quantum key's signature over the opening does not verify (${v.reason})`);
  const uv = uvRefusal(db, String(sig.response?.authenticatorData ?? ""), leg.aaguid);
  if (uv) throw new ChannelError("not_authenticated", uv);
  if (db.prepare("SELECT 1 FROM pq_channels WHERE sid = ?").get(a.state.sid)) throw new ChannelError("replay", "this channel was already opened");
  db.transaction(() => {
    db.prepare("INSERT INTO pq_channels (sid, leg_credential_id, state_json, status, opened_at, updated_at) VALUES (?, ?, ?, 'OPEN', ?, ?)").run(a.state.sid, leg.credential_id, stateToJson(a.state), now.toISOString(), now.toISOString());
    audit(db, "human", "pq_channel.opened", a.state.sid, { leg: leg.credential_id.slice(0, 12) }, now);
  })();
  return { sid: a.state.sid, leg: leg.credential_id };
}

/** Seals an approval request to the app on channel `sid`. */
export function sealToApp(db: DB, sid: string, request: ApprovalRequest, now = new Date()): string {
  const { state } = live(db, sid);
  const r = seal(state, encodePayload(ApprovalRequest.parse(request)));
  keep(db, sid, r.state, now);
  return r.wire;
}

/**
 * Opens what the app sent on channel `sid`: an approval or a decline, parsed strictly. A message that does not open
 * (changed, replayed, reordered, for another channel or recipient, the suite switched off) throws ChannelError and
 * the state stays as it was. The approval returned still has to pass the approval path.
 */
export function openFromApp(db: DB, sid: string, wire: string, now = new Date()): FromApp {
  const { state } = live(db, sid);
  let r;
  try {
    r = open(state, wire);
  } catch (e) {
    if (e instanceof ChannelError) audit(db, "system", "pq_channel.refused", sid, { code: e.code }, now);
    throw e;
  }
  keep(db, sid, r.state, now);
  const msg = decodePayload(FromApp, r.plaintext);
  if (!msg) throw new ChannelError("malformed", "the app's message is not an approval or a decline");
  return msg;
}

export function closeChannel(db: DB, sid: string, now = new Date()): void {
  ensureChannelTables(db);
  db.prepare("UPDATE pq_channels SET status = 'CLOSED', updated_at = ? WHERE sid = ?").run(now.toISOString(), sid);
}
